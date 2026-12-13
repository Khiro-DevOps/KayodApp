import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { devRouteGuard } from "@/lib/dev-guard";
import { getAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export async function POST(req: NextRequest) {
  const guard = await devRouteGuard();
  if (guard) return guard;

  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Not available" }, { status: 404 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await req.json().catch(() => ({}))) as { applicationId?: string };
  let applicationId = body?.applicationId?.trim();

  const admin = getAdminClient();
  const now = new Date().toISOString();

  if (!applicationId) {
    // Auto-resolve Juan Dela Cruz's active application in SG Engineering (or latest offer-stage app)
    const { data: sgTenant } = await admin
      .from("tenants")
      .select("id")
      .ilike("name", "%SG Engineering%")
      .limit(1)
      .maybeSingle<{ id: string }>();

    if (sgTenant?.id) {
      const { data: sgJobs } = await admin
        .from("job_postings")
        .select("id")
        .eq("tenant_id", sgTenant.id);
      const sgJobIds = (sgJobs ?? []).map((j) => j.id).filter(Boolean);
      if (sgJobIds.length > 0) {
        const { data: juanApp } = await admin
          .from("job_applications")
          .select("id, profiles!job_applications_applicant_id_fkey(first_name, last_name)")
          .in("job_id", sgJobIds)
          .order("updated_at", { ascending: false })
          .limit(20);
        const match = (juanApp ?? []).find((row) => {
          const p = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
          const full = `${p?.first_name ?? ""} ${p?.last_name ?? ""}`.toLowerCase();
          return full.includes("juan");
        });
        applicationId = match?.id ?? juanApp?.[0]?.id;
      }
    }
  }

  if (!applicationId) {
    return NextResponse.json({ error: "applicationId is required" }, { status: 400 });
  }

  // 1. Fetch job_applications first so applicant_id is known up front
  const { data: app, error: appLookupError } = await admin
    .from("job_applications")
    .select("id, applicant_id")
    .eq("id", applicationId)
    .maybeSingle();

  if (appLookupError) {
    return NextResponse.json({ error: appLookupError.message }, { status: 500 });
  }

  if (!app) {
    return NextResponse.json({ error: "Application not found" }, { status: 404 });
  }

  // 2. Delete employee_remote_residences & employees rows FIRST so FKs never block cleanup
  let applicantEmail: string | null = null;
  if (app.applicant_id) {
    const { data: applicantProf } = await admin
      .from("profiles")
      .select("email")
      .eq("id", app.applicant_id)
      .maybeSingle<{ email: string | null }>();
    applicantEmail = applicantProf?.email ?? null;
  }

  const employeeOrParts = [`application_id.eq.${applicationId}`];
  if (app.applicant_id) employeeOrParts.push(`profile_id.eq.${app.applicant_id}`);
  if (applicantEmail) employeeOrParts.push(`email.eq.${applicantEmail}`);

  const { data: matchingEmployees } = await admin
    .from("employees")
    .select("id")
    .or(employeeOrParts.join(","));
  const matchingEmployeeIds = (matchingEmployees ?? [])
    .map((row) => row.id)
    .filter((id): id is string => Boolean(id));

  if (matchingEmployeeIds.length > 0) {
    await admin
      .from("employee_remote_residences")
      .delete()
      .in("employee_id", matchingEmployeeIds);
  }

  const employeeDeleteQuery = app.applicant_id
    ? admin
        .from("employees")
        .delete()
        .or(`application_id.eq.${applicationId},profile_id.eq.${app.applicant_id}`)
    : admin.from("employees").delete().eq("application_id", applicationId);

  const { error: employeeError } = await employeeDeleteQuery;

  if (employeeError) {
    return NextResponse.json({ error: employeeError.message }, { status: 500 });
  }

  // 3. Delete job_offer_negotiations rows if table exists
  try {
    await admin
      .from("job_offer_negotiations")
      .delete()
      .eq("application_id", applicationId);
  } catch {
    // Table may not exist in all environments; ignore
  }

  // 4. Delete signed_documents rows for this application
  const { error: signedDocsError } = await admin
    .from("signed_documents")
    .delete()
    .eq("application_id", applicationId);

  if (signedDocsError) {
    return NextResponse.json({ error: signedDocsError.message }, { status: 500 });
  }

  // 4b. Remove any orphaned PDFs in job-offer-contracts storage bucket before deleting job_offers
  try {
    const { data: existingOffers } = await admin
      .from("job_offers")
      .select("id, tenant_id, contract_pdf_path, signed_contract_pdf_path")
      .eq("application_id", applicationId);

    const pathsToRemove = new Set<string>();
    for (const off of existingOffers ?? []) {
      const o = off as {
        id: string;
        tenant_id?: string | null;
        contract_pdf_path?: string | null;
        signed_contract_pdf_path?: string | null;
      };
      if (o.contract_pdf_path) pathsToRemove.add(o.contract_pdf_path);
      if (o.signed_contract_pdf_path) pathsToRemove.add(o.signed_contract_pdf_path);
      const folderTenant = o.tenant_id || "default-tenant";
      pathsToRemove.add(`${folderTenant}/${o.id}/offer-draft.pdf`);
      pathsToRemove.add(`${folderTenant}/${o.id}/signed-contract.pdf`);
    }
    if (pathsToRemove.size > 0 && admin.storage) {
      await admin.storage
        .from("job-offer-contracts")
        .remove(Array.from(pathsToRemove));
    }
  } catch {
    // Non-blocking storage cleanup
  }

  // 5. Delete job_offers rows for this application
  const { error: jobOffersError } = await admin
    .from("job_offers")
    .delete()
    .eq("application_id", applicationId);

  if (jobOffersError) {
    return NextResponse.json({ error: jobOffersError.message }, { status: 500 });
  }

  // 6. Best-effort cleanup of offer/hire notifications for this applicant
  if (app.applicant_id) {
    try {
      await admin
        .from("notifications")
        .delete()
        .eq("recipient_id", app.applicant_id)
        .in("type", ["hire_confirmed", "offer_letter", "offer_signed"])
        .ilike("action_url", `%${applicationId}%`);
    } catch {
      // Non-blocking notification cleanup
    }
  }

  // 7. Reset job_applications.status to 'offer' and contract_offer_id to null
  const { error: appUpdateError } = await admin
    .from("job_applications")
    .update({
      status: "offer",
      contract_offer_id: null,
      updated_at: now,
    })
    .eq("id", applicationId);

  if (appUpdateError) {
    return NextResponse.json({ error: appUpdateError.message }, { status: 500 });
  }

  // 8. Reset profiles.role and auth user_metadata.role back to 'candidate' if currently 'employee'
  if (app.applicant_id) {
    const { error: profileError } = await admin
      .from("profiles")
      .update({
        role: "candidate",
        updated_at: now,
      })
      .eq("id", app.applicant_id)
      .eq("role", "employee");

    if (profileError) {
      return NextResponse.json({ error: profileError.message }, { status: 500 });
    }

    try {
      await admin.auth.admin.updateUserById(app.applicant_id, {
        user_metadata: { role: "candidate" },
      });
    } catch {
      // Non-blocking fallback
    }
  }

  revalidatePath("/dev-tools");
  revalidatePath("/hr/applicants");
  revalidatePath("/hr/offers");
  revalidatePath("/applicant/applications");

  return NextResponse.json({
    success: true,
    applicationId,
    status: "offer",
  });
}
