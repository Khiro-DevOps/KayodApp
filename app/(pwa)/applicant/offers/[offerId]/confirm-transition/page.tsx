import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCachedUser } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { resolveOfferCompensation } from "@/lib/offer-salary";
import ConfirmTransitionClient from "./ConfirmTransitionClient";

export const metadata: Metadata = {
  title: "Confirm Employee Onboarding",
};

export const dynamic = "force-dynamic";

const CONTRACTS_BUCKET = "job-offer-contracts";

export default async function ConfirmApplicantTransitionPage({
  params,
}: {
  params: Promise<{ offerId: string }>;
}) {
  const { offerId } = await params;
  const user = await getCachedUser();

  if (!user) {
    redirect("/login");
  }

  const admin = getAdminClient();

  let { data: offerRow } = await admin
    .from("job_offers")
    .select("*")
    .eq("id", offerId)
    .maybeSingle<Record<string, unknown>>();

  if (!offerRow) {
    const fallbackRes = await admin
      .from("job_offers")
      .select("*")
      .eq("application_id", offerId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<Record<string, unknown>>();
    offerRow = fallbackRes.data ?? null;
  }

  if (!offerRow) {
    redirect("/applicant/applications");
  }

  const resolvedOfferId = String(offerRow.id);
  const applicationId = String(offerRow.application_id ?? "");

  const { data: application } = await admin
    .from("job_applications")
    .select(
      `
      id,
      applicant_id,
      status,
      job_postings!job_applications_job_id_fkey (
        id,
        title,
        tenant_id,
        work_setup,
        department_id,
        salary_min,
        salary_max,
        department:departments!job_postings_department_id_fkey ( name )
      )
    `
    )
    .eq("id", applicationId)
    .maybeSingle<{
      id: string;
      applicant_id: string;
      status: string;
      job_postings: Record<string, unknown> | Record<string, unknown>[] | null;
    }>();

  if (!application || application.applicant_id !== user.id) {
    redirect("/applicant/applications");
  }

  const offerMeta =
    offerRow.job_metadata && typeof offerRow.job_metadata === "object"
      ? (offerRow.job_metadata as Record<string, unknown>)
      : {};

  const statusUpper = String(offerRow.status ?? "").trim().toUpperCase();
  const isCountersigned =
    ["FULLY_SIGNED", "HIRED", "HIRE_CONFIRMED"].includes(statusUpper) ||
    Boolean(offerRow.hr_countersigned_at) ||
    Boolean(offerMeta.hr_countersigned_at);

  if (!isCountersigned) {
    redirect(`/applicant/offer/${encodeURIComponent(application.id)}`);
  }

  const jobPosting = Array.isArray(application.job_postings)
    ? application.job_postings[0]
    : application.job_postings;

  const tenantId =
    (typeof offerRow.tenant_id === "string" && offerRow.tenant_id) ||
    (typeof jobPosting?.tenant_id === "string" && jobPosting.tenant_id) ||
    "";

  const { data: tenantRow } = tenantId
    ? await admin
        .from("tenants")
        .select("name")
        .eq("id", tenantId)
        .maybeSingle<{ name?: string | null }>()
    : { data: null };

  const signedContractPath =
    (typeof offerRow.signed_contract_pdf_path === "string" &&
      offerRow.signed_contract_pdf_path.trim()) ||
    (typeof offerMeta.signed_contract_pdf_path === "string" &&
      offerMeta.signed_contract_pdf_path.trim()) ||
    null;

  let signedContractUrl: string | null = null;
  if (signedContractPath && admin.storage) {
    const { data: signedData } = await admin.storage
      .from(CONTRACTS_BUCKET)
      .createSignedUrl(signedContractPath, 3600);
    signedContractUrl = signedData?.signedUrl ?? null;
  }

  const deptObj = Array.isArray(jobPosting?.department)
    ? jobPosting?.department[0]
    : (jobPosting?.department as { name?: string | null } | null | undefined);

  const companyName = tenantRow?.name?.trim() || "Company";
  const jobTitle =
    (typeof jobPosting?.title === "string" && jobPosting.title.trim()) ||
    (typeof offerRow.job_title === "string" && offerRow.job_title.trim()) ||
    "Team Member";
  const departmentName =
    (typeof offerRow.department === "string" && offerRow.department.trim()) ||
    deptObj?.name?.trim() ||
    "General Operations";
  const workSetup =
    (typeof offerRow.work_setup === "string" && offerRow.work_setup.trim()) ||
    (typeof jobPosting?.work_setup === "string" &&
      jobPosting.work_setup.trim()) ||
    "Onsite";
  const startDate =
    (typeof offerRow.start_date === "string" && offerRow.start_date) ||
    (typeof offerMeta.start_date === "string" && offerMeta.start_date) ||
    null;

  const offeredSalary = Number(offerRow.salary ?? offerRow.salary_max ?? 0);
  const comp = resolveOfferCompensation(
    {
      ...offerRow,
      job_metadata: offerMeta,
    },
    jobPosting as Parameters<typeof resolveOfferCompensation>[1],
    offeredSalary || 35000
  );

  const alreadyOnboarded =
    Boolean(offerMeta.employee_transition_confirmed_at) ||
    String(application.status ?? "").toLowerCase() === "hired";

  return (
    <ConfirmTransitionClient
      offerId={resolvedOfferId}
      applicationId={application.id}
      companyName={companyName}
      jobTitle={jobTitle}
      departmentName={departmentName}
      workSetup={workSetup}
      startDate={startDate}
      baseSalary={comp.baseSalary}
      monthlyAllowance={comp.monthlyAllowance}
      attendanceIncentive={comp.attendanceIncentive}
      signedContractUrl={signedContractUrl}
      hrSignerName={
        typeof offerMeta.hr_signer_name === "string"
          ? offerMeta.hr_signer_name
          : null
      }
      alreadyOnboarded={alreadyOnboarded}
    />
  );
}
