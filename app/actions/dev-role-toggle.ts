"use server";

import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import {
  ensureValidWorkLocationId,
  getJobPostingPositionForProfile,
} from "@/lib/employee-position-server";
import { resolveContractWorkSetup, resolveEmployeeSourceOfTruth } from "@/lib/work-arrangement";
import {
  getDefaultHrLandingPath,
  isHrSubRole,
  type HrSubRole,
} from "@/lib/rbac/permissions";

type DevRole = "applicant" | "employee" | "hr_manager";

function getAdminClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("Supabase admin environment variables are missing.");
  }

  return createSupabaseClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

type DevResolvedProfile = {
  id: string;
  email: string | null;
  role: string | null;
  hr_role: string | null;
  is_tenant_owner: boolean | null;
  tenant_id: string | null;
};

/**
 * Resolves a profile by email (case-insensitive) or userId using the admin client.
 * If the user exists in `auth.users` or `tenant_invites` without a `profiles` row (or with
 * `tenant_id IS NULL`), backfills `public.profiles` from `tenant_members` / `tenant_invites`.
 */
export async function findAndSyncDevProfile(
  admin: ReturnType<typeof getAdminClient>,
  params: { email?: string | null; fallbackUserId?: string | null }
): Promise<{ profile: DevResolvedProfile | null; error?: string }> {
  const trimmedEmail = params.email?.trim().toLowerCase() || "";
  let profile: DevResolvedProfile | null = null;

  if (trimmedEmail) {
    const { data, error } = await admin
      .from("profiles")
      .select("id, email, role, hr_role, is_tenant_owner, tenant_id")
      .ilike("email", trimmedEmail)
      .maybeSingle<DevResolvedProfile>();

    if (error) {
      return { profile: null, error: error.message };
    }
    profile = data ?? null;

    if (!profile) {
      // Fallback: find user in auth.users via Admin API and create/sync missing profile row
      const { data: listData } = await admin.auth.admin.listUsers({
        page: 1,
        perPage: 1000,
      });
      const authUser = (listData?.users ?? []).find(
        (u) => u.email?.trim().toLowerCase() === trimmedEmail
      );
      if (authUser) {
        const meta = (authUser.user_metadata ?? {}) as Record<string, unknown>;
        const [{ data: tm }, { data: ti }] = await Promise.all([
          admin
            .from("tenant_members")
            .select("tenant_id, role")
            .eq("user_id", authUser.id)
            .eq("is_active", true)
            .maybeSingle<{ tenant_id?: string | null; role?: string | null }>(),
          admin
            .from("tenant_invites")
            .select("tenant_id, invited_hr_role")
            .ilike("invited_email", trimmedEmail)
            .not("accepted_at", "is", null)
            .order("accepted_at", { ascending: false })
            .limit(1)
            .maybeSingle<{ tenant_id?: string | null; invited_hr_role?: string | null }>(),
        ]);

        const resolvedTenantId =
          tm?.tenant_id ??
          ti?.tenant_id ??
          (typeof meta.tenant_id === "string" ? meta.tenant_id : null);
        const resolvedHrRole =
          tm?.role ??
          ti?.invited_hr_role ??
          (typeof meta.hr_role === "string" ? meta.hr_role : null);
        const isHr =
          Boolean(resolvedTenantId) ||
          ["hr", "hr_manager", "hr_admin", "hr_generalist", "recruiter", "admin"].includes(
            String(meta.role ?? "").toLowerCase()
          );

        const upsertRow = {
          id: authUser.id,
          email: trimmedEmail,
          first_name:
            typeof meta.first_name === "string" && meta.first_name.trim()
              ? meta.first_name.trim()
              : trimmedEmail.split("@")[0],
          last_name:
            typeof meta.last_name === "string" ? meta.last_name.trim() : "",
          role: isHr ? "hr_manager" : "candidate",
          hr_role: resolvedHrRole ?? (isHr ? "hr_generalist" : null),
          tenant_id: resolvedTenantId,
          updated_at: new Date().toISOString(),
        };

        const { data: created } = await admin
          .from("profiles")
          .upsert(upsertRow, { onConflict: "id" })
          .select("id, email, role, hr_role, is_tenant_owner, tenant_id")
          .maybeSingle<DevResolvedProfile>();
        profile = created ?? null;
      }
    }
  } else if (params.fallbackUserId) {
    const { data, error } = await admin
      .from("profiles")
      .select("id, email, role, hr_role, is_tenant_owner, tenant_id")
      .eq("id", params.fallbackUserId)
      .maybeSingle<DevResolvedProfile>();
    if (error) {
      return { profile: null, error: error.message };
    }
    profile = data ?? null;
  }

  if (!profile) {
    return {
      profile: null,
      error: trimmedEmail
        ? `No profile was found for ${trimmedEmail}.`
        : "No profile was found.",
    };
  }

  // Backfill tenant_id / hr_role if missing on an invited HR profile
  if (!profile.tenant_id || !profile.hr_role) {
    const emailToMatch = (profile.email ?? trimmedEmail).trim().toLowerCase();
    const [{ data: tm }, { data: ti }] = await Promise.all([
      admin
        .from("tenant_members")
        .select("tenant_id, role")
        .eq("user_id", profile.id)
        .eq("is_active", true)
        .maybeSingle<{ tenant_id?: string | null; role?: string | null }>(),
      emailToMatch
        ? admin
            .from("tenant_invites")
            .select("tenant_id, invited_hr_role")
            .ilike("invited_email", emailToMatch)
            .not("accepted_at", "is", null)
            .order("accepted_at", { ascending: false })
            .limit(1)
            .maybeSingle<{ tenant_id?: string | null; invited_hr_role?: string | null }>()
        : Promise.resolve({ data: null }),
    ]);

    const patch: Record<string, unknown> = {};
    const inferredTenantId = tm?.tenant_id ?? ti?.tenant_id ?? null;
    const inferredHrRole = tm?.role ?? ti?.invited_hr_role ?? null;
    if (!profile.tenant_id && inferredTenantId) {
      patch.tenant_id = inferredTenantId;
    }
    if (!profile.hr_role && inferredHrRole) {
      patch.hr_role = inferredHrRole;
    }
    if (!profile.email && emailToMatch) {
      patch.email = emailToMatch;
    }
    if (Object.keys(patch).length > 0) {
      patch.updated_at = new Date().toISOString();
      const { data: backfilled } = await admin
        .from("profiles")
        .update(patch)
        .eq("id", profile.id)
        .select("id, email, role, hr_role, is_tenant_owner, tenant_id")
        .maybeSingle<DevResolvedProfile>();
      if (backfilled) {
        profile = backfilled;
      }
    }
  }

  return { profile };
}

