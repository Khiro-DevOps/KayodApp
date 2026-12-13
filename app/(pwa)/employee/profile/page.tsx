import { redirect } from "next/navigation";
import { getCachedUser } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import PageContainer from "@/components/ui/page-container";
import EmployeeProfileView from "./_components/EmployeeProfileView";
import { getJobPostingPositionForProfile } from "@/lib/employee-position-server";
import { resolveEmployeeSourceOfTruth } from "@/lib/work-arrangement";
import { computeUserInitials, resolveUserDisplayName } from "@/lib/user-display";
import type { Profile, OfficeBranch, Employee, Department } from "@/lib/types";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Profile",
  description: "Manage your personal profile and view employment parameters",
};

export default async function EmployeeProfilePage() {
  const user = await getCachedUser();

  if (!user) {
    redirect("/login");
  }

  const admin = getAdminClient();

  const [profileRes, empRes, linkedJob] = await Promise.all([
    admin
      .from("profiles")
      .select("id, role, first_name, last_name, email, phone, avatar_url, date_of_birth, address, city, country, work_setup, work_location_id, tenant_id, emergency_contact, bio, created_at, updated_at")
      .eq("id", user.id)
      .maybeSingle<Profile & { emergency_contact?: string | null; bio?: string | null }>(),
    admin
      .from("employees")
      .select(`
        id, tenant_id, profile_id, application_id, department_id, reports_to, job_level,
        employee_number, job_title, employment_type, employment_status, start_date,
        probation_end_date, end_date, base_salary, pay_frequency, currency,
        sss_number, philhealth_number, pagibig_number, tin_number,
        work_location_id, work_mode, shift_start, shift_end, work_days, created_at, updated_at,
        departments ( id, name )
      `)
      .eq("profile_id", user.id)
      .maybeSingle(),
    getJobPostingPositionForProfile(user.id),
  ]);

  const profile = profileRes.data;
  let employee = empRes.data;

  if (!employee && user.email) {
    const { data: empByEmail } = await admin
      .from("employees")
      .select(`
        id, tenant_id, profile_id, application_id, department_id, reports_to, job_level,
        employee_number, job_title, employment_type, employment_status, start_date,
        probation_end_date, end_date, base_salary, pay_frequency, currency,
        sss_number, philhealth_number, pagibig_number, tin_number,
        work_location_id, work_mode, shift_start, shift_end, work_days, created_at, updated_at,
        departments ( id, name )
      `)
      .eq("email", user.email)
      .maybeSingle();
    employee = empByEmail;
  }

  const branchId = employee?.work_location_id ?? linkedJob?.workLocationId ?? null;

  const [remoteRes, branchRes, wlRes] = await Promise.all([
    employee?.id
      ? admin
          .from("employee_remote_residences")
          .select("id, employee_id, tenant_id, address, latitude, longitude, geofence_radius_meters, status, review_notes, reviewed_by, reviewed_at, created_at, updated_at")
          .eq("employee_id", employee.id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    branchId
      ? admin
          .from("office_branches")
          .select("id, name, address, latitude, longitude, radius_meters")
          .eq("id", branchId)
          .maybeSingle<OfficeBranch>()
      : Promise.resolve({ data: null }),
    branchId
      ? admin
          .from("work_locations")
          .select("id, name, address, latitude, longitude, radius_meters")
          .eq("id", branchId)
          .maybeSingle<OfficeBranch>()
      : Promise.resolve({ data: null }),
  ]);

  const remoteResidence = remoteRes.data ?? null;
  type EmployeeWithRelations = Employee & {
    departments?: Department | null;
  };
  const empTyped = employee as EmployeeWithRelations | null;
  const officeBranch: OfficeBranch | null = branchRes.data ?? wlRes.data ?? null;

  const sourceOfTruth = resolveEmployeeSourceOfTruth({
    employee,
    offer: linkedJob
      ? {
        job_title: linkedJob.offerTitle,
        work_setup: linkedJob.offerWorkSetup,
      }
      : null,
    jobPosting: linkedJob
      ? {
        title: linkedJob.title,
        department: linkedJob.departmentName,
        work_setup: linkedJob.jobWorkSetup,
      }
      : null,
    officeBranch,
    remoteResidence,
  });

  const rawMetadata = ((user as { raw_user_meta_data?: Record<string, unknown> }).raw_user_meta_data ?? {}) as Record<string, unknown>;
  const userMeta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const primaryIdentity = {
    firstName: profile?.first_name ?? null,
    lastName: profile?.last_name ?? null,
    fullName: (profile as { full_name?: string | null } | null)?.full_name ?? null,
    email: profile?.email ?? user.email ?? null,
  };
  const fallbackIdentity = {
    firstName: (userMeta.first_name ?? rawMetadata.first_name) as string | null | undefined,
    lastName: (userMeta.last_name ?? rawMetadata.last_name) as string | null | undefined,
    fullName: (userMeta.full_name ?? rawMetadata.full_name ?? userMeta.name ?? rawMetadata.name) as string | null | undefined,
    email: user.email ?? null,
  };
  const displayName = resolveUserDisplayName(primaryIdentity, fallbackIdentity);
  const userInitials = computeUserInitials(primaryIdentity, fallbackIdentity);
  const displayEmail = profile?.email ?? user.email ?? "";

  return (
    <PageContainer>
      <div className="w-full min-w-0 flex flex-col">
        <EmployeeProfileView
          profile={profile ?? null}
          employee={empTyped}
          displayName={displayName}
          userInitials={userInitials}
          displayEmail={displayEmail}
          remoteResidence={remoteResidence}
          officeBranch={officeBranch}
          linkedJobTitle={linkedJob?.title ?? null}
          linkedJobDepartment={linkedJob?.departmentName ?? null}
          linkedWorkMode={sourceOfTruth.workSetup}
          resolvedPosition={sourceOfTruth.position}
          resolvedDepartment={sourceOfTruth.department}
          resolvedWorkSetupLabel={sourceOfTruth.workSetupLabel}
          resolvedAssignedLocation={sourceOfTruth.assignedLocation}
        />
      </div>
    </PageContainer>
  );
}
