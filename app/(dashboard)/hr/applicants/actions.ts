"use server";

import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  computeCanonicalJobMatch,
  computeAndStoreApplicationMatch,
  fetchCachedMatchScore,
  persistCanonicalMatchCache,
  type CanonicalJobInput,
  type CanonicalResumeInput,
} from "@/lib/match-scoring";
import { notifyJobApplicationSubmitted } from "@/lib/notifications";
import { getHrJobScope } from "@/lib/hr-job-scope";
import { isBlockedFromJobApplication } from "@/lib/auth-routing";

export async function recalculateMatchScores() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Unauthorized" };
  const { data: profile } = await supabase.from("profiles").select("role, tenant_id").eq("id", user.id).single();
  if (!profile || !["hr", "hr_manager", "admin"].includes(String(profile.role))) return { success: false, error: "Forbidden" };

  const admin = getAdminClient();
  const jobScope = await getHrJobScope(admin, user.id);
  const { data: jobs } = await admin.from("job_postings").select("id").or(jobScope.filter);
  const tenantJobIds = (jobs ?? []).map((j) => j.id);

  if (tenantJobIds.length === 0) {
    return { success: true, scored: 0, skipped: 0, failed: 0 };
  }

  const { data: rows, error } = await admin
    .from("job_applications")
    .select("id")
    .in("job_id", tenantJobIds);

  if (error) return { success: false, error: error.message };
  const ids = (rows ?? []).map((row) => row.id);
  let scored = 0;
  let failed = 0;
  for (let index = 0; index < ids.length; index += 10) {
    const results = await Promise.all(
      ids.slice(index, index + 10).map((id) => computeAndStoreApplicationMatch(id, true))
    );
    scored += results.filter((result) => result.success).length;
    failed += results.filter((result) => !result.success).length;
  }
  revalidatePath("/hr/applicants");
  revalidatePath("/applicant/jobs");
  return { success: true, scored, skipped: 0, failed };
}

import { submitApplication as canonicalSubmitApplication } from "@/app/(dashboard)/applications/actions";

export async function submitApplication(formData: FormData) {
  return canonicalSubmitApplication(formData);
}

export async function withdrawApplication(formData: FormData) {
  const supabase = await createClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const applicationId = formData.get("application_id") as string;
  if (!applicationId) redirect("/applicant/applications");

  // Verify ownership on the canonical table — applicant can only withdraw their own
  const { data: application } = await supabase
    .from("job_applications")
    .select("id, applicant_id, status")
    .eq("id", applicationId)
    .single();

  if (!application || application.applicant_id !== user.id) {
    redirect("/applicant/applications");
  }

  // Can only withdraw from active (non-closed) statuses
  const closedStatuses = ["hired", "hire_confirmed", "rejected", "withdrawn"];
  if (closedStatuses.includes(application.status)) {
    redirect("/applicant/applications");
  }

  await supabase
    .from("job_applications")
    .update({
      status: "withdrawn",
      withdrawn_at: new Date().toISOString(),
      status_updated_at: new Date().toISOString(),
    })
    .eq("id", applicationId)
    .eq("applicant_id", user.id);

  revalidatePath("/hr/applicants");
  revalidatePath("/hr", "layout");
  revalidatePath("/applicant/applications");
  redirect("/applicant/applications?success=Application+withdrawn+successfully");
}
