import type { Metadata } from "next";
import { createClient, getCachedProfile, getCachedUser } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Application Details",
};
import { getAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import PageContainer from "@/components/ui/page-container";
import { effectiveRole, isHRRole } from "@/lib/roles";
import type { OfferNegotiationRow } from "@/app/actions/offer-negotiation";
import type { Profile, Application } from "@/lib/types";
import ApplicationDetailView from "@/app/(dashboard)/applicants/[id]/documents/application-detail-view";
import type { ApplicantNegotiationSchedule } from "@/components/interviews/ApplicantNegotiationCard";
import type {
  InterviewModality,
  InterviewProposalRound,
  NegotiationStatus,
} from "@/lib/interview-negotiation";
import { resolveApplicationInterviews } from "@/lib/interview-guardrails";

function normalizeName(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function deriveNamesFromUser(user: {
  email?: string | null;
  user_metadata?: unknown;
  raw_user_meta_data?: unknown;
}): { firstName: string; lastName: string } {
  const metadata = (user.user_metadata ?? {}) as Record<string, unknown>;
  const rawMetadata = (user.raw_user_meta_data ?? {}) as Record<string, unknown>;

  const firstName = normalizeName(metadata.first_name ?? rawMetadata.first_name);
  const lastName = normalizeName(metadata.last_name ?? rawMetadata.last_name);
  if (firstName || lastName) {
    return { firstName, lastName };
  }

  const fullName = normalizeName(metadata.full_name ?? rawMetadata.full_name ?? metadata.name ?? rawMetadata.name);
  if (fullName) {
    const [first, ...rest] = fullName.split(/\s+/);
    return {
      firstName: first ?? "",
      lastName: rest.join(" "),
    };
  }

  const handleFallback = normalizeName((user.email ?? "").split("@")[0]).replace(/[._-]+/g, " ").trim();
  return {
    firstName: handleFallback || "User",
    lastName: "",
  };
}

function isActiveSignedDocumentStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return ["sent", "pending", "negotiating"].includes(String(status).toLowerCase());
}

function isActiveJobOfferStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return ["draft", "sent", "negotiating", "pending_review", "pending", "negotiation_pending"].includes(
    String(status).toLowerCase()
  );
}