export async function toggleDevUserRole(
  targetRole: DevRole,
  email?: string,
  hrRole?: HrSubRole
) {
  if (process.env.NODE_ENV !== "development") {
    return {
      success: false,
      error: "Developer role controls are only available in development.",
    };
  }

  try {
    const admin = getAdminClient();
    const normalizedEmail = email?.trim();
    const supabase = await createClient();
    const {
      data: { user: currentUser },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !currentUser) {
      return {
        success: false,
        error: "No authenticated user was found.",
      };
    }

    let userId: string;

    if (normalizedEmail) {
      const { profile, error: profileError } = await findAndSyncDevProfile(
        admin,
        { email: normalizedEmail }
      );

      if (profileError || !profile) {
        return {
          success: false,
          error: profileError ?? `No profile was found for ${normalizedEmail}.`,
        };
      }

      userId = profile.id;
    } else {
      // Explicit intent: target current user when email is omitted/empty
      userId = currentUser.id;
    }

    const isCurrentUser = currentUser.id === userId;
    const dbRole = targetRole === "applicant" ? "candidate" : targetRole;
    const profileUpdatePayload: {
      role: string;
      updated_at: string;
      hr_role?: HrSubRole;
    } = {
      role: dbRole,
      updated_at: new Date().toISOString(),
    };

    if (targetRole === "hr_manager" && hrRole && isHrSubRole(hrRole)) {
      profileUpdatePayload.hr_role = hrRole;
    }

    const { data: updatedProfiles, error: updateError } = await admin
      .from("profiles")
      .update(profileUpdatePayload)
      .eq("id", userId)
      .select("id, email, role, hr_role, is_tenant_owner");

    if (updateError) {
      return {
        success: false,
        error: updateError.message,
      };
    }

    if (!updatedProfiles || updatedProfiles.length === 0) {
      return {
        success: false,
        error: "No rows updated",
      };
    }

    const updatedProfile = updatedProfiles[0];

    const { error: metadataError } = await admin.auth.admin.updateUserById(
      userId,
      {
        user_metadata: { role: dbRole },
      }
    );

    if (metadataError) {
      // Rollback profile role change if metadata update fails
      await admin
        .from("profiles")
        .update({
          role: "candidate",
          updated_at: new Date().toISOString(),
        })
        .eq("id", userId);

      return {
        success: false,
        error: metadataError.message,
      };
    }

    if (targetRole === "employee") {
      const { data: userProfile } = await admin
        .from("profiles")
        .select("tenant_id")
        .eq("id", userId)
        .maybeSingle<{ tenant_id: string | null }>();

      let resolvedTenantId = userProfile?.tenant_id ?? null;
      if (!resolvedTenantId) {
        const { data: firstTenant } = await admin
          .from("tenants")
          .select("id")
          .limit(1)
          .maybeSingle<{ id: string }>();
        resolvedTenantId = firstTenant?.id ?? null;
      }

      let defaultBranchId: string | null = null;
      if (resolvedTenantId) {
        const { data: tenantBranch } = await admin
          .from("office_branches")
          .select("id")
          .eq("tenant_id", resolvedTenantId)
          .limit(1)
          .maybeSingle<{ id: string }>();
        defaultBranchId = tenantBranch?.id ?? null;
      }
      if (!defaultBranchId) {
        const { data: anyBranch } = await admin
          .from("office_branches")
          .select("id")
          .limit(1)
          .maybeSingle<{ id: string }>();
        defaultBranchId = anyBranch?.id ?? null;
      }

      const linkedJob = await getJobPostingPositionForProfile(userId);

      const { data: existingEmployee, error: employeeLookupError } = await admin
        .from("employees")
        .select("id, tenant_id, work_location_id, work_mode, base_salary, salary, job_title, department_id")
        .eq("profile_id", userId)
        .maybeSingle<{
          id: string;
          tenant_id: string | null;
          work_location_id: string | null;
          work_mode: string | null;
          base_salary: number | null;
          salary: number | null;
          job_title: string | null;
          department_id: string | null;
        }>();

      if (employeeLookupError) {
        // Rollback profile/metadata
        await admin.from("profiles").update({ role: "candidate", updated_at: new Date().toISOString() }).eq("id", userId);
        await admin.auth.admin.updateUserById(userId, { user_metadata: { role: "candidate" } });
        return {
          success: false,
          error: employeeLookupError.message,
        };
      }

      let resolvedEmployeeId: string;
      const sourceOfTruth = resolveEmployeeSourceOfTruth({
        employee: existingEmployee ? { job_title: existingEmployee.job_title, work_mode: existingEmployee.work_mode } : null,
        offer: linkedJob ? { job_title: linkedJob.offerTitle, work_setup: linkedJob.offerWorkSetup } : null,
        jobPosting: linkedJob ? { title: linkedJob.title, department: linkedJob.departmentName, work_setup: linkedJob.jobWorkSetup } : null,
      });
      const resolvedPosition = sourceOfTruth.position;
      const resolvedDepartmentId =
        linkedJob?.departmentId ?? existingEmployee?.department_id ?? null;
      const resolvedWorkMode = resolveContractWorkSetup({
        offerWorkSetup: linkedJob?.offerWorkSetup,
        jobWorkSetup: linkedJob?.jobWorkSetup,
        employeeWorkSetup: existingEmployee?.work_mode,
      });
      const resolvedWorkLocationId = await ensureValidWorkLocationId(
        linkedJob?.workLocationId ?? existingEmployee?.work_location_id ?? defaultBranchId,
      );

      if (existingEmployee) {
        const nextSalary =
          existingEmployee.base_salary && existingEmployee.base_salary > 0
            ? existingEmployee.base_salary
            : existingEmployee.salary && existingEmployee.salary > 0
              ? existingEmployee.salary
              : 45000;

        const { error: employeeUpdateError } = await admin
          .from("employees")
          .update({
            employment_status: "active",
            end_date: null,
            tenant_id: existingEmployee.tenant_id ?? resolvedTenantId,
            job_title: resolvedPosition,
            department_id: resolvedDepartmentId,
            work_location_id: resolvedWorkLocationId,
            work_mode: resolvedWorkMode,
            base_salary: nextSalary,
            salary: nextSalary,
            updated_at: new Date().toISOString(),
          })
          .eq("id", existingEmployee.id);

        if (employeeUpdateError) {
          await admin.from("profiles").update({ role: "candidate", updated_at: new Date().toISOString() }).eq("id", userId);
          await admin.auth.admin.updateUserById(userId, { user_metadata: { role: "candidate" } });
          return {
            success: false,
            error: employeeUpdateError.message,
          };
        }
        resolvedEmployeeId = existingEmployee.id;
      } else {
        const { data: insertedEmployee, error: employeeInsertError } = await admin
          .from("employees")
          .insert({
            profile_id: userId,
            tenant_id: resolvedTenantId,
            job_title: resolvedPosition,
            department_id: resolvedDepartmentId,
            employment_type: "full_time",
            employment_status: "active",
            work_mode: resolvedWorkMode,
            work_location_id: resolvedWorkLocationId,
            start_date: new Date().toISOString().split("T")[0],
            base_salary: 45000,
            salary: 45000,
          })
          .select("id")
          .single<{ id: string }>();

        if (employeeInsertError || !insertedEmployee) {
          await admin.from("profiles").update({ role: "candidate", updated_at: new Date().toISOString() }).eq("id", userId);
          await admin.auth.admin.updateUserById(userId, { user_metadata: { role: "candidate" } });
          return {
            success: false,
            error: employeeInsertError?.message ?? "Failed to create employee record.",
          };
        }
        resolvedEmployeeId = insertedEmployee.id;
      }

      const currentYear = new Date().getFullYear();
      const { count: existingBalanceCount } = await admin
        .from("leave_balances")
        .select("id", { count: "exact", head: true })
        .eq("employee_id", resolvedEmployeeId)
        .eq("year", currentYear);

      if ((existingBalanceCount ?? 0) === 0) {
        await admin.from("leave_balances").insert([
          {
            employee_id: resolvedEmployeeId,
            leave_type: "vacation",
            year: currentYear,
            total_credits: 15,
            used_credits: 0,
          },
          {
            employee_id: resolvedEmployeeId,
            leave_type: "sick",
            year: currentYear,
            total_credits: 15,
            used_credits: 0,
          },
        ]);
      }
    }

    if (targetRole === "applicant") {
      const { error: employeeInactivateError } = await admin
        .from("employees")
        .update({
          employment_status: "terminated",
          end_date: new Date().toISOString().split("T")[0],
          updated_at: new Date().toISOString(),
        })
        .eq("profile_id", userId);

      if (employeeInactivateError) {
        return {
          success: false,
          error: employeeInactivateError.message,
        };
      }

      // Clean up stale employee-scoped notifications when reverting to applicant
      await admin
        .from("notifications")
        .delete()
        .eq("recipient_id", userId)
        .in("type", [
          "leave_status_changed",
          "payroll_processed",
          "schedule_published",
          "hire_confirmed",
          "welcome",
        ]);
      await admin
        .from("notifications")
        .delete()
        .eq("recipient_id", userId)
        .like("action_url", "/employee/%");
    }

    const targetRoute =
      targetRole === "employee"
        ? "/employee/dashboard"
        : targetRole === "hr_manager"
          ? getDefaultHrLandingPath(
              updatedProfile.hr_role,
              updatedProfile.is_tenant_owner
            )
          : "/applicant/dashboard";

    return {
      success: true,
      message: `Account role changed to ${targetRole}.`,
      newRole: targetRole,
      targetRoute,
      isCurrentUser,
      profile: updatedProfile,
    };
  } catch (error) {
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to change account role.",
    };
  }
}

