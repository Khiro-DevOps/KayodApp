import type { Metadata } from "next";
import Link from "next/link";
import { Briefcase, Search } from "lucide-react";

import { createClient } from "@/lib/supabase/server";
import { effectiveRole } from "@/lib/roles";
import { PUBLIC_JOB_COLUMNS, getAppUrl, type PublicJobPosting } from "@/lib/public-jobs";
import PublicNavbar from "@/components/PublicNavbar";
import PublicFooter from "@/components/PublicFooter";
import JobsMasterDetailClient from "@/components/jobs/JobsMasterDetailClient";

export const metadata: Metadata = {
  title: "Open Jobs | Kayod",
  description: "Browse open job opportunities on Kayod across the Philippines.",
  openGraph: {
    title: "Open Jobs | Kayod",
    description: "Browse open job opportunities on Kayod across the Philippines.",
    url: getAppUrl("/jobs"),
    type: "website",
  },
};

const PAGE_SIZE = 12;

const WORK_SETUP_CHIPS = [
  { value: "", label: "All" },
  { value: "onsite", label: "On-site" },
  { value: "hybrid", label: "Hybrid" },
  { value: "remote", label: "Remote" },
] as const;

const EMPLOYMENT_TYPE_CHIPS = [
  { value: "", label: "All types" },
  { value: "full_time", label: "Full-time" },
  { value: "part_time", label: "Part-time" },
  { value: "contract", label: "Contract" },
  { value: "internship", label: "Internship" },
] as const;

interface JobsPageProps {
  searchParams: Promise<{
    q?: string;
    employment_type?: string;
    work_setup?: string;
    location?: string;
    job_category?: string;
    page?: string;
  }>;
}

function sanitizeSearchTerm(value: string): string {
  return value.replace(/[,()]/g, " ").trim();
}

function buildJobsUrl(params: Record<string, string | undefined>): string {
  const sp = new URLSearchParams();
  for (const [key, val] of Object.entries(params)) {
    if (val && val.trim()) {
      sp.set(key, val.trim());
    }
  }
  const qs = sp.toString();
  return qs ? `/jobs?${qs}` : "/jobs";
}

function getDashboardHref(role: string): string {
  if (role === "hr_manager" || role === "admin") return "/hr";
  if (role === "employee") return "/employee/dashboard";
  return "/applicant/dashboard";
}

