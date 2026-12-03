import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import Link from "next/link";
import { Briefcase, Layers, Send } from "lucide-react";
import { resolveUserRoutingContext } from "@/lib/offboarding-server";
import {
  ApplicationsMasterDetail,
  type MasterDetailApplicationItem,
} from "./_components/ApplicationsMasterDetail";
import { ApplicationRealtimeUpdates } from "./_components/ApplicationRealtimeUpdates";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { PortalHeroBanner, PortalHeroStatTile } from "@/components/pwa/PortalHeroBanner";

export const metadata = {
  title: "My Applications | Kayod Platform",
  description: "Track and manage your active and past job applications.",
};

/**
 * Raw data returned from Supabase
 */
interface InterviewSchedule {
  id: string;
  interview_type?: string | null;
  scheduled_at: string | null;
  duration_minutes: number | null;
  status: string;
  room_name: string | null;
}

interface JobPosting {
  title: string | null;
  work_setup: string | null;
  location: string | null;
  departments:
    | {
        name: string | null;
      }
    | null;
  profiles?:
    | {
        tenants?:
          | {
              name: string | null;
            }
          | {
              name: string | null;
            }[]
          | null;
      }
    | {
        tenants?:
          | {
              name: string | null;
            }
          | {
              name: string | null;
            }[]
          | null;
      }[]
    | null;
}

interface RawJobApplication {
  id: string;
  job_id: string | null;
  status: string | null;
  created_at: string | null;
  match_score: number | null;
  rejection_reason: string | null;

  interview_schedules: InterviewSchedule[] | null;

  job_postings: JobPosting | null;
}

/**
 * Legacy application data
 */
interface LegacyApplication {
  id: string;
  job_posting_id: string | null;
  status: string | null;
}

/**
 * Applicant document data
 */
interface ApplicantDocument {
  application_id: string;
  file_url: string | null;
  hr_verified: boolean | null;
}

/**
 * Data used by the application tracker.
 *
 * This is intentionally defined locally so this page does not
 * depend on ApplicationTrackerCardData being exported.
 */
interface FormattedApplication {
  id: string;
  status: string;
  matchScore: number | null;
  submittedAt: string;
  rejectionReason: string | null;

  interview: InterviewSchedule | null;

  job: {
    title: string;
    department: string;
    workMode: string;
    locationName: string;
    companyName: string | null;
  };

  documentsUrl: string | null;
  documentsOpenCount: number;
}

