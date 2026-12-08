import { NextRequest, NextResponse } from "next/server";
import { acceptAndSignJobOfferAction } from "@/app/actions/offers";
import { createClient } from "@/lib/supabase/server";

export async function POST(req: NextRequest, ctx: unknown) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rawParams = (ctx as { params?: unknown })?.params;
    const params =
      rawParams && typeof (rawParams as Promise<unknown>).then === "function"
        ? await (rawParams as Promise<Record<string, string | undefined>>)
        : ((rawParams as Record<string, string | undefined> | undefined) ?? {});
    const jobOfferId = params?.jobOfferId?.trim();

    if (!jobOfferId) {
      return NextResponse.json({ error: "Missing jobOfferId" }, { status: 400 });
    }

    const body = (await req.json().catch(() => null)) as {
      signatureDataUrl?: string | null;
      ra8792Attested?: boolean;
    } | null;

    if (!body?.signatureDataUrl || typeof body.signatureDataUrl !== "string") {
      return NextResponse.json(
        { error: "Electronic signature is required to sign this offer" },
        { status: 400 }
      );
    }

    if (body.ra8792Attested !== true) {
      return NextResponse.json(
        { error: "RA 8792 electronic signature attestation is required" },
        { status: 400 }
      );
    }

    const signRes = await acceptAndSignJobOfferAction({
      offerIdOrApplicationId: jobOfferId,
      signatureDataUrl: body.signatureDataUrl,
      ra8792Attested: true,
    });

    if (!signRes.success) {
      return NextResponse.json(
        { error: signRes.error || "Failed to e-sign contract" },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      changed: true,
      signedContractPdfPath: signRes.signedContractPdfPath,
      signedContractSha256: signRes.signedContractSha256,
    });
  } catch (error) {
    console.error("[Job Offer Sign] Failed to update signing status:", error);
    return NextResponse.json(
      { error: "Failed to update signing status" },
      { status: 500 }
    );
  }
}