export default async function PublicJobsPage({ searchParams }: JobsPageProps) {
  const raw = await searchParams;
  const q = raw.q?.trim() ?? "";
  const employmentType = raw.employment_type?.trim() ?? "";
  const workSetup = raw.work_setup?.trim() ?? "";
  const location = raw.location?.trim() ?? "";
  const jobCategory = raw.job_category?.trim() ?? "";
  const parsedPage = Number.parseInt(raw.page ?? "1", 10);
  const currentPage = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  const from = (currentPage - 1) * PAGE_SIZE;
  const to = from + PAGE_SIZE - 1;

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isLoggedIn = Boolean(user);
  let dashboardHref: string | null = null;
  if (user) {
    const rawMetadata = ((user as { raw_user_meta_data?: Record<string, unknown> })
      .raw_user_meta_data ?? {}) as Record<string, unknown>;
    const authRole = (user.user_metadata?.role ?? rawMetadata.role) as string | undefined;
    const { data: profile } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .maybeSingle<{ role?: string | null }>();
    dashboardHref = getDashboardHref(effectiveRole(profile?.role, authRole));
  }

  let query = supabase
    .from("public_job_postings")
    .select(PUBLIC_JOB_COLUMNS, { count: "exact" });

  if (q) {
    const safeQ = sanitizeSearchTerm(q);
    if (safeQ) {
      query = query.or(`title.ilike.%${safeQ}%,description.ilike.%${safeQ}%`);
    }
  }
  if (employmentType) {
    query = query.eq("employment_type", employmentType);
  }
  if (workSetup) {
    query = query.eq("work_setup", workSetup);
  }
  if (location) {
    query = query.ilike("location", `%${location}%`);
  }
  if (jobCategory) {
    query = query.eq("job_category", jobCategory);
  }

  const { data, count } = await query
    .order("published_at", { ascending: false, nullsFirst: false })
    .range(from, to)
    .returns<PublicJobPosting[]>();

  const jobs = data ?? [];
  const totalCount = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const hasFilters = Boolean(q || employmentType || workSetup || location || jobCategory);

  const filterParams = {
    q: q || undefined,
    employment_type: employmentType || undefined,
    work_setup: workSetup || undefined,
    location: location || undefined,
    job_category: jobCategory || undefined,
  };

  return (
      <div className="flex min-h-screen flex-col bg-[#F5F6FB] text-[#1E1B4B]">
        <PublicNavbar
          defaultTheme="dark"
          sticky={false}
          dashboardHref={dashboardHref}
          activePath="/jobs"
        />

        {/* Top Navy Hero Band tuned so #1E1B4B ends precisely at the midpoint of the search card */}
        <section
          data-nav-theme="dark"
          className="relative overflow-hidden bg-[#1E1B4B] pb-24 pt-8 text-white"
        >
          <div className="pointer-events-none absolute -left-40 -top-40 h-[520px] w-[520px] rounded-full border border-white/[0.07]" />
          <div className="pointer-events-none absolute -bottom-56 right-12 h-[640px] w-[640px] rounded-full border border-white/[0.07]" />

          <div className="relative mx-auto flex w-full max-w-7xl flex-wrap items-end justify-between gap-4 px-4 sm:px-6 lg:px-8">
            <div>
              <span className="inline-flex items-center rounded-full border border-white/15 bg-white/10 px-3 py-0.5 text-[11px] font-semibold text-indigo-100">
                {totalCount === 1 ? "1 open role" : `${totalCount} open roles`}
              </span>
              <h1 className="mt-2 font-[family-name:var(--font-poppins)] text-2xl font-bold tracking-tight text-white sm:text-3xl">
                Explore Verified Roles
              </h1>
            </div>

            {hasFilters ? (
              <Link
                href="/jobs"
                className="inline-flex min-h-[38px] items-center rounded-[12px] border border-white/20 bg-white/10 px-4 text-xs font-semibold text-white transition-colors hover:bg-white/20"
              >
                Clear filters
              </Link>
            ) : null}
          </div>
        </section>

          {/* Clean #F5F6FB Lower Canvas with Ultra-Light Orbital Rings */}
          <div className="relative flex flex-1 flex-col overflow-x-clip bg-[#F5F6FB] pb-10">
            <div className="pointer-events-none absolute inset-0 overflow-hidden">
              <div className="absolute left-1/2 top-20 h-[920px] w-[920px] -translate-x-1/2 rounded-full border border-[#1E1B4B]/[0.05]" />
              <div className="absolute -bottom-64 -left-40 h-[680px] w-[680px] rounded-full border border-[#1E1B4B]/[0.05]" />
            </div>

            {/* Overlapping Floating Search & Filter Bar (Tier 1 WorkspaceCard) */}
            <div className="relative z-20 mx-auto -mt-16 w-full max-w-7xl px-4 sm:px-6 lg:px-8">
                <section className="space-y-3 rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white/95 p-4 shadow-[0_20px_40px_-15px_rgba(30,27,75,0.08)] backdrop-blur-xl sm:p-5">
                  <form
                    method="get"
                    action="/jobs"
                    className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-12"
                  >
                    <div className="relative lg:col-span-5">
                      <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5B5896]" />
                      <input
                        type="text"
                        name="q"
                        defaultValue={q}
                        placeholder="Search role title or keywords"
                        className="min-h-[42px] w-full rounded-[12px] border border-[#1E1B4B]/10 bg-[#F5F6FB] py-2 pl-10 pr-3.5 text-sm text-[#1E1B4B] placeholder:text-[#4E4B73]/65 focus:border-[#1E1B4B] focus:bg-white focus:outline-none"
                      />
                    </div>

                    <div className="lg:col-span-3">
                      <input
                        type="text"
                        name="location"
                        defaultValue={location}
                        placeholder="Location (e.g. Cebu, Manila)"
                        className="min-h-[42px] w-full rounded-[12px] border border-[#1E1B4B]/10 bg-[#F5F6FB] px-3.5 py-2 text-sm text-[#1E1B4B] placeholder:text-[#4E4B73]/65 focus:border-[#1E1B4B] focus:bg-white focus:outline-none"
                      />
                    </div>

                    <div className="lg:col-span-2">
                      <input
                        type="text"
                        name="job_category"
                        defaultValue={jobCategory}
                        placeholder="Category"
                        className="min-h-[42px] w-full rounded-[12px] border border-[#1E1B4B]/10 bg-[#F5F6FB] px-3.5 py-2 text-sm text-[#1E1B4B] placeholder:text-[#4E4B73]/65 focus:border-[#1E1B4B] focus:bg-white focus:outline-none"
                      />
                    </div>

                    {workSetup ? <input type="hidden" name="work_setup" value={workSetup} /> : null}
                    {employmentType ? (
                      <input type="hidden" name="employment_type" value={employmentType} />
                    ) : null}

                    <div className="lg:col-span-2">
                      <button
                        type="submit"
                        className="min-h-[42px] w-full cursor-pointer rounded-[12px] bg-[#1E1B4B] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#282463]"
                      >
                        Search Jobs
                      </button>
                    </div>
                  </form>

                  <div className="flex flex-col gap-2 border-t border-[#1E1B4B]/[0.08] pt-3 lg:flex-row lg:items-center lg:justify-between">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {WORK_SETUP_CHIPS.map((chip) => {
                        const active = workSetup === chip.value;
                        return (
                          <Link
                            key={`ws-${chip.value || "all"}`}
                            href={buildJobsUrl({
                              ...filterParams,
                              work_setup: chip.value || undefined,
                              page: undefined,
                            })}
                            className={`inline-flex min-h-[34px] shrink-0 items-center rounded-full border px-3.5 text-xs font-semibold transition-colors ${active
                                ? "border-[#1E1B4B] bg-[#1E1B4B] text-white"
                                : "border-[#1E1B4B]/12 bg-white/75 text-[#4E4B73] hover:border-[#1E1B4B]/40 hover:text-[#1E1B4B]"
                              }`}
                          >
                            {chip.label}
                          </Link>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {EMPLOYMENT_TYPE_CHIPS.map((chip) => {
                        const active = employmentType === chip.value;
                        return (
                          <Link
                            key={`et-${chip.value || "all"}`}
                            href={buildJobsUrl({
                              ...filterParams,
                              employment_type: chip.value || undefined,
                              page: undefined,
                            })}
                            className={`inline-flex min-h-[34px] shrink-0 items-center rounded-full border px-3.5 text-xs font-semibold transition-colors ${active
                                ? "border-[#1E1B4B] bg-[#1E1B4B] text-white"
                                : "border-[#1E1B4B]/12 bg-white/75 text-[#4E4B73] hover:border-[#1E1B4B]/40 hover:text-[#1E1B4B]"
                              }`}
                          >
                            {chip.label}
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                </section>
            </div>

            {/* Master-Detail Container (Natural Scroll + Sticky Right Detail Card) */}
            <main className="relative z-10 mx-auto mt-6 flex w-full max-w-7xl flex-1 flex-col px-4 pb-8 sm:px-6 lg:px-8">
              {jobs.length === 0 ? (
                <div className="rounded-[26px] border border-white/90 bg-white/75 p-12 text-center shadow-[0_16px_36px_-10px_rgba(30,27,75,0.08)] backdrop-blur-xl">
                  <Briefcase className="mx-auto h-10 w-10 text-[#5B5896]" />
                  <h2 className="mt-3 font-[family-name:var(--font-poppins)] text-lg font-bold text-[#1E1B4B]">
                    No jobs found
                  </h2>
                  <p className="mt-1 text-sm text-[#4E4B73]">
                    {hasFilters
                      ? "Try adjusting or clearing your search filters."
                      : "There are no open positions right now. Check back soon."}
                  </p>
                  {hasFilters ? (
                    <Link
                      href="/jobs"
                      className="mt-5 inline-flex min-h-[42px] items-center rounded-[12px] bg-[#1E1B4B] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#282463]"
                    >
                      Clear filters
                    </Link>
                  ) : null}
                </div>
              ) : (
                <JobsMasterDetailClient
                  jobs={jobs}
                  isLoggedIn={isLoggedIn}
                  pagination={{
                    currentPage,
                    totalPages,
                    prevHref:
                      currentPage > 1
                        ? buildJobsUrl({ ...filterParams, page: String(currentPage - 1) })
                        : null,
                    nextHref:
                      currentPage < totalPages
                        ? buildJobsUrl({ ...filterParams, page: String(currentPage + 1) })
                        : null,
                  }}
                />
              )}
            </main>

            <div className="relative z-10 px-4 sm:px-6 lg:px-8">
              <PublicFooter />
            </div>
          </div>
        </div>
        );
}
