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
  projects?: Array<{
    title: string;
    company?: string;
    dateRange?: string;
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
  targetRole?: string | null;
  location: string;
  email: string;
  phone: string;
  output: ResumeOutput;
  academicAchievements?: string[];
  projects?: Array<{
    title: string;
    company?: string;
    dateRange?: string;
    bullets: string[];
  }>;
}): KayodSignatureResumeData {
  const { eligibility, training } = partitionCertifications(params.output.certifications ?? []);
  const rawExperience = params.output.experience ?? [];
  const explicitProjects = params.projects ?? params.output.projects ?? [];

  const nonFormalProjectPattern =
    /\b(capstone|hackathon|academic\s+project|student\s+project|personal\s+project|thesis)\b/i;

  const formalExperience =
    explicitProjects.length > 0
      ? rawExperience
      : rawExperience.filter(
          (exp) => !nonFormalProjectPattern.test(`${exp.title} ${exp.company}`)
        );
  const derivedProjects =
    explicitProjects.length > 0
      ? explicitProjects
      : rawExperience.filter((exp) =>
          nonFormalProjectPattern.test(`${exp.title} ${exp.company}`)
        );

  const resolvedHeadline =
    params.credentialTitle?.trim() ||
    params.targetRole?.trim() ||
    params.output.credentialTitle?.trim() ||
    formalExperience[0]?.title?.trim() ||
    derivedProjects[0]?.title?.trim() ||
    null;

  return {
    fullName: params.fullName,
    credentialTitle: resolvedHeadline,
    location: params.location,
    email: params.email,
    phone: params.phone,
    summary: params.output.professionalSummary,
    experience: formalExperience,
    projects: derivedProjects,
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

  const projectsHtml = (data.projects ?? [])
    .map((proj) => {
      const bulletsHtml =
        proj.bullets.length > 0
          ? `<ul class="bullets">${proj.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("")}</ul>`
          : "";
      return `
        <div class="entry">
          <div class="entry-row">
            <div class="entry-title">${escapeHtml(proj.title)}${proj.company ? ` <span class="entry-company">— ${escapeHtml(proj.company)}</span>` : ""}</div>
            ${proj.dateRange ? `<div class="entry-date">${escapeHtml(proj.dateRange)}</div>` : ""}
          </div>
          ${bulletsHtml}
        </div>
      `;
    })
    .join("");

  const skillsHtml =
    data.skills.length > 0
      ? `<div class="skills-inline">${data.skills.map((s) => `<span class="skill-chip">${escapeHtml(s)}</span>`).join('<span class="skill-sep">•</span>')}</div>`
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
      color: #334155;
      font-family: "Helvetica Neue", Arial, sans-serif;
      font-size: 11px;
      line-height: 1.5;
      padding: 0;
    }
    .page {
      max-width: 8.5in;
      margin: 0 auto;
      background: #ffffff;
    }
    .header {
      background: #1E1B4B;
      color: #ffffff;
      padding: 28px 44px 24px;
      text-align: left;
    }
    .name {
      font-family: "Helvetica Neue", Arial, sans-serif;
      font-size: 22px;
      font-weight: 700;
      letter-spacing: 0.02em;
      color: #ffffff;
    }
    .credential {
      margin-top: 4px;
      font-size: 12px;
      font-weight: 500;
      color: #E0E7FF;
      letter-spacing: 0.01em;
    }
    .contact {
      margin-top: 8px;
      font-size: 10.5px;
      color: #E0E7FF;
    }
    .content {
      padding: 24px 44px 36px;
    }
    .summary {
      font-size: 11px;
      color: #334155;
      text-align: left;
      line-height: 1.55;
    }
    .section {
      margin-bottom: 16px;
    }
    .section-heading {
      font-family: "Helvetica Neue", Arial, sans-serif;
      font-size: 10.5px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #1E1B4B;
      margin-bottom: 4px;
    }
    .section-rule {
      width: 100%;
      height: 1px;
      background: #E2E8F0;
      margin-bottom: 9px;
    }
    .entry {
      margin-bottom: 10px;
    }
    .entry-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 12px;
    }
    .entry-title {
      font-weight: 700;
      color: #0F172A;
      font-size: 11px;
    }
    .entry-company {
      font-weight: 500;
      color: #334155;
    }
    .entry-date {
      font-size: 10px;
      color: #64748B;
      white-space: nowrap;
      font-weight: 500;
    }
    .entry-sub {
      font-size: 10.5px;
      font-style: italic;
      color: #64748B;
      margin-top: 2px;
    }
    .bullets {
      margin-top: 4px;
      padding-left: 16px;
    }
    .bullets li {
      margin-bottom: 2.5px;
      color: #334155;
    }
    .skills-inline {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 6px;
      line-height: 1.55;
      color: #334155;
    }
    .skill-chip {
      font-weight: 500;
      color: #0F172A;
    }
    .skill-sep {
      color: #1E1B4B;
      font-weight: 700;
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
    <div class="content">
      ${data.summary ? renderSection("PROFESSIONAL SUMMARY", `<p class="summary">${escapeHtml(data.summary)}</p>`) : ""}
      ${data.experience.length > 0 ? renderSection("WORK EXPERIENCE", expHtml) : ""}
      ${data.projects && data.projects.length > 0 ? renderSection("PROJECTS", projectsHtml) : ""}
      ${data.skills.length > 0 ? renderSection("TECHNICAL & CORE SKILLS", skillsHtml) : ""}
      ${certsList.length > 0 ? renderSection("CERTIFICATIONS & ELIGIBILITY", certsHtml) : ""}
      ${data.education.length > 0 ? renderSection("EDUCATION", eduHtml) : ""}
      ${data.academicAchievements && data.academicAchievements.length > 0 ? renderSection("ACADEMIC ACHIEVEMENTS", achievementsHtml) : ""}
      ${data.trainings && data.trainings.length > 0 ? renderSection("CERTIFICATIONS & TRAINING", trainingsHtml) : ""}
    </div>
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
  const pageWidth = 595.28; // A4 portrait
  const pageHeight = 841.89;
  const marginX = 48;
  const contentWidth = pageWidth - marginX * 2;
  const bottomMargin = 48;

  const sans = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const sansBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const sansItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  const navy = rgb(30 / 255, 27 / 255, 75 / 255); // #1E1B4B
  const ink = rgb(15 / 255, 23 / 255, 42 / 255); // #0F172A
  const slate = rgb(51 / 255, 65 / 255, 85 / 255); // #334155
  const muted = rgb(100 / 255, 116 / 255, 139 / 255); // #64748B
  const ruleColor = rgb(226 / 255, 232 / 255, 240 / 255); // #E2E8F0
  const lightLavender = rgb(224 / 255, 231 / 255, 255 / 255); // #E0E7FF
  const white = rgb(1, 1, 1);

  let page = pdfDoc.addPage([pageWidth, pageHeight]);

  // Full-width Navy Header Banner (#1E1B4B)
  const headerHeight = 108;
  page.drawRectangle({
    x: 0,
    y: pageHeight - headerHeight,
    width: pageWidth,
    height: headerHeight,
    color: navy,
  });

  page.drawText(data.fullName.trim() || "Applicant", {
    x: marginX,
    y: pageHeight - 42,
    size: 21,
    font: sansBold,
    color: white,
  });

  if (data.credentialTitle?.trim()) {
    page.drawText(data.credentialTitle.trim(), {
      x: marginX,
      y: pageHeight - 64,
      size: 11,
      font: sans,
      color: lightLavender,
    });
  }

  const contactLine = [data.location, data.email, data.phone]
    .map((p) => p?.trim())
    .filter(Boolean)
    .join("  |  ");
  if (contactLine) {
    page.drawText(contactLine, {
      x: marginX,
      y: pageHeight - 86,
      size: 9.2,
      font: sans,
      color: lightLavender,
    });
  }

  let cursorY = pageHeight - headerHeight - 30;

  const ensureSpace = (needed: number) => {
    if (cursorY - needed < bottomMargin) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      cursorY = pageHeight - 48;
    }
  };

  const drawSectionHeader = (title: string) => {
    ensureSpace(28);
    cursorY -= 4;
    page.drawText(title.toUpperCase(), {
      x: marginX,
      y: cursorY,
      size: 10,
      font: sansBold,
      color: navy,
    });
    cursorY -= 5;
    page.drawLine({
      start: { x: marginX, y: cursorY },
      end: { x: pageWidth - marginX, y: cursorY },
      thickness: 1,
      color: ruleColor,
    });
    cursorY -= 15;
  };

  // Summary
  if (data.summary?.trim()) {
    drawSectionHeader("PROFESSIONAL SUMMARY");
    const sumLines = wrapLinesByWidth(data.summary.trim(), sans, 9.8, contentWidth);
    for (const line of sumLines) {
      ensureSpace(14);
      page.drawText(line, { x: marginX, y: cursorY, size: 9.8, font: sans, color: slate });
      cursorY -= 14;
    }
    cursorY -= 8;
  }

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
    drawSectionHeader("WORK EXPERIENCE");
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

  if (data.projects && data.projects.length > 0) {
    drawSectionHeader("PROJECTS");
    for (const proj of data.projects) {
      ensureSpace(28);
      const dateStr = proj.dateRange?.trim() ?? "";
      const dateWidth = dateStr ? sans.widthOfTextAtSize(dateStr, 9.5) : 0;
      const titleStr = proj.company ? `${proj.title} — ${proj.company}` : proj.title;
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

      if (proj.bullets.length > 0) {
        drawBulletList(proj.bullets);
      }
      cursorY -= 5;
    }
  }

  if (data.skills.length > 0) {
    drawSectionHeader("TECHNICAL & CORE SKILLS");
    const groupedSkillsLines = wrapLinesByWidth(data.skills.join("  •  "), sans, 9.5, contentWidth);
    for (const line of groupedSkillsLines) {
      ensureSpace(14);
      page.drawText(line, { x: marginX, y: cursorY, size: 9.5, font: sans, color: slate });
      cursorY -= 13.5;
    }
    cursorY -= 6;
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