export default async function ApplicantApplicationDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [{ id }, supabase, user] = await Promise.all([
    params,
    createClient(),
    getCachedUser(),
  ]);
  if (!user) redirect("/login");

  const authRole = (user.user_metadata?.role) as string | undefined;
  const admin = getAdminClient();

  const [profile, { data: rawApplication }] = await Promise.all([
    getCachedProfile(user.id),
    admin
      .from("job_applications")
      .select(`
        id,
        job_id,
        contract_offer_id,
        applicant_id,
        resume_id,
        status,
        cover_letter,
        match_score,
        hr_notes,
        created_at,
        updated_at,
        profiles!job_applications_applicant_id_fkey ( id, first_name, last_name, email, phone, avatar_url, city, country ),
        resumes ( id, title, pdf_url, content_text, deleted_at ),
        job_postings!job_applications_job_id_fkey (
          id,
          title,
          location,
          work_setup,
          is_strict_onsite,
          description,
          salary_min,
          salary_max,
          currency,
          employment_type,
          profiles!job_postings_created_by_fkey (
            tenants ( name )
          )
        )
      `)
      .eq("id", id)
      .single(),
  ]);

  const role = effectiveRole(profile?.role, authRole);
  const isHR = isHRRole(role);

  if (!rawApplication) {
    redirect("/applicant/applications");
  }

  const application = {
    ...rawApplication,
    candidate_id: rawApplication.applicant_id,
    job_posting_id: rawApplication.job_id,
    submitted_at: rawApplication.created_at,
    profiles: Array.isArray(rawApplication.profiles) ? rawApplication.profiles[0] : rawApplication.profiles,
    resumes: Array.isArray(rawApplication.resumes) ? rawApplication.resumes[0] : rawApplication.resumes,
    job_postings: Array.isArray(rawApplication.job_postings) ? rawApplication.job_postings[0] : rawApplication.job_postings,
  } as unknown as Application;

  // Access control: Candidates can only view their own applications
  if (rawApplication.applicant_id !== user.id && !isHR) {
    redirect("/applicant/applications");
  }

  // Repair candidate profile names from auth metadata when stale/missing (avoid extra admin auth call when viewing own application).
  try {
    const candidateId = rawApplication.applicant_id;
    const candidateProfile = (application.profiles ?? {}) as {
      first_name?: string | null;
      last_name?: string | null;
    };

    const currentFirst = normalizeName(candidateProfile.first_name);
    const currentLast = normalizeName(candidateProfile.last_name);
    const authUser =
      candidateId === user.id
        ? user
        : !currentFirst && !currentLast
          ? (await admin.auth.admin.getUserById(candidateId)).data?.user
          : null;

    if (authUser) {
      const { firstName, lastName } = deriveNamesFromUser(authUser);

      if ((firstName || lastName) && (currentFirst !== firstName || currentLast !== lastName)) {
        await admin
          .from("profiles")
          .update({ first_name: firstName, last_name: lastName })
          .eq("id", candidateId);

        (application.profiles as { first_name?: string; last_name?: string }).first_name = firstName;
        (application.profiles as { first_name?: string; last_name?: string }).last_name = lastName;
      }
    }
  } catch {
    // Non-blocking
  }

  const jobOfferColumns =
    "id, status, salary, start_date, work_setup, work_mode, work_location_id, department, probation_days, latest_docuseal_url, contract_template_id, job_metadata, metadata, is_active, created_at, updated_at";

  const offerSelect = `
          id,
          status,
          signing_method,
          docuseal_submission_url,
          contract_template_id,
          signed_at,
          contract_templates (
            id,
            template_name,
            docuseal_template_id
          )
        `;

  // Fetch interviews, templates, offers, and signed docs in a single parallel wave
  const [
    { data: interviews },
    { data: scheduleRows },
    { data: contractTemplates },
    { data: jobOffer },
    { data: latestJobOffer },
    { data: activeSignedDocumentById },
  ] = await Promise.all([
    admin
      .from("interviews")
      .select(`
        id,
        application_id,
        scheduled_by,
        status,
        interview_type,
        available_modes,
        location_details,
        applicant_selection,
        scheduled_at,
        duration_minutes,
        timezone,
        location_address,
        location_notes,
        video_room_url,
        video_room_name,
        video_provider,
        room_not_before,
        room_expires_at,
        interviewer_notes,
        interview_score,
        created_at,
        updated_at,
        profiles ( first_name, last_name, email )
      `)
      .eq("application_id", id)
      .order("scheduled_at", { ascending: false }),
    admin
      .from("interview_schedules")
      .select(
        "id, application_id, status, interview_type, scheduled_at, duration_minutes, meeting_type, meeting_link, room_name, interview_notes, modality, negotiation_status, reschedule_count, requires_recruiter_intervention, confirmed_slot, proposed_slots, created_at"
      )
      .eq("application_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("contract_templates")
      .select("id, template_name, docuseal_template_id")
      .eq("job_posting_id", rawApplication.job_id)
      .order("created_at", { ascending: false }),
    supabase
      .from("job_offer_applications")
      .select("id")
      .eq("application_id", application.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin
      .from("job_offers")
      .select(jobOfferColumns)
      .eq("application_id", application.id)
      .eq("is_active", true)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    application.contract_offer_id
      ? admin
          .from("signed_documents")
          .select(offerSelect)
          .eq("id", application.contract_offer_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const resolvedSchedules = resolveApplicationInterviews(
    (scheduleRows ?? []).map((s: Record<string, unknown>) => ({
      ...s,
      id: String(s.id),
      status: String(s.status ?? "scheduled"),
      interview_type: (s.interview_type as string | null) ?? "hr_interview",
      scheduled_at: (s.scheduled_at as string | null) ?? null,
      confirmed_slot: (s.confirmed_slot as string | null) ?? null,
      proposed_slots: (s.proposed_slots as Array<string | { start_time?: string | null }>) ?? [],
      created_at: (s.created_at as string | null) ?? null,
      negotiation_status: (s.negotiation_status as string | null) ?? null,
    })),
    rawApplication.status
  );

  const activeRow = resolvedSchedules.activeSchedule as Record<string, unknown> | null;
  const activeScheduleMapped = activeRow
    ? [
        {
          id: String(activeRow.id),
          application_id: String(activeRow.application_id),
          status: String(activeRow.status ?? "scheduled"),
          interview_type: (activeRow.interview_type as string | null) ?? "hr_interview",
          scheduled_at: (activeRow.scheduled_at as string | null) ?? null,
          timezone: "Asia/Manila",
          video_room_url: activeRow.scheduled_at
            ? `/applicant/interviews/${encodeURIComponent(String(activeRow.id))}/room`
            : null,
          location_notes:
            activeRow.meeting_type === "in_person"
              ? "In-person interview at office branch."
              : "Online video room opens 10 minutes before the scheduled start time.",
          profiles: null,
        },
      ]
    : [];

  const previousSchedulesMapped = resolvedSchedules.previousSchedules.map(
    ({ schedule: s, displayBadge, displayTimestamp }) => ({
      id: String(s.id),
      application_id: String((s as Record<string, unknown>).application_id ?? id),
      status: displayBadge,
      interview_type: (s.interview_type as string | null) ?? "hr_interview",
      scheduled_at: displayTimestamp,
      timezone: "Asia/Manila",
      video_room_url: null,
      location_notes: null,
      profiles: null,
    })
  );

  const isActiveNegotiationCard = Boolean(
    activeRow &&
      (() => {
        const status = String(activeRow.status ?? "").toLowerCase();
        const negStatus = String(activeRow.negotiation_status ?? "").toUpperCase();
        return (
          negStatus === "PROPOSED_TO_APPLICANT" ||
          negStatus === "CHANGE_REQUESTED" ||
          status === "pending_applicant" ||
          status === "proposed" ||
          status === "pending_selection"
        );
      })()
  );

  const mergedInterviews = [
    ...(isActiveNegotiationCard ? [] : activeScheduleMapped),
    ...previousSchedulesMapped,
    ...(interviews ?? []),
  ];

  const scheduleIds = (scheduleRows ?? []).map((s: Record<string, unknown>) => String(s.id));
  const proposalsByScheduleId = new Map<string, InterviewProposalRound[]>();
  if (scheduleIds.length > 0) {
    const { data: proposalRows } = await admin
      .from("interview_schedule_proposals")
      .select("id, tenant_id, interview_schedule_id, round_number, proposed_by, actor_user_id, proposed_slots, proposed_modality, note, is_active, accepted_slot, created_at")
      .in("interview_schedule_id", scheduleIds)
      .order("round_number", { ascending: true });
    for (const row of (proposalRows ?? []) as InterviewProposalRound[]) {
      const list = proposalsByScheduleId.get(row.interview_schedule_id) ?? [];
      list.push(row);
      proposalsByScheduleId.set(row.interview_schedule_id, list);
    }
  }

  const isStrictOnsiteJob = Boolean(
    (rawApplication.job_postings as { is_strict_onsite?: boolean } | null)?.is_strict_onsite
  );

  const negotiationSchedules: ApplicantNegotiationSchedule[] = activeRow
    ? (() => {
        const status = String(activeRow.status ?? "").toLowerCase();
        const rawNegStatus = String(activeRow.negotiation_status ?? "").toUpperCase();
        const isPendingOrProposal =
          rawNegStatus === "PROPOSED_TO_APPLICANT" ||
          rawNegStatus === "CHANGE_REQUESTED" ||
          status === "pending_applicant" ||
          status === "proposed" ||
          status === "pending_selection";
        if (!isPendingOrProposal) return [];

        const effectiveNegStatus: NegotiationStatus =
          rawNegStatus === "CHANGE_REQUESTED"
            ? "CHANGE_REQUESTED"
            : rawNegStatus === "PROPOSED_TO_APPLICANT" ||
                status === "pending_applicant" ||
                status === "proposed" ||
                status === "pending_selection"
              ? "PROPOSED_TO_APPLICANT"
              : ((activeRow.negotiation_status ?? "PROPOSED_TO_APPLICANT") as NegotiationStatus);

        let proposals = proposalsByScheduleId.get(String(activeRow.id)) ?? [];
        if (proposals.length === 0 && Array.isArray(activeRow.proposed_slots)) {
          const fallbackSlots = (
            activeRow.proposed_slots as Array<string | { start_time?: string | null }>
          )
            .map((item) => (typeof item === "string" ? item : item?.start_time ?? ""))
            .filter((s): s is string => Boolean(s));
          if (fallbackSlots.length > 0) {
            proposals = [
              {
                id: `legacy-${String(activeRow.id)}`,
                tenant_id: null,
                interview_schedule_id: String(activeRow.id),
                round_number: 1,
                proposed_by: "PANEL",
                actor_user_id: "",
                proposed_slots: fallbackSlots,
                proposed_modality: (String(activeRow.modality ?? "ONLINE").toUpperCase() === "ONSITE"
                  ? "ONSITE"
                  : "ONLINE") as InterviewModality,
                note: null,
                is_active: true,
                accepted_slot: null,
                created_at: (activeRow.created_at as string | null) ?? new Date().toISOString(),
              },
            ];
          }
        }

        return [
          {
            id: String(activeRow.id),
            interviewType: String(activeRow.interview_type ?? "hr_interview"),
            modality: (String(activeRow.modality ?? "ONLINE").toUpperCase() === "ONSITE"
              ? "ONSITE"
              : "ONLINE") as InterviewModality,
            negotiationStatus: effectiveNegStatus,
            rescheduleCount:
              typeof activeRow.reschedule_count === "number" ? activeRow.reschedule_count : 0,
            requiresRecruiterIntervention: Boolean(activeRow.requires_recruiter_intervention),
            confirmedSlot: (activeRow.confirmed_slot as string | null) ?? null,
            scheduledAt: (activeRow.scheduled_at as string | null) ?? null,
            meetingLink: (activeRow.meeting_link as string | null) ?? null,
            durationMinutes:
              typeof activeRow.duration_minutes === "number" ? activeRow.duration_minutes : 60,
            isStrictOnsite: isStrictOnsiteJob,
            proposals,
          },
        ];
      })()
    : [];

  const { data: latestJobOfferFallback } = latestJobOffer
    ? { data: null }
    : await admin
      .from("job_offers")
      .select(jobOfferColumns)
      .eq("application_id", application.id)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

  const targetJobOffer = latestJobOffer ?? latestJobOfferFallback;

  const rawJobPosting = application.job_postings as unknown as {
    profiles?:
      | {
          tenants?: { name?: string | null } | { name?: string | null }[] | null;
        }
      | {
          tenants?: { name?: string | null } | { name?: string | null }[] | null;
        }[]
      | null;
  } | null;
  const creatorProfile = Array.isArray(rawJobPosting?.profiles)
    ? rawJobPosting?.profiles[0]
    : rawJobPosting?.profiles;
  const creatorTenantName = Array.isArray(creatorProfile?.tenants)
    ? creatorProfile?.tenants[0]?.name
    : creatorProfile?.tenants?.name;

  let resolvedOfferEmbedSrc: string | null = null;
  let resolvedOfferLocation: string | null = null;
  let resolvedCompanyName: string | null = creatorTenantName?.trim() || null;

  if (targetJobOffer) {
    const meta = ((targetJobOffer.job_metadata ?? targetJobOffer.metadata) || {}) as Record<string, unknown>;
    if (!resolvedCompanyName && typeof meta.company_name === "string" && meta.company_name.trim()) {
      resolvedCompanyName = meta.company_name.trim();
    }
  }

  const [branchRes, latestJobOfferTemplateRes, latestSignedDocumentByApplicationRes] = await Promise.all([
    targetJobOffer?.work_location_id
      ? admin
          .from("office_branches")
          .select("name, address")
          .eq("id", targetJobOffer.work_location_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    latestJobOffer?.contract_template_id
      ? admin
          .from("contract_templates")
          .select("id, template_name, docuseal_template_id")
          .eq("id", latestJobOffer.contract_template_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    activeSignedDocumentById
      ? Promise.resolve({ data: null })
      : admin
          .from("signed_documents")
          .select(offerSelect)
          .eq("application_id", application.id)
          .in("status", ["sent", "pending"])
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
  ]);

  if (branchRes.data) {
    resolvedOfferLocation = [branchRes.data.name, branchRes.data.address].filter(Boolean).join(", ");
  }
  const latestJobOfferTemplate = latestJobOfferTemplateRes.data;
  const latestSignedDocumentByApplication = latestSignedDocumentByApplicationRes.data;

  const activeContractOffer = (latestJobOffer && latestJobOffer.latest_docuseal_url)
    ? {
      id: latestJobOffer.id,
      status: String(latestJobOffer.status ?? "draft").toLowerCase(),
      signing_method: "digital",
      signed_at: null,
      docuseal_submission_url: latestJobOffer.latest_docuseal_url,
      contract_templates: latestJobOffer.contract_template_id && contractTemplates?.length ? [contractTemplates[0]] : [],
    }
    : (latestJobOfferFallback && latestJobOfferFallback.latest_docuseal_url)
      ? {
        id: latestJobOfferFallback.id,
        status: String(latestJobOfferFallback.status ?? "draft").toLowerCase(),
        signing_method: "digital",
        signed_at: null,
        docuseal_submission_url: latestJobOfferFallback.latest_docuseal_url,
        contract_templates: latestJobOfferFallback.contract_template_id && contractTemplates?.length ? [contractTemplates[0]] : [],
      }
      : isActiveSignedDocumentStatus(activeSignedDocumentById?.status)
        ? activeSignedDocumentById
        : latestSignedDocumentByApplication;

  const resolvedActiveContractOffer = activeContractOffer
    ? activeContractOffer
    : latestJobOffer || latestJobOfferFallback
      ? {
        id: (latestJobOffer ?? latestJobOfferFallback)!.id,
        status: String((latestJobOffer ?? latestJobOfferFallback)!.status || "sent").toLowerCase(),
        signing_method: "digital",
        signed_at: null,
        docuseal_submission_url: (latestJobOffer ?? latestJobOfferFallback)!.latest_docuseal_url ?? null,
        contract_template_id: (latestJobOffer ?? latestJobOfferFallback)!.contract_template_id ?? "",
        contract_templates: latestJobOfferTemplate
          ? [latestJobOfferTemplate]
          : [],
      }
      : null;

  const normalizedActiveContractOffer = resolvedActiveContractOffer
    ? {
      ...resolvedActiveContractOffer,
      embed_src: resolvedOfferEmbedSrc ?? resolvedActiveContractOffer.docuseal_submission_url ?? null,
      salary: targetJobOffer?.salary != null ? Number(targetJobOffer.salary) : null,
      start_date: targetJobOffer?.start_date ?? null,
      work_setup: targetJobOffer?.work_setup ?? targetJobOffer?.work_mode ?? null,
      department: targetJobOffer?.department ?? null,
      location: resolvedOfferLocation,
      company_name: resolvedCompanyName || "Company",
      contract_templates: Array.isArray(resolvedActiveContractOffer.contract_templates)
        ? resolvedActiveContractOffer.contract_templates
        : resolvedActiveContractOffer.contract_templates
          ? [resolvedActiveContractOffer.contract_templates]
          : null,
    }
    : null;

  const offerRouteId =
    normalizedActiveContractOffer?.id ??
    latestJobOffer?.id ??
    jobOffer?.id ??
    null;

  const [{ data: negotiationRows }, { data: activeResumes }] = await Promise.all([
    admin
      .from("job_offer_negotiations")
      .select(
        "id, offer_id, application_id, initiator_id, round, target_field, current_value, requested_value, comments, status, counter_value, hr_comment, resolved_by, created_at, resolved_at"
      )
      .eq("application_id", application.id)
      .order("round", { ascending: true })
      .order("created_at", { ascending: true }),
    rawApplication.applicant_id === user.id
      ? admin
          .from("resumes")
          .select("id, title, is_primary, created_at")
          .eq("candidate_id", user.id)
          .is("deleted_at", null)
          .order("is_primary", { ascending: false })
          .order("created_at", { ascending: false })
      : Promise.resolve({ data: [] }),
  ]);

  return (
    <PageContainer>
      <ApplicationDetailView
        application={application}
        interviews={mergedInterviews as unknown as Parameters<typeof ApplicationDetailView>[0]["interviews"]}
        userRole={role}
        isCurrentUser={true}
        contractTemplates={contractTemplates ?? []}
        activeContractOffer={normalizedActiveContractOffer}
        offerId={jobOffer?.id ?? null}
        offerRouteId={offerRouteId}
        negotiations={(negotiationRows ?? []) as OfferNegotiationRow[]}
        interviewNegotiations={negotiationSchedules}
        companyName={resolvedCompanyName}
        availableResumes={(activeResumes ?? []) as Array<{ id: string; title: string | null; is_primary?: boolean; created_at?: string }>}
      />
    </PageContainer>
  );
}
