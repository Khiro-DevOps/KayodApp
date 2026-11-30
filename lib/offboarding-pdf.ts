import { createHash } from "node:crypto";
import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import {
  SEPARATION_TYPE_LABELS,
  formatManilaDateDisplay,
  formatPhp,
  type FinalPayBreakdown,
  type SeparationType,
} from "./offboarding-calculations";

export interface GeneratedOffboardingPdf {
  pdfBytes: Uint8Array;
  sha256: string;
}

export interface CertificateOfEmploymentPdfInput {
  companyName: string;
  companyAddress?: string | null;
  referenceNumber: string;
  issuedAt?: string | Date;
  employeeName: string;
  employeeNumber?: string | null;
  position: string;
  department?: string | null;
  startDate: string;
  separationDate: string;
  separationType: SeparationType;
  includeCompensation?: boolean;
  monthlyBasicSalary?: number | null;
  hrSignatoryName: string;
  hrSignatoryTitle?: string | null;
}

export interface FinalPayStatementPdfInput {
  companyName: string;
  companyAddress?: string | null;
  referenceNumber: string;
  issuedAt?: string | Date;
  employeeName: string;
  employeeNumber?: string | null;
  position: string;
  department?: string | null;
  startDate: string;
  lastWorkingDay: string;
  finalPayDueDate: string;
  separationType: SeparationType;
  clearanceSummary: string;
  breakdown: FinalPayBreakdown;
  hrSignatoryName: string;
  hrSignatoryTitle?: string | null;
}

export interface ResignationLetterPdfInput {
  companyName: string;
  companyAddress?: string | null;
  referenceNumber: string;
  submittedAt?: string | Date;
  employeeName: string;
  employeeNumber?: string | null;
  position: string;
  department?: string | null;
  lastWorkingDay: string;
  earlyReleaseRequested: boolean;
  reason: string;
  signaturePngBase64?: string | null;
  typedSignatureName?: string | null;
  signedAt?: string | Date;
}

const [PAGE_WIDTH, PAGE_HEIGHT] = PageSizes.A4;
const MARGIN_X = 50;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;

const NAVY = rgb(0.11, 0.102, 0.306); // #1C1A4E
const SLATE_DARK = rgb(0.12, 0.14, 0.18);
const SLATE_MUTED = rgb(0.38, 0.42, 0.48);
const BORDER_COLOR = rgb(0.84, 0.86, 0.9);
const TINT_BG = rgb(0.965, 0.968, 0.985);
const EMERALD_BG = rgb(0.935, 0.985, 0.96);
const EMERALD_BORDER = rgb(0.55, 0.84, 0.72);
const EMERALD_TEXT = rgb(0.06, 0.42, 0.28);

export function computeOffboardingPdfSha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function sanitizeWinAnsi(input: string | null | undefined): string {
  if (!input) return "";
  return input
    .replace(/\u2014|\u2013/g, "-")
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/\u2022/g, "-")
    .replace(/\u20B1/g, "PHP ")
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, " ");
}

function wrapText(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const clean = sanitizeWinAnsi(text).replace(/\r\n/g, "\n");
  const paragraphs = clean.split("\n");
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push("");
      continue;
    }

    const words = trimmed.split(/\s+/);
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
  }

  return lines.length > 0 ? lines : [""];
}

function drawHeaderBanner(
  page: PDFPage,
  bold: PDFFont,
  regular: PDFFont,
  companyName: string,
  companyAddress: string | null | undefined,
  documentTitle: string,
  referenceNumber: string
): number {
  const headerHeight = 84;
  page.drawRectangle({
    x: 0,
    y: PAGE_HEIGHT - headerHeight,
    width: PAGE_WIDTH,
    height: headerHeight,
    color: NAVY,
  });

  page.drawText(sanitizeWinAnsi(companyName.toUpperCase()), {
    x: MARGIN_X,
    y: PAGE_HEIGHT - 34,
    size: 13,
    font: bold,
    color: rgb(1, 1, 1),
  });

  if (companyAddress) {
    page.drawText(sanitizeWinAnsi(companyAddress).slice(0, 88), {
      x: MARGIN_X,
      y: PAGE_HEIGHT - 50,
      size: 8.5,
      font: regular,
      color: rgb(0.82, 0.84, 0.94),
    });
  }

  page.drawText(sanitizeWinAnsi(documentTitle), {
    x: MARGIN_X,
    y: PAGE_HEIGHT - 70,
    size: 10.5,
    font: bold,
    color: rgb(0.92, 0.94, 1),
  });

  const refText = sanitizeWinAnsi(`Ref: ${referenceNumber}`);
  const refWidth = regular.widthOfTextAtSize(refText, 8.5);
  page.drawText(refText, {
    x: PAGE_WIDTH - MARGIN_X - refWidth,
    y: PAGE_HEIGHT - 34,
    size: 8.5,
    font: regular,
    color: rgb(0.84, 0.86, 0.96),
  });

  return PAGE_HEIGHT - headerHeight - 36;
}

