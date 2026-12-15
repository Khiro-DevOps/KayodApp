import { NextRequest, NextResponse } from "next/server";

import { getAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const offerId = request.nextUrl.searchParams.get("offerId");
  if (!offerId) {
    return NextResponse.json({ url: null });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ url: null }, { status: 401 });
  }

  const admin = getAdminClient();
  const { data: offer } = await admin
    .from("job_offers")
    .select(`
      id,
      application_id,
      signed_contract_pdf_path,
      contract_pdf_path,
      job_metadata,
      job_applications!inner(
        id,
        contract_offer_id,
        job_postings!inner(created_by)
      )
    `)
    .eq("id", offerId)
    .maybeSingle();

  const application =
    (offer?.job_applications as {
      id?: string;
      contract_offer_id?: string | null;
      job_postings?: { created_by?: string | null } | null;
    } | null) ?? null;
  const createdBy = application?.job_postings?.created_by;
  if (createdBy !== user.id) {
    return NextResponse.json({ url: null }, { status: 403 });
  }

  const nativeContractPath =
    (typeof offer?.signed_contract_pdf_path === "string" && offer.signed_contract_pdf_path.trim()) ||
    (typeof offer?.contract_pdf_path === "string" && offer.contract_pdf_path.trim()) ||
    null;

  if (nativeContractPath) {
    const { data: signedUrlData } = await admin.storage
      .from("job-offer-contracts")
      .createSignedUrl(nativeContractPath, 300);
    if (signedUrlData?.signedUrl) {
      return NextResponse.json({ url: signedUrlData.signedUrl });
    }
  }

  const signedDocument = application?.contract_offer_id
    ? await admin
        .from("signed_documents")
        .select("id, application_id, pdf_file_path, metadata")
        .eq("id", application.contract_offer_id)
        .maybeSingle()
    : offer?.application_id
      ? await admin
          .from("signed_documents")
          .select("id, application_id, pdf_file_path, metadata")
          .eq("application_id", offer.application_id)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle()
      : { data: null as null };

  const metadata = (signedDocument?.data?.metadata ?? offer?.job_metadata) as Record<string, unknown> | null;
  const storedPdfUrl =
    (typeof signedDocument?.data?.pdf_file_path === "string" && signedDocument.data.pdf_file_path.trim()) ||
    (typeof metadata?.signed_pdf_url === "string" && metadata.signed_pdf_url.trim()) ||
    (typeof metadata?.combined_document_url === "string" && metadata.combined_document_url.trim()) ||
    null;

  if (storedPdfUrl) {
    return NextResponse.json({ url: storedPdfUrl });
  }

  return NextResponse.json({ url: null });
}
