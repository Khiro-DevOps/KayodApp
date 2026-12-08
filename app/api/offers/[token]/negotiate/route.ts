import { NextRequest, NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { notifyTenantOfferDecisionMakers, sendNotification } from "@/lib/notifications";
import type { NegotiationPayload } from "@/lib/types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_NOTE_LENGTH = 2_000;
const MAX_SALARY = 100_000_000;

function normalizeIntent(intent: string | undefined) {
  return intent === "counter" || intent === "question" ? intent : null;
}

export async function POST(req: NextRequest, ctx: unknown) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json().catch(() => null)) as Partial<NegotiationPayload> | null;
    if (!body) {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    const intent = normalizeIntent(body.intent);
    if (!intent) {
      return NextResponse.json({ error: "Invalid negotiation intent" }, { status: 400 });
    }

    const sanitizedNote = typeof body.note === "string" ? body.note.trim() : null;
    if (sanitizedNote && sanitizedNote.length > MAX_NOTE_LENGTH) {
      return NextResponse.json(
        { error: `Note must be at most ${MAX_NOTE_LENGTH} characters` },
        { status: 400 }
      );
    }

    let validatedCounterSalary: number | null = null;
    if (intent === "counter" && body.counterSalary !== undefined && body.counterSalary !== null) {
      const parsed = Number(body.counterSalary);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_SALARY) {
        return NextResponse.json({ error: "Invalid counter salary amount" }, { status: 400 });
      }
      validatedCounterSalary = parsed;
    }

    // Next's route context may provide `params` directly or as a Promise.
    const rawParams = (ctx as { params?: unknown })?.params;
    const params =
      rawParams && typeof (rawParams as Promise<unknown>).then === "function"
        ? await (rawParams as Promise<Record<string, string | undefined>>)
        : ((rawParams as Record<string, string | undefined> | undefined) ?? {});
    const token = typeof params?.token === "string" ? params.token.trim() : "";

    if (!UUID_RE.test(token)) {
      return NextResponse.json({ error: "Invalid offer token" }, { status: 400 });
    }

    const admin = getAdminClient();

    const { data: offer, error: offerError } = await admin
      .from("job_offers")
      .select("id, application_id, hr_id, status")
      .eq("id", token)
      .maybeSingle();

    if (offerError) {
      console.error("[Offer Negotiation] Offer lookup failed:", offerError.message);
      return NextResponse.json({ error: "Failed to load offer" }, { status: 500 });
    }

    if (!offer) {
      return NextResponse.json({ error: "Offer not found" }, { status: 404 });
    }

    const normalizedStatus = offer.status?.toLowerCase?.() ?? offer.status;

    if (normalizedStatus === "signed") {
      return NextResponse.json({ error: "Offer already signed" }, { status: 409 });
    }

    if (normalizedStatus === "expired") {
      return NextResponse.json({ error: "Offer has expired" }, { status: 410 });
    }

    const { data: application, error: applicationError } = await admin
      .from("applications")
      .select(
        `id, candidate_id, job_postings ( title, tenant_id, created_by )`
      )
      .eq("id", offer.application_id)
      .maybeSingle();

    if (applicationError || !application) {
      return NextResponse.json({ error: "Application not found" }, { status: 404 });
    }

    // Strictly enforce that only the offer's candidate may submit a negotiation
    if (application.candidate_id !== user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    let hrRecipientId: string | null = offer.hr_id ?? null;

    if (!hrRecipientId) {
      const { data: jobPosting } = await admin
        .from("applications")
        .select("job_postings ( created_by )")
        .eq("id", offer.application_id)
        .maybeSingle();

      const jpRel = (jobPosting as { job_postings?: { created_by?: string | null } | null } | null)?.job_postings;
      hrRecipientId = jpRel?.created_by ?? null;
    }

    const [candidateResult, existingNegotiationResult] = await Promise.all([
      admin
        .from("profiles")
        .select("first_name, last_name")
        .eq("id", user.id)
        .maybeSingle(),
      admin
        .from("job_offer_negotiations")
        .insert({
          offer_id: offer.id,
          application_id: offer.application_id,
          initiator_id: user.id,
          initiator_role: "applicant",
          target_field: intent === "counter" ? "salary" : "question",
          requested_value:
            intent === "counter"
              ? { counterSalary: validatedCounterSalary }
              : { question: sanitizedNote },
          comments: sanitizedNote,
          status: "pending",
        })
        .select("id")
        .single(),
    ]);

    if (existingNegotiationResult.error) {
      console.error("[Offer Negotiation] Insert failed:", existingNegotiationResult.error.message);
      return NextResponse.json({ error: "Failed to submit negotiation" }, { status: 500 });
    }

    const { error: updateError } = await admin
      .from("job_offers")
      .update({
        status: "NEGOTIATING",
        updated_at: new Date().toISOString(),
      })
      .eq("id", offer.id);

    if (updateError) {
      console.error("[Offer Negotiation] Status update failed:", updateError.message);
      return NextResponse.json({ error: "Failed to update offer status" }, { status: 500 });
    }

    const candidateName = [candidateResult.data?.first_name, candidateResult.data?.last_name].filter(Boolean).join(" ") || "The candidate";
    const jobPostingRecord = (application as {
      job_postings?: { title?: string | null; tenant_id?: string | null; created_by?: string | null } | null;
    }).job_postings;
    const jobTitle = jobPostingRecord?.title ?? "the offer";

    let resolvedTenantId = jobPostingRecord?.tenant_id ?? null;
    const fallbackProfileId = jobPostingRecord?.created_by ?? hrRecipientId;
    if (!resolvedTenantId && fallbackProfileId) {
      const { data: creatorProfile } = await admin
        .from("profiles")
        .select("tenant_id")
        .eq("id", fallbackProfileId)
        .maybeSingle();
      resolvedTenantId = creatorProfile?.tenant_id ?? null;
    }

    const notifiedDecisionMakers = await notifyTenantOfferDecisionMakers({
      tenantId: resolvedTenantId,
      type: "offer_letter",
      title: `Action Required: Offer Negotiation / Salary Review for ${candidateName}`,
      body:
        intent === "counter"
          ? `${candidateName} requested different terms for ${jobTitle}.`
          : `${candidateName} asked a question about ${jobTitle}.`,
      actionUrl: `/hr/offers/${offer.id}`,
      senderId: application.candidate_id,
      actionName: "offerNegotiateRoute",
    });

    if (hrRecipientId && !notifiedDecisionMakers.includes(hrRecipientId)) {
      await sendNotification({
        supabase: admin,
        recipientId: hrRecipientId,
        type: "offer_letter",
        title: `Action Required: Offer Negotiation / Salary Review for ${candidateName}`,
        body:
          intent === "counter"
            ? `${candidateName} requested different terms for ${jobTitle}.`
            : `${candidateName} asked a question about ${jobTitle}.`,
        actionUrl: `/hr/offers/${offer.id}`,
        senderId: application.candidate_id,
      });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[Offer Negotiation] Failed to process request:", error);
    return NextResponse.json({ error: "Failed to submit negotiation" }, { status: 500 });
  }
}