function drawFooter(page: PDFPage, regular: PDFFont, referenceNumber: string) {
  page.drawLine({
    start: { x: MARGIN_X, y: 42 },
    end: { x: PAGE_WIDTH - MARGIN_X, y: 42 },
    thickness: 0.75,
    color: BORDER_COLOR,
  });

  page.drawText(
    sanitizeWinAnsi(
      `Generated via Kayod HRIS (DOLE Labor Advisory No. 06-20) | Ref: ${referenceNumber}`
    ),
    {
      x: MARGIN_X,
      y: 26,
      size: 8,
      font: regular,
      color: SLATE_MUTED,
    }
  );
}

/**
 * Generates a formal Philippine Certificate of Employment (COE) PDF on an A4 page.
 */
export async function generateCertificateOfEmploymentPdf(
  input: CertificateOfEmploymentPdfInput
): Promise<GeneratedOffboardingPdf> {
  const doc = await PDFDocument.create();
  const page = doc.addPage(PageSizes.A4);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const issuedDateStr = formatManilaDateDisplay(
    input.issuedAt instanceof Date
      ? input.issuedAt.toISOString()
      : input.issuedAt ?? new Date().toISOString()
  );

  let y = drawHeaderBanner(
    page,
    bold,
    regular,
    input.companyName,
    input.companyAddress,
    "CERTIFICATE OF EMPLOYMENT",
    input.referenceNumber
  );

  page.drawText("TO WHOM IT MAY CONCERN:", {
    x: MARGIN_X,
    y,
    size: 11.5,
    font: bold,
    color: NAVY,
  });
  y -= 28;

  const empNumberSuffix = input.employeeNumber ? ` (Employee ID: ${input.employeeNumber})` : "";
  const deptClause = input.department ? ` in the ${input.department} department` : "";
  const para1 = `This is to certify that ${input.employeeName}${empNumberSuffix} was employed with ${input.companyName} as ${input.position}${deptClause} from ${formatManilaDateDisplay(input.startDate)} until ${formatManilaDateDisplay(input.separationDate)}.`;

  for (const line of wrapText(para1, regular, 10.5, CONTENT_WIDTH)) {
    page.drawText(line, { x: MARGIN_X, y, size: 10.5, font: regular, color: SLATE_DARK });
    y -= 17;
  }

  y -= 12;

  // Details summary box
  const boxHeight = input.includeCompensation && input.monthlyBasicSalary ? 122 : 98;
  page.drawRectangle({
    x: MARGIN_X,
    y: y - boxHeight,
    width: CONTENT_WIDTH,
    height: boxHeight,
    color: TINT_BG,
    borderColor: BORDER_COLOR,
    borderWidth: 1,
  });

  let boxY = y - 22;
  const rows: Array<[string, string]> = [
    ["Employee Name", input.employeeName],
    ["Position Held", input.position],
    ["Inclusive Dates", `${formatManilaDateDisplay(input.startDate)} to ${formatManilaDateDisplay(input.separationDate)}`],
    ["Separation Classification", SEPARATION_TYPE_LABELS[input.separationType]],
  ];
  if (input.includeCompensation && input.monthlyBasicSalary != null) {
    rows.push(["Latest Monthly Basic Pay", formatPhp(input.monthlyBasicSalary)]);
  }

  for (const [label, value] of rows) {
    page.drawText(sanitizeWinAnsi(`${label}:`), {
      x: MARGIN_X + 16,
      y: boxY,
      size: 9.5,
      font: bold,
      color: SLATE_MUTED,
    });
    page.drawText(sanitizeWinAnsi(value), {
      x: MARGIN_X + 185,
      y: boxY,
      size: 9.5,
      font: regular,
      color: SLATE_DARK,
    });
    boxY -= 20;
  }

  y = y - boxHeight - 28;

  const para2 =
    "This Certificate of Employment is issued upon the request of the aforementioned employee pursuant to DOLE Labor Advisory No. 06-20 (Guidelines on the Payment of Final Pay and Issuance of Certificate of Employment) for whatever lawful purpose it may serve.";

  for (const line of wrapText(para2, regular, 10.5, CONTENT_WIDTH)) {
    page.drawText(line, { x: MARGIN_X, y, size: 10.5, font: regular, color: SLATE_DARK });
    y -= 17;
  }

  y -= 14;
  page.drawText(sanitizeWinAnsi(`Issued this ${issuedDateStr}.`), {
    x: MARGIN_X,
    y,
    size: 10.5,
    font: regular,
    color: SLATE_DARK,
  });

  // Signatory Block
  y -= 64;
  page.drawLine({
    start: { x: MARGIN_X, y },
    end: { x: MARGIN_X + 220, y },
    thickness: 1,
    color: NAVY,
  });
  y -= 16;
  page.drawText(sanitizeWinAnsi(input.hrSignatoryName), {
    x: MARGIN_X,
    y,
    size: 10.5,
    font: bold,
    color: NAVY,
  });
  y -= 14;
  page.drawText(sanitizeWinAnsi(input.hrSignatoryTitle || "Human Resources"), {
    x: MARGIN_X,
    y,
    size: 9.5,
    font: regular,
    color: SLATE_MUTED,
  });
  y -= 13;
  page.drawText(sanitizeWinAnsi(input.companyName), {
    x: MARGIN_X,
    y,
    size: 9,
    font: regular,
    color: SLATE_MUTED,
  });

  drawFooter(page, regular, input.referenceNumber);

  const pdfBytes = await doc.save();
  return {
    pdfBytes,
    sha256: computeOffboardingPdfSha256(pdfBytes),
  };
}

