"use server";

import { createAndSendJobOfferAction } from "@/app/actions/offers";

type SendOfferWithDocuSealResult =
  | {
      success: true;
      url: string;
      handoverNotified?: boolean;
      contractPdfPath?: string | null;
      contractSha256?: string | null;
    }
  | {
      success: false;
      error: string;
    };

/**
 * Phase 4C: Replaces external DocuSeal API call with native 7-Section Philippine
 * Employment Contract PDF generation & in-app e-signature flow (`createAndSendJobOfferAction`).
 */
export async function sendOfferWithDocuSeal(
  jobId: string,
  applicationId: string,
  offerId: string
): Promise<SendOfferWithDocuSealResult> {
  const result = await createAndSendJobOfferAction({
    jobId,
    applicationId,
    offerId,
  });

  if (!result.success) {
    return {
      success: false,
      error: result.error || "Failed to generate and send Philippine employment contract.",
    };
  }

  return {
    success: true,
    url: `/applicant/offer/${applicationId}/sign`,
    handoverNotified: true,
    contractPdfPath: result.contractPdfPath ?? null,
    contractSha256: result.contractSha256 ?? null,
  };
}