export interface DevApplicationSummary {
  id: string;
  status: string;
  jobTitle: string;
  jobPublished: boolean;
  createdAt: string;
}

/**
 * Fetches all job_applications for the target account (or current user) using the admin client
 * so dev-tools can inspect and override 'hired', 'withdrawn', or closed-job applications.
 */
export async function getDevUserApplicationsAction(email?: string): Promise<{
  success: boolean;
  applications?: DevApplicationSummary[];
  error?: string;
}> {
  if (process.env.NODE_ENV !== "development") {
    return {
      success: false,
      error: "Developer controls are only available in development.",
    };
  }

  try {
    const admin = getAdminClient();
    let userId: string | null = null;
    const trimmedEmail = email?.trim();

    if (trimmedEmail) {
      const { profile, error: profErr } = await findAndSyncDevProfile(admin, {
        email: trimmedEmail,
      });

      if (profErr || !profile) {
        return {
          success: false,
          error: profErr ?? `No profile found for ${trimmedEmail}.`,
        };
      }
      userId = profile.id;
    } else {
      const supabase = await createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        return { success: false, error: "No authenticated user was found." };
      }
      userId = user.id;
    }

    const { data: rows, error } = await admin
      .from("job_applications")
      .select("id, status, created_at, job:job_postings!job_applications_job_id_fkey(title, is_published)")
      .eq("applicant_id", userId)
      .order("created_at", { ascending: false });

    if (error) {
      return { success: false, error: error.message };
    }

    const applications: DevApplicationSummary[] = (rows ?? []).map((row) => {
      const r = row as Record<string, unknown>;
      const jobObj = (Array.isArray(r.job) ? r.job[0] : r.job) as {
        title?: string | null;
        is_published?: boolean | null;
      } | null;
      return {
        id: String(r.id),
        status: String(r.status ?? "new_screening"),
        jobTitle: jobObj?.title?.trim() || "Untitled Role",
        jobPublished: Boolean(jobObj?.is_published ?? true),
        createdAt: String(r.created_at ?? ""),
      };
    });

    return { success: true, applications };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to load applications.",
    };
  }
}