/**
 * Generates an itemized Philippine Final Pay Computation & Release Summary PDF on an A4 page.
 */
export async function generateFinalPayStatementPdf(
  input: FinalPayStatementPdfInput
): Promise<GeneratedOffboardingPdf> {
  const doc = await PDFDocument.create();
  const page = doc.addPage(PageSizes.A4);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  let y = drawHeaderBanner(
    page,
    bold,
    regular,
    input.companyName,
    input.companyAddress,
    "FINAL PAY COMPUTATION & RELEASE SUMMARY",
    input.referenceNumber
  );

  // Employee & Statutory Timeline Summary Box
  const infoHeight = 112;
  page.drawRectangle({
    x: MARGIN_X,
    y: y - infoHeight,
    width: CONTENT_WIDTH,
    height: infoHeight,
    color: TINT_BG,
    borderColor: BORDER_COLOR,
    borderWidth: 1,
  });

  let infoY = y - 20;
  const metaRows: Array<[string, string]> = [
    ["Employee", `${input.employeeName}${input.employeeNumber ? ` (${input.employeeNumber})` : ""}`],
    ["Position / Dept", `${input.position}${input.department ? ` - ${input.department}` : ""}`],
    ["Separation Type", SEPARATION_TYPE_LABELS[input.separationType]],
    ["Last Working Day", formatManilaDateDisplay(input.lastWorkingDay)],
    ["DOLE 30-Day Due Date", `${formatManilaDateDisplay(input.finalPayDueDate)} (Labor Advisory No. 06-20)`],
  ];

  for (const [label, value] of metaRows) {
    page.drawText(sanitizeWinAnsi(`${label}:`), {
      x: MARGIN_X + 14,
      y: infoY,
      size: 9,
      font: bold,
      color: SLATE_MUTED,
    });
    page.drawText(sanitizeWinAnsi(value), {
      x: MARGIN_X + 150,
      y: infoY,
      size: 9,
      font: regular,
      color: SLATE_DARK,
    });
    infoY -= 18;
  }

  y = y - infoHeight - 24;

  // Clearance status line
  page.drawText("EXIT CLEARANCE VERIFICATION", {
    x: MARGIN_X,
    y,
    size: 9.5,
    font: bold,
    color: NAVY,
  });
  y -= 15;
  page.drawText(sanitizeWinAnsi(input.clearanceSummary), {
    x: MARGIN_X,
    y,
    size: 9.5,
    font: regular,
    color: SLATE_DARK,
  });

  y -= 28;

  // Earnings Breakdown
  page.drawText("ITEMIZED EARNINGS", {
    x: MARGIN_X,
    y,
    size: 10,
    font: bold,
    color: NAVY,
  });
  y -= 8;
  page.drawLine({
    start: { x: MARGIN_X, y },
    end: { x: PAGE_WIDTH - MARGIN_X, y },
    thickness: 1,
    color: NAVY,
  });
  y -= 18;

  const { breakdown } = input;
  const earningsRows: Array<[string, string, string]> = [
    [
      "Unpaid Basic Salary",
      `${breakdown.unpaid_days_worked} day(s) @ ${formatPhp(breakdown.daily_rate)}/day`,
      formatPhp(breakdown.unpaid_salary),
    ],
    [
      "Pro-Rated 13th-Month Pay (P.D. 851)",
      `YTD Basic Earned ${formatPhp(breakdown.ytd_basic_earned)} / 12`,
      formatPhp(breakdown.prorated_13th_month),
    ],
    [
      "Service Incentive Leave (SIL) Conversion",
      `${breakdown.sil_conversion_days} unused day(s) (max 5 days)`,
      formatPhp(breakdown.sil_conversion_amount),
    ],
  ];

  for (const [title, detail, amount] of earningsRows) {
    page.drawText(sanitizeWinAnsi(title), {
      x: MARGIN_X,
      y,
      size: 9.5,
      font: bold,
      color: SLATE_DARK,
    });
    const amtWidth = bold.widthOfTextAtSize(amount, 9.5);
    page.drawText(amount, {
      x: PAGE_WIDTH - MARGIN_X - amtWidth,
      y,
      size: 9.5,
      font: bold,
      color: SLATE_DARK,
    });
    y -= 13;
    page.drawText(sanitizeWinAnsi(detail), {
      x: MARGIN_X,
      y,
      size: 8.5,
      font: regular,
      color: SLATE_MUTED,
    });
    y -= 18;
  }

  const grossTotal =
    breakdown.unpaid_salary +
    breakdown.prorated_13th_month +
    breakdown.sil_conversion_amount;

  page.drawLine({
    start: { x: MARGIN_X, y: y + 6 },
    end: { x: PAGE_WIDTH - MARGIN_X, y: y + 6 },
    thickness: 0.75,
    color: BORDER_COLOR,
  });
  y -= 10;
  page.drawText("Total Gross Final Pay", {
    x: MARGIN_X,
    y,
    size: 9.5,
    font: bold,
    color: SLATE_DARK,
  });
  const grossStr = formatPhp(grossTotal);
  page.drawText(grossStr, {
    x: PAGE_WIDTH - MARGIN_X - bold.widthOfTextAtSize(grossStr, 9.5),
    y,
    size: 9.5,
    font: bold,
    color: SLATE_DARK,
  });

  y -= 28;

  // Deductions
  page.drawText("DEDUCTIONS & ACCOUNTABILITIES", {
    x: MARGIN_X,
    y,
    size: 10,
    font: bold,
    color: NAVY,
  });
  y -= 8;
  page.drawLine({
    start: { x: MARGIN_X, y },
    end: { x: PAGE_WIDTH - MARGIN_X, y },
    thickness: 1,
    color: NAVY,
  });
  y -= 18;

  const dedStr = `- ${formatPhp(breakdown.deductions_amount)}`;
  page.drawText("Total Deductions / Clearances", {
    x: MARGIN_X,
    y,
    size: 9.5,
    font: bold,
    color: SLATE_DARK,
  });
  page.drawText(dedStr, {
    x: PAGE_WIDTH - MARGIN_X - bold.widthOfTextAtSize(dedStr, 9.5),
    y,
    size: 9.5,
    font: bold,
    color: SLATE_DARK,
  });
  y -= 14;

  const notes = breakdown.deduction_notes || "None";
  for (const line of wrapText(`Notes: ${notes}`, regular, 8.5, CONTENT_WIDTH)) {
    page.drawText(line, { x: MARGIN_X, y, size: 8.5, font: regular, color: SLATE_MUTED });
    y -= 12;
  }

  y -= 16;

  // Net Final Pay Highlight Box
  const netBoxH = 48;
  page.drawRectangle({
    x: MARGIN_X,
    y: y - netBoxH,
    width: CONTENT_WIDTH,
    height: netBoxH,
    color: EMERALD_BG,
    borderColor: EMERALD_BORDER,
    borderWidth: 1.2,
  });

  page.drawText("NET FINAL PAY DUE (PHP)", {
    x: MARGIN_X + 16,
    y: y - 29,
    size: 11,
    font: bold,
    color: EMERALD_TEXT,
  });
  const netStr = formatPhp(breakdown.net_final_pay);
  page.drawText(netStr, {
    x: PAGE_WIDTH - MARGIN_X - 16 - bold.widthOfTextAtSize(netStr, 14),
    y: y - 30,
    size: 14,
    font: bold,
    color: EMERALD_TEXT,
  });

  y = y - netBoxH - 42;

  // Signatory
  page.drawLine({
    start: { x: MARGIN_X, y },
    end: { x: MARGIN_X + 210, y },
    thickness: 1,
    color: NAVY,
  });
  y -= 14;
  page.drawText(sanitizeWinAnsi(input.hrSignatoryName), {
    x: MARGIN_X,
    y,
    size: 9.5,
    font: bold,
    color: NAVY,
  });
  y -= 13;
  page.drawText(sanitizeWinAnsi(input.hrSignatoryTitle || "HR & Payroll Administration"), {
    x: MARGIN_X,
    y,
    size: 8.5,
    font: regular,
    color: SLATE_MUTED,
  });

  drawFooter(page, regular, input.referenceNumber);

  const pdfBytes = await doc.save();
  return {
    pdfBytes,
    sha256: computeOffboardingPdfSha256(pdfBytes),
  };
}

