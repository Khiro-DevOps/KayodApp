import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";
import { KAYOD_LOGO_DARK_PNG_BASE64, base64ToUint8Array } from "@/lib/kayod-logo-base64";
import type { ResumeOutput } from "@/lib/gemini";

export interface KayodSignatureResumeData {
  fullName: string;
  credentialTitle?: string | null;
  location: string;
  email: string;
  phone: string;
  summary?: string;
  experience: Array<{
    title: string;
    company: string;
    dateRange: string;
    bullets: string[];
  }>;
  skills: string[];
  certifications: string[];
  eligibility?: string[];
  education: Array<{
    degree: string;
    institution: string;
    graduationYear: string;
    honors?: string;
  }>;
  academicAchievements?: string[];
  trainings?: string[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Splits certifications into board/CSC/professional eligibility vs. trainings/certificates
 * so the Classic "Kayod Signature" layout renders clean executive sections.
 */
function partitionCertifications(items: string[]): {
  eligibility: string[];
  training: string[];
} {
  const eligibility: string[] = [];
  const training: string[] = [];
  for (const item of items) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (
      /\b(csc|civil service|prc|cpa|board|eligible|eligibility|licensed|license|rn|lpt|micb|cb)\b/i.test(
        trimmed
      )
    ) {
      eligibility.push(trimmed);
    } else {
      training.push(trimmed);
    }
  }
  return { eligibility, training };
}

export function buildKayodSignatureDataFromOutput(params: {
  fullName: string;
  credentialTitle?: string | null;
  location: string;
  email: string;
  phone: string;
  output: ResumeOutput;
  academicAchievements?: string[];
}): KayodSignatureResumeData {
  const { eligibility, training } = partitionCertifications(params.output.certifications ?? []);
  return {
    fullName: params.fullName,
    credentialTitle: params.credentialTitle ?? params.output.credentialTitle ?? null,
    location: params.location,
    email: params.email,
    phone: params.phone,
    summary: params.output.professionalSummary,
    experience: params.output.experience ?? [],
    skills: params.output.skills ?? [],
    certifications: eligibility.length > 0 ? eligibility : params.output.certifications ?? [],
    eligibility,
    education: params.output.education ?? [],
    academicAchievements:
      params.academicAchievements && params.academicAchievements.length > 0
        ? params.academicAchievements
        : params.output.academicAchievements ?? [],
    trainings: eligibility.length > 0 ? training : [],
  };
}

/**
 * Clean in-app HTML preview of the Classic "Kayod Signature" layout.
 * Intentionally contains ZERO watermark or footer stamp in the web UI.
 */
export function generateKayodSignatureHtml(data: KayodSignatureResumeData): string {
  const contactParts = [data.location, data.email, data.phone]
    .map((p) => p?.trim())
    .filter(Boolean);

  const renderSection = (title: string, bodyHtml: string) => `
    <section class="section">
      <div class="section-heading">${escapeHtml(title)}</div>
      <div class="section-rule"></div>
      <div class="section-body">${bodyHtml}</div>
    </section>
  `;

  const expHtml = data.experience
    .map((exp) => {
      const bulletsHtml =
        exp.bullets.length > 0
          ? `<ul class="bullets">${exp.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("")}</ul>`
          : "";
      return `
        <div class="entry">
          <div class="entry-row">
            <div class="entry-title">${escapeHtml(exp.title)}${exp.company ? ` <span class="entry-company">— ${escapeHtml(exp.company)}</span>` : ""}</div>
            ${exp.dateRange ? `<div class="entry-date">${escapeHtml(exp.dateRange)}</div>` : ""}
          </div>
          ${bulletsHtml}
        </div>
      `;
    })
    .join("");

  const skillsHtml =
    data.skills.length > 0
      ? `<ul class="bullets">${data.skills.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}</ul>`
      : "";

  const certsList = data.eligibility && data.eligibility.length > 0 ? data.eligibility : data.certifications;
  const certsHtml =
    certsList.length > 0
      ? `<ul class="bullets">${certsList.map((c) => `<li>${escapeHtml(c)}</li>`).join("")}</ul>`
      : "";

  const eduHtml = data.education
    .map(
      (edu) => `
      <div class="entry">
        <div class="entry-row">
          <div class="entry-title">${escapeHtml(edu.degree)}${edu.institution ? ` <span class="entry-company">— ${escapeHtml(edu.institution)}</span>` : ""}</div>
          ${edu.graduationYear ? `<div class="entry-date">${escapeHtml(edu.graduationYear)}</div>` : ""}
        </div>
        ${edu.honors ? `<div class="entry-sub">${escapeHtml(edu.honors)}</div>` : ""}
      </div>
    `
    )
    .join("");

  const achievementsHtml =
    data.academicAchievements && data.academicAchievements.length > 0
      ? `<ul class="bullets">${data.academicAchievements.map((a) => `<li>${escapeHtml(a)}</li>`).join("")}</ul>`
      : "";

  const trainingsHtml =
    data.trainings && data.trainings.length > 0
      ? `<ul class="bullets">${data.trainings.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>`
      : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #ffffff;
      color: #1e293b;
      font-family: "Helvetica Neue", Arial, sans-serif;
      font-size: 11px;
      line-height: 1.5;
      padding: 36px 44px;
    }
    .page {
      max-width: 8.5in;
      margin: 0 auto;
      background: #ffffff;
    }
    .header {
      text-align: center;
      margin-bottom: 18px;
    }
    .name {
      font-family: Georgia, "Times New Roman", serif;
      font-size: 24px;
      font-weight: 700;
      letter-spacing: 0.04em;
      color: #0f172a;
      text-transform: uppercase;
    }
    .credential {
      margin-top: 3px;
      font-size: 11.5px;
      font-weight: 600;
      color: #334155;
      letter-spacing: 0.03em;
    }
    .contact {
      margin-top: 5px;
      font-size: 10.5px;
      color: #475569;
    }
    .summary {
      margin-bottom: 14px;
      font-size: 11px;
      color: #334155;
      text-align: left;
    }
    .section {
      margin-bottom: 14px;
    }
    .section-heading {
      font-family: Georgia, "Times New Roman", serif;
      font-size: 11.5px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #0f172a;
      margin-bottom: 3px;
    }
    .section-rule {
      width: 100%;
      height: 1px;
      background: #334155;
      margin-bottom: 7px;
    }
    .entry {
      margin-bottom: 9px;
    }
    .entry-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 12px;
    }
    .entry-title {
      font-weight: 700;
      color: #0f172a;
      font-size: 11px;
    }
    .entry-company {
      font-weight: 500;
      color: #334155;
    }
    .entry-date {
      font-size: 10.5px;
      color: #475569;
      white-space: nowrap;
      font-weight: 500;
    }
    .entry-sub {
      font-size: 10.5px;
      font-style: italic;
      color: #475569;
      margin-top: 2px;
    }
    .bullets {
      margin-top: 4px;
      padding-left: 16px;
    }
    .bullets li {
      margin-bottom: 2.5px;
      color: #1e293b;
    }
  </style>