export default async function ApplicantApplicationsPage() {
  const supabase = await createClient();

  // ============================================================
  // 1. Authenticate user
  // ============================================================

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  // ============================================================
  // 2. Get user role
  // ============================================================

  const authRole = user.user_metadata?.role as string | undefined;

  const routing = await resolveUserRoutingContext(user.id, authRole);
  const role = routing.role;

  if (role === "employee") {
    redirect("/employee/dashboard");
  }

  if (role === "hr_manager" || role === "admin") {
    redirect("/hr");
  }

  // ============================================================
  // 3. Get job applications
  // ============================================================

  const admin = getAdminClient();
  const { data: jobAppsData, error: jobAppsError } = await admin
    .from("job_applications")
    .select(`
      id,
      job_id,
      status,
      created_at,
      match_score,
      rejection_reason,
      interview_schedules (
        id,
        interview_type,
        scheduled_at,
        duration_minutes,
        status,
        room_name
      ),
      job_postings:job_id (
        title,
        work_setup,
        location,
        departments (
          name
        ),
        profiles!job_postings_created_by_fkey (
          tenants (
            name
          )
        )
      )
    `)
    .eq("applicant_id", user.id)
    .order("created_at", { ascending: false });

  if (jobAppsError) {
    console.error(
      "Error loading job applications:",
      jobAppsError
    );
  }

  // ============================================================
  // 4. Get legacy applications
  // ============================================================

  const { data: legacyAppsData, error: legacyAppsError } =
    await supabase
      .from("applications")
      .select(`
        id,
        job_posting_id,
        status
      `)
      .eq("candidate_id", user.id);

  if (legacyAppsError) {
    console.error(
      "Error loading legacy applications:",
      legacyAppsError
    );
  }

  const legacyApps: LegacyApplication[] =
    legacyAppsData ?? [];

  const legacyIds = legacyApps.map(
    (application) => application.id
  );

  // ============================================================
  // 5. Get applicant documents
  // ============================================================

  let requestedDocuments: ApplicantDocument[] = [];

  if (legacyIds.length > 0) {
    const { data: documents, error: documentsError } =
      await supabase
        .from("applicant_documents")
        .select(`
          application_id,
          file_url,
          hr_verified
        `)
        .in("application_id", legacyIds);

    if (documentsError) {
      console.error(
        "Error loading applicant documents:",
        documentsError
      );
    }

    requestedDocuments = documents ?? [];
  }

  // ============================================================
  // 6. Format applications
  // ============================================================

  const rawApplications =
    (jobAppsData ?? []) as unknown as RawJobApplication[];

  const applicationIds = rawApplications.map((a) => a.id);
  const offerByAppId = new Map<string, { id: string; status: string | null }>();
  if (applicationIds.length > 0) {
    const { data: offersData } = await admin
      .from("job_offers")
      .select("id, application_id, status")
      .in("application_id", applicationIds)
      .order("created_at", { ascending: false });

    for (const offer of offersData ?? []) {
      const appId = offer.application_id as string | null;
      if (appId && !offerByAppId.has(appId)) {
        offerByAppId.set(appId, {
          id: offer.id as string,
          status: (offer.status as string | null) ?? null,
        });
      }
    }
  }

  const formattedApplications: MasterDetailApplicationItem[] =
    rawApplications.map((app) => {
      /**
       * Find the corresponding legacy application.
       */
      const legacyApplication = legacyApps.find(
        (legacy) =>
          legacy.job_posting_id === app.job_id
      );

      /**
       * Documents that are still requested/open.
       */
      const openDocuments = requestedDocuments.filter(
        (document) =>
          document.application_id ===
            legacyApplication?.id &&
          !document.file_url &&
          !document.hr_verified
      );

      /**
       * First scheduled interview, if any.
       */
      const interview =
        app.interview_schedules &&
        app.interview_schedules.length > 0
          ? app.interview_schedules[0]
          : null;

      const creatorProfile = Array.isArray(app.job_postings?.profiles)
        ? app.job_postings?.profiles[0]
        : app.job_postings?.profiles;
      const creatorTenant = Array.isArray(creatorProfile?.tenants)
        ? creatorProfile?.tenants[0]?.name
        : creatorProfile?.tenants?.name;
      const companyName = creatorTenant || null;

      return {
        id: app.id,

        status: app.status ?? "applied",

        matchScore: app.match_score ?? null,

        submittedAt:
          app.created_at ??
          new Date().toISOString(),

        rejectionReason:
          app.rejection_reason ?? null,

        interview,

        job: {
          title:
            app.job_postings?.title ??
            "Untitled Job",

          department:
            app.job_postings?.departments?.name ??
            "General",

          workMode:
            app.job_postings?.work_setup ??
            "onsite",

          locationName:
            app.job_postings?.location ??
            "Main Office",

          companyName,
        },

        documentsUrl:
          openDocuments.length > 0
            ? `/apply/applications/${app.id}/documents`
            : null,

        documentsOpenCount:
          openDocuments.length,

        offerStatus: offerByAppId.get(app.id)?.status ?? null,
        offerRouteId: offerByAppId.get(app.id)?.id ?? null,
      };
    });

  // ============================================================
  // 7. Overview statistics
  // ============================================================

  const totalSubmitted =
    formattedApplications.length;

  const activeApplicationsCount =
    formattedApplications.filter((application) => {
      const status =
        application.status.toLowerCase();

      return (
        status !== "rejected" &&
        status !== "withdrawn"
      );
    }).length;

  const inPipelineCount =
    formattedApplications.filter((application) => {
      const status =
        application.status.toLowerCase();

      return ![
        "rejected",
        "withdrawn",
        "hired",
      ].includes(status);
    }).length;

  // ============================================================
  // 8. Render page
  // ============================================================

  return (
    <div className="space-y-6">
      <ApplicationRealtimeUpdates userId={user.id} />

      <PortalHeroBanner
        title="My Applications"
        subtitle="Track your role progress and interview stages"
      >
        <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
          <PortalHeroStatTile
            label="Active Applications"
            value={activeApplicationsCount}
            sublabel="Open"
            icon={<Briefcase className="h-3.5 w-3.5 sm:h-4 sm:w-4" />}
          />
          <PortalHeroStatTile
            label="In Pipeline"
            value={inPipelineCount}
            sublabel="Active stage"
            icon={<Layers className="h-3.5 w-3.5 sm:h-4 sm:w-4" />}
          />
          <PortalHeroStatTile
            label="Total Submitted"
            value={totalSubmitted}
            sublabel="Lifetime"
            icon={<Send className="h-3.5 w-3.5 sm:h-4 sm:w-4" />}
          />
        </div>
      </PortalHeroBanner>

      {/* Applications */}
      {formattedApplications.length === 0 ? (
        <WorkspaceCard variant="glass" className="flex flex-col items-center justify-center px-6 py-16 text-center">
          <WorkspaceIconBadge tone="indigo" className="mb-6 h-16 w-16 rounded-full">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              className="h-8 w-8"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h6.586a2 2 0 011.414.586l3.414 3.414A2 2 0 0119 8.414V19a2 2 0 01-2 2z"
              />
            </svg>
          </WorkspaceIconBadge>

          <h2 className="text-xl font-semibold text-[#1E1B4B]">
            No Applications Found
          </h2>

          <p className="mt-2 max-w-md text-sm text-[#5B5896]">
            You haven&apos;t submitted any job applications yet.
            Browse available jobs and submit an application
            to start tracking here.
          </p>

          <Link
            href="/applicant/jobs"
            className="mt-6 inline-flex items-center justify-center rounded-xl bg-[#1E1B4B] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2a2666]"
          >
            Explore Openings
          </Link>
        </WorkspaceCard>
      ) : (
        <ApplicationsMasterDetail applications={formattedApplications} />
      )}
    </div>
  );
}