function decodePngDataUrl(dataUrlOrBase64: string): Uint8Array {
  const cleaned = dataUrlOrBase64.replace(/^data:image\/png;base64,/i, "").trim();
  return Uint8Array.from(Buffer.from(cleaned, "base64"));
}

function formatManilaDateTimeDisplay(value: string | Date | undefined): string {
  const date = value instanceof Date ? value : new Date(value ?? Date.now());
  if (Number.isNaN(date.getTime())) return "N/A";
  return date.toLocaleString("en-PH", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

/**
 * Generates a formal signed Philippine Resignation Letter (Art. 300 [285]) PDF on an A4 page.
 */
export async function generateResignationLetterPdf(
  input: ResignationLetterPdfInput
): Promise<GeneratedOffboardingPdf> {
  const doc = await PDFDocument.create();
  const page = doc.addPage(PageSizes.A4);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const submittedDate = formatManilaDateDisplay(
    input.submittedAt instanceof Date
      ? input.submittedAt.toISOString()
      : input.submittedAt ?? new Date().toISOString()
  );
  const signedTimestamp = formatManilaDateTimeDisplay(input.signedAt ?? input.submittedAt);

  let y = drawHeaderBanner(
    page,
    bold,
    regular,
    input.companyName,
    input.companyAddress,
    "FORMAL NOTICE OF VOLUNTARY RESIGNATION",
    input.referenceNumber
  );

  page.drawText(sanitizeWinAnsi(`Date: ${submittedDate}`), {
    x: MARGIN_X,
    y,
    size: 10,
    font: regular,
    color: SLATE_DARK,
  });
  y -= 22;

  page.drawText("To: Human Resources & Management", {
    x: MARGIN_X,
    y,
    size: 10,
    font: bold,
    color: NAVY,
  });
  y -= 14;
  page.drawText(sanitizeWinAnsi(input.companyName), {
    x: MARGIN_X,
    y,
    size: 10,
    font: regular,
    color: SLATE_DARK,
  });
  y -= 24;

  // Subject box
  page.drawRectangle({
    x: MARGIN_X,
    y: y - 30,
    width: CONTENT_WIDTH,
    height: 30,
    color: TINT_BG,
    borderColor: BORDER_COLOR,
    borderWidth: 1,
  });
  page.drawText(
    "SUBJECT: FORMAL NOTICE OF VOLUNTARY RESIGNATION (ART. 300 [285], LABOR CODE)",
    {
      x: MARGIN_X + 12,
      y: y - 19,
      size: 9.2,
      font: bold,
      color: NAVY,
    }
  );
  y -= 48;

  const empIdClause = input.employeeNumber ? ` (${input.employeeNumber})` : "";
  const deptClause = input.department ? ` in the ${input.department} department` : "";
  const noticeClause = input.earlyReleaseRequested
    ? `I am respectfully requesting an early release with a proposed Last Working Day of ${formatManilaDateDisplay(input.lastWorkingDay)}, subject to management approval.`
    : `In observance of the 30-calendar-day statutory notice under Art. 300 [285] of the Labor Code of the Philippines, my Last Working Day will be ${formatManilaDateDisplay(input.lastWorkingDay)}.`;

  const body1 = `Please accept this letter as my formal notice of voluntary resignation from my position as ${input.position}${deptClause} at ${input.companyName}${empIdClause}. ${noticeClause}`;

  for (const line of wrapText(body1, regular, 10, CONTENT_WIDTH)) {
    page.drawText(line, { x: MARGIN_X, y, size: 10, font: regular, color: SLATE_DARK });
    y -= 16;
  }

  y -= 10;
  page.drawText("Employee Statement / Reason:", {
    x: MARGIN_X,
    y,
    size: 9.5,
    font: bold,
    color: NAVY,
  });
  y -= 16;

  for (const line of wrapText(input.reason, regular, 10, CONTENT_WIDTH)) {
    if (y < 210) break;
    page.drawText(line, { x: MARGIN_X, y, size: 10, font: regular, color: SLATE_DARK });
    y -= 15;
  }

  y -= 10;
  const body2 =
    "I commit to completing my pending deliverables, turning over all company property and credentials, and fulfilling the departmental exit clearance requirements prior to my separation date.";
  for (const line of wrapText(body2, regular, 10, CONTENT_WIDTH)) {
    if (y < 165) break;
    page.drawText(line, { x: MARGIN_X, y, size: 10, font: regular, color: SLATE_DARK });
    y -= 15;
  }

  // Signatory block
  const sigBaseY = Math.min(y - 18, 170);
  page.drawText("Respectfully submitted & digitally signed (RA 8792):", {
    x: MARGIN_X,
    y: sigBaseY,
    size: 9,
    font: regular,
    color: SLATE_MUTED,
  });

  let sigImageBottomY = sigBaseY - 52;
  if (input.signaturePngBase64) {
    try {
      const pngBytes = decodePngDataUrl(input.signaturePngBase64);
      const pngImage = await doc.embedPng(pngBytes);
      const scale = Math.min(180 / pngImage.width, 44 / pngImage.height, 1);
      page.drawImage(pngImage, {
        x: MARGIN_X,
        y: sigBaseY - 48,
        width: pngImage.width * scale,
        height: pngImage.height * scale,
      });
    } catch {
      if (input.typedSignatureName) {
        page.drawText(sanitizeWinAnsi(input.typedSignatureName), {
          x: MARGIN_X,
          y: sigBaseY - 34,
          size: 13,
          font: bold,
          color: NAVY,
        });
      }
    }
  } else if (input.typedSignatureName) {
    page.drawText(sanitizeWinAnsi(input.typedSignatureName), {
      x: MARGIN_X,
      y: sigBaseY - 34,
      size: 13,
      font: bold,
      color: NAVY,
    });
  }

  page.drawLine({
    start: { x: MARGIN_X, y: sigImageBottomY },
    end: { x: MARGIN_X + 230, y: sigImageBottomY },
    thickness: 1,
    color: NAVY,
  });
  page.drawText(sanitizeWinAnsi(input.employeeName), {
    x: MARGIN_X,
    y: sigImageBottomY - 14,
    size: 10,
    font: bold,
    color: NAVY,
  });
  page.drawText(sanitizeWinAnsi(input.position), {
    x: MARGIN_X,
    y: sigImageBottomY - 27,
    size: 9,
    font: regular,
    color: SLATE_MUTED,
  });
  page.drawText(sanitizeWinAnsi(`Signed: ${signedTimestamp} (Asia/Manila)`), {
    x: MARGIN_X,
    y: sigImageBottomY - 40,
    size: 8,
    font: regular,
    color: SLATE_MUTED,
  });

  drawFooter(page, regular, input.referenceNumber);

  const pdfBytes = await doc.save();
  return {
    pdfBytes,
    sha256: computeOffboardingPdfSha256(pdfBytes),
  };
}