</head>
<body>
  <div class="page">
    <header class="header">
      <div class="name">${escapeHtml(data.fullName)}</div>
      ${data.credentialTitle ? `<div class="credential">${escapeHtml(data.credentialTitle)}</div>` : ""}
      <div class="contact">${escapeHtml(contactParts.join("  |  "))}</div>
    </header>
    ${data.summary ? `<p class="summary">${escapeHtml(data.summary)}</p>` : ""}
    ${data.experience.length > 0 ? renderSection("WORK EXPERIENCES", expHtml) : ""}
    ${data.skills.length > 0 ? renderSection("SKILLS", skillsHtml) : ""}
    ${certsList.length > 0 ? renderSection("CERTIFICATIONS & ELIGIBILITY", certsHtml) : ""}
    ${data.education.length > 0 ? renderSection("EDUCATION", eduHtml) : ""}
    ${data.academicAchievements && data.academicAchievements.length > 0 ? renderSection("ACADEMIC ACHIEVEMENTS", achievementsHtml) : ""}
    ${data.trainings && data.trainings.length > 0 ? renderSection("CERTIFICATIONS & TRAINING", trainingsHtml) : ""}
  </div>
</body>
</html>`;
}

function wrapLinesByWidth(
  text: string,
  font: { widthOfTextAtSize: (t: string, size: number) => number },
  fontSize: number,
  maxWidth: number
): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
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
  return lines;
}

/**
 * Generates a clean (unwatermarked) Classic "Kayod Signature" PDF document.
 * Watermarks are applied ONLY on export/download via `stampKayodPdfWatermark`.
 */
export async function generateKayodSignaturePdf(
  data: KayodSignatureResumeData
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const pageWidth = 612;
  const pageHeight = 792;
  const marginX = 48;
  const contentWidth = pageWidth - marginX * 2;
  const bottomMargin = 48;

  const serifBold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
  const sans = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const sansBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const sansItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  const ink = rgb(0.08, 0.1, 0.16);
  const slate = rgb(0.28, 0.33, 0.41);
  const ruleColor = rgb(0.2, 0.25, 0.33);

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let cursorY = pageHeight - 48;

  const ensureSpace = (needed: number) => {
    if (cursorY - needed < bottomMargin) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      cursorY = pageHeight - 48;
    }
  };

  // Centered candidate header
  const nameText = data.fullName.toUpperCase();
  const nameSize = 18;
  const nameWidth = serifBold.widthOfTextAtSize(nameText, nameSize);
  page.drawText(nameText, {
    x: Math.max(marginX, (pageWidth - nameWidth) / 2),
    y: cursorY,
    size: nameSize,
    font: serifBold,
    color: ink,
  });
  cursorY -= 18;

  if (data.credentialTitle?.trim()) {
    const credText = data.credentialTitle.trim();
    const credSize = 10.5;
    const credWidth = sansBold.widthOfTextAtSize(credText, credSize);
    page.drawText(credText, {
      x: Math.max(marginX, (pageWidth - credWidth) / 2),
      y: cursorY,
      size: credSize,
      font: sansBold,
      color: slate,
    });
    cursorY -= 14;
  }

  const contactLine = [data.location, data.email, data.phone]
    .map((p) => p?.trim())
    .filter(Boolean)
    .join("  |  ");
  if (contactLine) {
    const contactSize = 9.5;
    const contactWidth = sans.widthOfTextAtSize(contactLine, contactSize);
    page.drawText(contactLine, {
      x: Math.max(marginX, (pageWidth - contactWidth) / 2),
      y: cursorY,
      size: contactSize,
      font: sans,
      color: slate,
    });
    cursorY -= 18;
  }

  // Summary
  if (data.summary?.trim()) {
    const sumLines = wrapLinesByWidth(data.summary.trim(), sans, 10, contentWidth);
    for (const line of sumLines) {
      ensureSpace(14);
      page.drawText(line, { x: marginX, y: cursorY, size: 10, font: sans, color: ink });
      cursorY -= 13.5;
    }
    cursorY -= 6;
  }

  const drawSectionHeader = (title: string) => {
    ensureSpace(26);
    cursorY -= 4;
    page.drawText(title.toUpperCase(), {
      x: marginX,
      y: cursorY,
      size: 10.5,
      font: serifBold,
      color: ink,
    });
    cursorY -= 4;
    page.drawLine({
      start: { x: marginX, y: cursorY },
      end: { x: pageWidth - marginX, y: cursorY },
      thickness: 0.9,
      color: ruleColor,
    });
    cursorY -= 12;
  };

  const drawBulletList = (items: string[]) => {
    for (const item of items) {
      const wrapped = wrapLinesByWidth(item, sans, 9.5, contentWidth - 14);
      ensureSpace(wrapped.length * 13 + 2);
      wrapped.forEach((line, idx) => {
        if (idx === 0) {
          page.drawText("•", { x: marginX + 3, y: cursorY, size: 9.5, font: sansBold, color: ink });
        }
        page.drawText(line, { x: marginX + 14, y: cursorY, size: 9.5, font: sans, color: ink });
        cursorY -= 13;
      });
    }
  };

  if (data.experience.length > 0) {
    drawSectionHeader("WORK EXPERIENCES");
    for (const exp of data.experience) {
      ensureSpace(28);
      const dateStr = exp.dateRange?.trim() ?? "";
      const dateWidth = dateStr ? sans.widthOfTextAtSize(dateStr, 9.5) : 0;
      const titleStr = exp.company ? `${exp.title} — ${exp.company}` : exp.title;
      const maxTitleWidth = dateStr ? contentWidth - dateWidth - 12 : contentWidth;
      const titleLines = wrapLinesByWidth(titleStr, sansBold, 10, maxTitleWidth);

      titleLines.forEach((line, idx) => {
        ensureSpace(14);
        page.drawText(line, { x: marginX, y: cursorY, size: 10, font: sansBold, color: ink });
        if (idx === 0 && dateStr) {
          page.drawText(dateStr, {
            x: pageWidth - marginX - dateWidth,
            y: cursorY,
            size: 9.5,
            font: sans,
            color: slate,
          });
        }
        cursorY -= 13.5;
      });

      if (exp.bullets.length > 0) {
        drawBulletList(exp.bullets);
      }
      cursorY -= 5;
    }
  }

  if (data.skills.length > 0) {
    drawSectionHeader("SKILLS");
    drawBulletList(data.skills);
    cursorY -= 4;
  }

  const certsList =
    data.eligibility && data.eligibility.length > 0 ? data.eligibility : data.certifications;
  if (certsList.length > 0) {
    drawSectionHeader("CERTIFICATIONS & ELIGIBILITY");
    drawBulletList(certsList);
    cursorY -= 4;
  }

  if (data.education.length > 0) {
    drawSectionHeader("EDUCATION");
    for (const edu of data.education) {
      ensureSpace(24);
      const yrStr = edu.graduationYear?.trim() ?? "";
      const yrWidth = yrStr ? sans.widthOfTextAtSize(yrStr, 9.5) : 0;
      const eduTitle = edu.institution ? `${edu.degree} — ${edu.institution}` : edu.degree;
      const maxEduWidth = yrStr ? contentWidth - yrWidth - 12 : contentWidth;
      const eduLines = wrapLinesByWidth(eduTitle, sansBold, 10, maxEduWidth);
      eduLines.forEach((line, idx) => {
        ensureSpace(14);
        page.drawText(line, { x: marginX, y: cursorY, size: 10, font: sansBold, color: ink });
        if (idx === 0 && yrStr) {
          page.drawText(yrStr, {
            x: pageWidth - marginX - yrWidth,
            y: cursorY,
            size: 9.5,
            font: sans,
            color: slate,
          });
        }
        cursorY -= 13.5;
      });
      if (edu.honors?.trim()) {
        ensureSpace(13);
        page.drawText(edu.honors.trim(), {
          x: marginX,
          y: cursorY,
          size: 9.5,
          font: sansItalic,
          color: slate,
        });
        cursorY -= 13;
      }
      cursorY -= 3;
    }
  }

  if (data.academicAchievements && data.academicAchievements.length > 0) {
    drawSectionHeader("ACADEMIC ACHIEVEMENTS");
    drawBulletList(data.academicAchievements);
    cursorY -= 4;
  }

  if (data.trainings && data.trainings.length > 0) {
    drawSectionHeader("CERTIFICATIONS & TRAINING");
    drawBulletList(data.trainings);
  }

  return pdfDoc.save();
}

/**
 * Stamps the download-only KAYOD diagonal watermark & bottom-right signature stamp
 * across EVERY page of the PDF document.
 */
export async function stampKayodPdfWatermark(pdfBytes: Uint8Array): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(pdfBytes);
  const watermarkFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const stampFont = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const slateGray = rgb(0.39, 0.45, 0.55); // neutral slate gray
  const watermarkText = "KAYOD";
  const watermarkSize = 84;
  const watermarkWidth = watermarkFont.widthOfTextAtSize(watermarkText, watermarkSize);

  const signatureText = "Formatted via Kayod";
  const signatureSize = 8;
  const signatureWidth = stampFont.widthOfTextAtSize(signatureText, signatureSize);
  const logoImage = await pdfDoc.embedPng(base64ToUint8Array(KAYOD_LOGO_DARK_PNG_BASE64));
  const logoSize = 11;

  for (const page of pdfDoc.getPages()) {
    const { width, height } = page.getSize();

    // Subtle faint diagonal KAYOD watermark centered on the page
    page.drawText(watermarkText, {
      x: width / 2 - (watermarkWidth * Math.cos(Math.PI / 4)) / 2,
      y: height / 2 - (watermarkWidth * Math.sin(Math.PI / 4)) / 2,
      size: watermarkSize,
      font: watermarkFont,
      color: slateGray,
      opacity: 0.05,
      rotate: degrees(45),
    });

    // Clean bottom-right Kayod mark + signature stamp
    const textX = Math.max(24, width - signatureWidth - 28);
    page.drawImage(logoImage, {
      x: Math.max(12, textX - logoSize - 4),
      y: 18,
      width: logoSize,
      height: logoSize,
      opacity: 0.55,
    });
    page.drawText(signatureText, {
      x: textX,
      y: 20,
      size: signatureSize,
      font: stampFont,
      color: slateGray,
      opacity: 0.45,
    });
  }

  return pdfDoc.save();
}
