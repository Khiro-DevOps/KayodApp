import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Apply for Job",
};
import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import type { JobPosting, Resume } from "@/lib/types";
import { isCandidateRole } from "@/lib/roles";
import { submitApplication } from "@/app/(dashboard)/hr/applicants/actions";
import ApplyFormClient from "@/app/(dashboard)/jobs/[id]/apply/apply-form-client";

export default async function ApplicantApplyPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (!isCandidateRole(profile?.role)) redirect("/applicant/dashboard");

  const { data: job } = await supabase
    .from("job_postings")
    .select("*, departments(name)")
    .eq("id", id)
    .eq("is_published", true)
    .single<JobPosting>();

  if (!job) notFound();

  const { data: existing } = await supabase
    .from("job_applications")
    .select("id, status")
    .eq("applicant_id", user.id)
    .eq("job_id", id)
    .maybeSingle();

  const isActiveExisting =
    Boolean(existing) &&
    String(existing?.status ?? "").trim().toLowerCase() !== "withdrawn";

  if (isActiveExisting) {
    redirect(`/applicant/jobs/${id}?already_applied=true`);
  }

  const { data: resumes } = await supabase
    .from("resumes")
    .select("*")
    .eq("candidate_id", user.id)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .returns<Resume[]>();

  const companyName = job.departments
    ? (job.departments as unknown as { name: string }).name
    : null;

  const hasResume = (resumes?.length ?? 0) > 0;

  if (!hasResume) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-2xl">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#ECEAF9] text-[#5B5896]">
            <span className="material-symbols-outlined text-[28px]">description</span>
          </div>
          <h2 className="mt-4 text-xl font-bold text-[#1E1B4B]">
            Resume Required to Apply
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Upload or create a resume to streamline and find matched jobs way easier before
            submitting your application for <span className="font-semibold text-[#1E1B4B]">{job.title}</span>.
          </p>
          <div className="mt-6 flex flex-col gap-2.5">
            <Link
              href="/applicant/resume"
              className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#1E1B4B] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#282463]"
            >
              Upload / Create Resume →
            </Link>
            <Link
              href="/applicant/jobs"
              className="inline-flex min-h-[40px] w-full items-center justify-center rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
            >
              Back to Jobs
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Link
          href={`/applicant/jobs/${id}`}
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-card-bg text-text-muted transition-colors hover:bg-surface-container-low hover:text-text-main"
        >
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="h-5 w-5">
            <path fillRule="evenodd" d="M17 10a.75.75 0 0 1-.75.75H5.612l4.158 3.96a.75.75 0 1 1-1.04 1.08l-5.5-5.25a.75.75 0 0 1 0-1.08l5.5-5.25a.75.75 0 1 1 1.04 1.08L5.612 9.25H16.25A.75.75 0 0 1 17 10Z" clipRule="evenodd" />
          </svg>
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold text-text-main">Apply</h1>
        </div>
      </div>

      <div className="rounded-xl border border-border bg-card-bg p-4">
        <p className="text-sm font-semibold text-text-main">{job.title}</p>
        {companyName && (
          <p className="mt-0.5 text-xs text-text-muted">{companyName}</p>
        )}
        {job.location && (
          <p className="mt-0.5 text-xs text-text-muted">{job.location}</p>
        )}
      </div>

      <ApplyFormClient
        jobId={id}
        resumes={resumes || []}
        submitAction={submitApplication}
      />
    </div>
  );
}
