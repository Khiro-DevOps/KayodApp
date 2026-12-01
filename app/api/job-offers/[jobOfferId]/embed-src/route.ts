import { NextRequest, NextResponse } from "next/server";
import { getJobOfferContractUrlAction } from "@/app/actions/offers";

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ jobOfferId?: string }> }
) {
  const params = await ctx.params;
  const jobOfferId = params?.jobOfferId;
  if (!jobOfferId) {
    return NextResponse.json({ error: "Job offer ID is required" }, { status: 400 });
  }

  const res = await getJobOfferContractUrlAction({
    offerIdOrApplicationId: jobOfferId,
    preferSigned: true,
  });

  if (!res.success) {
    return NextResponse.json({ error: res.error || "Unable to resolve contract PDF URL" }, { status: 400 });
  }

  return NextResponse.json({
    embedSrc: res.url,
    contractPdfUrl: res.url,
    sha256: res.sha256,
    isSigned: res.isSigned,
  });
}