export async function switchDevHrSubRoleAction(
  hrRole: HrSubRole,
  email?: string
): Promise<{
  success: boolean;
  isCurrentUser?: boolean;
  error?: string;
}> {
  if (process.env.NODE_ENV !== "development") {
    return {
      success: false,
      error: "Developer controls are only available in development.",
    };
  }

  try {
    const admin = getAdminClient();
    const supabase = await createClient();
    const {
      data: { user: currentUser },
    } = await supabase.auth.getUser();

    if (!currentUser) {
      return { success: false, error: "No authenticated user was found." };
    }

    const trimmedEmail = email?.trim();
    const { profile, error: lookupErr } = await findAndSyncDevProfile(admin, {
      email: trimmedEmail || undefined,
      fallbackUserId: trimmedEmail ? undefined : currentUser.id,
    });

    if (lookupErr || !profile) {
      return {
        success: false,
        error: lookupErr ?? "Target profile not found.",
      };
    }

    const { error: updateErr } = await admin
      .from("profiles")
      .update({
        role: "hr_manager",
        hr_role: hrRole,
        updated_at: new Date().toISOString(),
      })
      .eq("id", profile.id);

    if (updateErr) {
      return { success: false, error: updateErr.message };
    }

    if (profile.tenant_id) {
      try {
        await admin
          .from("tenant_members")
          .update({ role: hrRole })
          .eq("user_id", profile.id)
          .eq("tenant_id", profile.tenant_id);
      } catch {
        // Non-blocking if tenant_members differs
      }
    }

    return {
      success: true,
      isCurrentUser: currentUser.id === profile.id,
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to switch HR sub-role.",
    };
  }
}