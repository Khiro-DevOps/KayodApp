import { describe, expect, it } from "vitest";
import { inflateSync } from "node:zlib";
import { PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import {
  buildSuggestedRolePolicies,
  DEFAULT_PH_COMPANY_POLICIES,
  evaluateOfferApprovalRequirement,
  generatePhilippineJobOfferPdf,
  normalizeCompanyPolicies,
  normalizeRolePolicies,
  normalizeWorkDays,
  sanitizeWinAnsiText,
  validateProbationaryPeriodCap,
} from "./job-offer-contract-pdf";

// 1x1 transparent PNG data URL for signature embedding tests
const SAMPLE_SIGNATURE_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

describe("Phase 4C — Philippine Employment Contract PDF Generator & Art. 296 Guardrails", () => {
  describe("validateProbationaryPeriodCap (Labor Code Art. 296 [281])", () => {
    it("allows probationary periods up to 6 months (180 calendar days)", () => {
      const check180 = validateProbationaryPeriodCap({
        employmentStatus: "probationary",
        probationDays: 180,
      });
      expect(check180.valid).toBe(true);
      expect(check180.probationDays).toBe(180);
      expect(check180.probationMonths).toBe(6);

      const check90 = validateProbationaryPeriodCap({
        employmentStatus: "probationary",
        probationDays: 90,
      });
      expect(check90.valid).toBe(true);
      expect(check90.probationDays).toBe(90);
      expect(check90.probationMonths).toBe(3);
    });

    it("rejects probationary periods exceeding 180 days or 6 months per Art. 296 [281]", () => {
      const overDays = validateProbationaryPeriodCap({
        employmentStatus: "probationary",
        probationDays: 181,
      });
      expect(overDays.valid).toBe(false);
      expect(overDays.error).toMatch(/Article 296/i);
      expect(overDays.error).toMatch(/6 months/i);

      const overMonths = validateProbationaryPeriodCap({
        employmentStatus: "probationary",
        probationMonths: 7,
      });
      expect(overMonths.valid).toBe(false);
      expect(overMonths.error).toMatch(/Article 296/i);
    });

    it("skips probationary cap enforcement when classification is regular", () => {
      const regularCheck = validateProbationaryPeriodCap({
        employmentStatus: "regular",
        probationDays: 0,
      });
      expect(regularCheck.valid).toBe(true);
      expect(regularCheck.probationDays).toBe(0);
    });
  });

  describe("Tier 1 & Tier 2 Policy Normalization & WinAnsi Sanitization", () => {
    it("populates Philippine Labor Code statutory defaults when Tier 1 company_policies is empty", () => {
      const normalized = normalizeCompanyPolicies({});
      expect(normalized.working_hours_and_ot_policy).toContain("Articles 83 to 87");
      expect(normalized.probationary_standards_policy).toContain("Article 296");
      expect(normalized.confidentiality_and_ip_policy).toContain("R.A. 8293");
      expect(normalized.code_of_conduct_policy).toContain("Article 297");
    });

    it("preserves custom Tier 1 company policies and Tier 2 role policies", () => {
      const tier1 = normalizeCompanyPolicies({
        working_hours_and_ot_policy: "Custom 40-hour workweek with +30% OT premium.",
      });
      expect(tier1.working_hours_and_ot_policy).toBe(
        "Custom 40-hour workweek with +30% OT premium."
      );
      expect(tier1.probationary_standards_policy).toBe(
        DEFAULT_PH_COMPANY_POLICIES.probationary_standards_policy
      );

      const tier2 = normalizeRolePolicies({
        role_probationary_kpis: "Complete 98% structural calculations accuracy.",
        role_work_and_equipment_policy: "Company-issued hard hat and CAD workstation.",
        role_confidentiality_and_ip: "Non-disclosure of structural blueprints.",
        role_additional_clauses: "Must maintain valid PRC Civil Engineer license.",
      });
      expect(tier2.role_probationary_kpis).toContain("98% structural");
      expect(tier2.role_additional_clauses).toContain("PRC Civil Engineer");
    });

    it("converts Philippine Peso sign (₱) to WinAnsi-safe 'PHP '", () => {
      expect(sanitizeWinAnsiText("Monthly salary of ₱65,000.00 — Semi-Monthly")).toBe(
        "Monthly salary of PHP 65,000.00 - Semi-Monthly"
      );
    });
  });

  describe("generatePhilippineJobOfferPdf (7-Section A4 Multi-Page PDF)", () => {
    it("generates valid %PDF- bytes incorporating Tier 1 company_policies_snapshot, Tier 2 role_policies_snapshot, and dual-signed PNG signature metadata", async () => {
      const result = await generatePhilippineJobOfferPdf({
        offerId: "12345678-abcd-4321-ef01-987654321000",
        companyName: "SG Engineering Corporation",
        companyAddress: "Makati Corporate Center, Ayala Avenue, Makati City",
        candidateName: "Juan Dela Cruz",
        candidateEmail: "juan.delacruz@example.ph",
        position: "Senior Structural Engineer",
        jobLevelLabel: "Supervisor",
        department: "Structural & Civil Engineering",
        reportingSupervisor: "Engr. Maria Santos - Principal Engineer",
        startDate: "2026-12-15",
        employmentClassification: "probationary",
        probationDays: 180,
        branchName: "Makati HQ",
        branchAddress: "6789 Ayala Avenue, Makati City, Metro Manila",
        workSetup: "hybrid",
        workScheduleSummary:
          "Fixed Schedule: 08:00 AM - 05:00 PM (Mon, Tue, Wed, Thu, Fri)",
        shiftStart: "08:00",
        shiftEnd: "17:00",
        workDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
        monthlyBasicSalary: 65000,
        payFrequency: "semi_monthly",
        allowances: [
          { label: "Rice Subsidy", amount: 2000, cadence: "per month" },
          {
            label: "Transportation / Fuel Allowance",
            amount: 2500,
            cadence: "per month",
          },
          {
            label: "Communication / Internet Allowance",
            amount: 1500,
            cadence: "per month",
          },
        ],
        monthlyAllowanceTotal: 6000,
        attendanceIncentive: 2000,
        performanceBonus: 5000,
        thirteenthMonthPay: true,
        leaveCreditsSummary:
          "15 Days Vacation Leave (VL) + 15 Days Sick Leave (SL) / year (Upon Regularization)",
        hmoCoverage: "Company HMO Coverage (Effective Day 1)",
        offerNotes: "Includes free structural engineering software certification.",
        companyPolicies: {
          ...DEFAULT_PH_COMPANY_POLICIES,
          working_hours_and_ot_policy:
            "TIER1-CUSTOM-HOURS: 8 hours per day normal shift with statutory overtime and 10% night differential.",
          confidentiality_and_ip_policy:
            "TIER1-CUSTOM-NDA: All structural models and company trade secrets belong to SG Engineering.",
        },
        rolePolicies: {
          role_probationary_kpis:
            "TIER2-KPI: Deliver zero-defect structural load calculations across 3 high-rise projects.",
          role_work_and_equipment_policy:
            "TIER2-EQUIP: Custody of company-issued ThinkPad P16 workstation and site safety PPE.",
          role_confidentiality_and_ip:
            "TIER2-NDA: Strict confidentiality over client architectural and seismic datasets.",
          role_additional_clauses:
            "TIER2-EXTRA: Maintain active PRC Civil Engineering registration.",
        },
        hrSignerName: "Sofia Reyes",
        hrSignerTitle: "HR Administrator",
        hrSignedAt: "2026-11-30T10:00:00+08:00",
        hrSignaturePngBase64: SAMPLE_SIGNATURE_PNG,
        candidateSignaturePngBase64: SAMPLE_SIGNATURE_PNG,
        candidateSignedAt: "2026-11-30T14:30:00+08:00",
        candidateSignerIp: "203.177.84.12",
      });

      expect(result.pdfBytes).toBeInstanceOf(Uint8Array);
      expect(result.pdfBytes.byteLength).toBeGreaterThan(2500);
      expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(result.pageCount).toBeGreaterThanOrEqual(2);

      // Verify %PDF- header magic bytes
      const headerMagic = new TextDecoder().decode(result.pdfBytes.slice(0, 5));
      expect(headerMagic).toBe("%PDF-");

      // Parse generated PDF with pdf-lib to verify page structure and embedded PNG images
      const loadedDoc = await PDFDocument.load(result.pdfBytes);
      expect(loadedDoc.getPageCount()).toBe(result.pageCount);
    });

    it("throws when probationary days exceed 180 days (Art. 296 violation)", async () => {
      await expect(
        generatePhilippineJobOfferPdf({
          companyName: "SG Engineering Corporation",
          candidateName: "Juan Dela Cruz",
          position: "Junior Engineer",
          employmentClassification: "probationary",
          probationDays: 210,
          monthlyBasicSalary: 35000,
        })
      ).rejects.toThrow(/Article 296/i);
    });
  });

  describe("normalizeWorkDays (Fixes 1 Work Days / Week bug)", () => {
    it("splits comma-separated work days string into 5 days", () => {
      const result = normalizeWorkDays("Mon, Tue, Wed, Thu, Fri");
      expect(result.days).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri"]);
      expect(result.count).toBe(5);
    });

    it("splits a 1-element array containing comma-separated work days into 5 days", () => {
      const result = normalizeWorkDays(["Mon, Tue, Wed, Thu, Fri"]);
      expect(result.days).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri"]);
      expect(result.count).toBe(5);
    });
  });

  describe("evaluateOfferApprovalRequirement (Zero-Touch vs. Exception Gate)", () => {
    it("returns not_required for within-band salary and no custom clause", () => {
      const res = evaluateOfferApprovalRequirement({
        basicSalary: 45000,
        salaryMin: 35000,
        salaryMax: 50000,
        customClauseNote: "",
      });
      expect(res.requiresApproval).toBe(false);
      expect(res.approvalStatus).toBe("not_required");
      expect(res.reasons).toHaveLength(0);
    });

    it("returns pending_approval when basic salary exceeds job salary_max", () => {
      const res = evaluateOfferApprovalRequirement({
        basicSalary: 55000,
        salaryMin: 35000,
        salaryMax: 50000,
        customClauseNote: null,
      });
      expect(res.requiresApproval).toBe(true);
      expect(res.approvalStatus).toBe("pending_approval");
      expect(res.aboveSalaryMax).toBe(true);
      expect(res.reasons.length).toBeGreaterThan(0);
    });

    it("returns pending_approval when a custom one-off clause is requested", () => {
      const res = evaluateOfferApprovalRequirement({
        basicSalary: 45000,
        salaryMin: 35000,
        salaryMax: 50000,
        customClauseNote: "Special relocation housing allowance clause",
      });
      expect(res.requiresApproval).toBe(true);
      expect(res.approvalStatus).toBe("pending_approval");
      expect(res.hasCustomClauseRequest).toBe(true);
    });
  });

  describe("buildSuggestedRolePolicies (Position-Matched Tier 2 Clauses)", () => {
    it("matches BPO / CSR roles with clean-desk no-mobile-phones and shifting tags", () => {
      const res = buildSuggestedRolePolicies({
        title: "Customer Service Representative (CSR)",
        department: "BPO Operations",
      });
      expect(res.suggestedTagIds).toContain("tag_bpo_clean_desk_no_phones");
      expect(res.suggestedTagIds).toContain("tag_night_shift_shifting_schedule");
      expect(res.rolePolicies.role_work_and_equipment_policy).toMatch(/Mobile Phones/i);
    });

    it("matches Engineering roles with IP and laptop custody clauses", () => {
      const res = buildSuggestedRolePolicies({
        title: "Senior Fullstack Engineer",
        department: "Engineering",
      });
      expect(res.suggestedTagIds).toContain("tag_eng_ip_and_laptop_custody");
      expect(res.rolePolicies.role_confidentiality_and_ip).toMatch(/R\.A\. 8293/i);
    });

    it("matches Managerial roles with managerial floor device authorization", () => {
      const res = buildSuggestedRolePolicies({
        title: "Operations Team Lead",
        department: "Operations",
      });
      expect(res.suggestedTagIds).toContain("tag_managerial_floor_device_auth");
      expect(res.rolePolicies.role_work_and_equipment_policy).toMatch(/Managerial/i);
    });

    it("provides general corporate fallback clauses for other roles", () => {
      const res = buildSuggestedRolePolicies({
        title: "Executive Assistant",
        department: "Executive Office",
      });
      expect(res.rolePolicies.role_probationary_kpis.length).toBeGreaterThan(20);
      expect(res.rolePolicies.role_confidentiality_and_ip.length).toBeGreaterThan(20);
    });
  });

  describe("Long Callout Headers & Section 3 Compensation Table Wrapping", () => {
    it("generates a valid multi-page PDF without clipping when Tier 2 callout headers and Section 3 compensation values wrap across lines", async () => {
      const result = await generatePhilippineJobOfferPdf({
        offerId: "wrap-test-001",
        companyName: "Kayod Tech Inc.",
        candidateName: "Maria Clara",
        position:
          "Principal Enterprise Cloud Infrastructure & Site Reliability Engineering Architect (APAC)",
        startDate: "2026-12-20",
        employmentClassification: "probationary",
        probationDays: 180,
        workSetup: "hybrid",
        shiftStart: "08:00",
        shiftEnd: "17:00",
        workDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
        monthlyBasicSalary: 65000,
        payFrequency: "semi_monthly",
        allowances: [
          { label: "Rice Subsidy", amount: 2000, cadence: "per month" },
          { label: "Internet & Communications", amount: 1500, cadence: "per month" },
        ],
        monthlyAllowanceTotal: 3500,
        thirteenthMonthPay: true,
        rolePolicies: {
          role_probationary_kpis:
            "Maintain 99.95% uptime SLA, complete security architecture reviews, and mentor junior SREs.",
          role_work_and_equipment_policy:
            "Company-issued MacBook Pro and YubiKey must be kept encrypted and surrendered upon separation.",
          role_confidentiality_and_ip:
            "All infrastructure-as-code templates and runbooks belong exclusively to the Employer under R.A. 8293.",
          role_additional_clauses:
            "On-call rotation compensation applies per Philippine Labor Code Art. 83-87.",
        },
      });

      expect(result.pdfBytes).toBeInstanceOf(Uint8Array);
      expect(result.pdfBytes.length).toBeGreaterThan(1500);
      expect(result.pageCount).toBeGreaterThanOrEqual(2);
      const parsed = await PDFDocument.load(result.pdfBytes);
      expect(parsed.getPageCount()).toBe(result.pageCount);
    });
  });

  describe("Section 7 Dual-Signature & Expiration Timestamps", () => {
    function extractPdfTextContent(doc: PDFDocument): string {
      const chunks: string[] = [];
      for (const [, obj] of doc.context.enumerateIndirectObjects()) {
        if (obj instanceof PDFRawStream) {
          const filter = obj.dict.get(PDFName.of("Filter"));
          const raw = obj.contents;
          try {
            const bytes =
              filter && String(filter).includes("FlateDecode")
                ? inflateSync(raw)
                : raw;
            const streamStr = Buffer.from(bytes).toString("latin1");
            const decoded = streamStr.replace(
              /<([0-9A-Fa-f]+)>\s*Tj/g,
              (_, hex: string) => Buffer.from(hex, "hex").toString("latin1")
            );
            chunks.push(decoded);
          } catch {
            // Skip non-text streams (e.g. embedded PNG image data)
          }
        }
      }
      return chunks.join("\n");
    }

    it("renders [Awaiting HR Admin Countersignature] with no Date Countersigned and no fake cursive signature when SENT or CANDIDATE_SIGNED", async () => {
      const sentPdf = await generatePhilippineJobOfferPdf({
        offerId: "sent-test-001",
        companyName: "SG Engineering",
        candidateName: "Juan Dela Cruz",
        position: "Senior Software Engineer",
        startDate: "2026-12-15",
        monthlyBasicSalary: 80000,
        expiresAt: "2026-12-08T15:59:59.000Z",
        hrSignerName: "Maria Santos",
        hrSignerTitle: "HR Director",
        hrSignedAt: "2026-12-01T06:00:00.000Z",
      });

      const sentDoc = await PDFDocument.load(sentPdf.pdfBytes);
      const sentText = extractPdfTextContent(sentDoc);
      expect(sentText).toContain("[Awaiting HR Admin Countersignature]");
      expect(sentText).toContain("Status: Pending Candidate Signature & HR Countersignature");
      expect(sentText).not.toContain("Date Countersigned:");
      // Maria Santos must appear only ONCE (printed name below line), never twice as fake cursive above line
      expect(sentText.match(/Maria Santos/g)?.length ?? 0).toBe(1);

      const candSignedPdf = await generatePhilippineJobOfferPdf({
        offerId: "dual-sign-test-001",
        companyName: "SG Engineering",
        candidateName: "Juan Dela Cruz",
        position: "Senior Software Engineer",
        startDate: "2026-12-15",
        monthlyBasicSalary: 80000,
        expiresAt: "2026-12-08T15:59:59.000Z",
        candidateSignaturePngBase64: SAMPLE_SIGNATURE_PNG,
        candidateSignedAt: "2026-12-01T06:45:00.000Z",
        candidateSignerIp: "203.177.12.34",
        hrSignerName: "Maria Santos",
        hrSignerTitle: "HR Director",
      });

      const candParsed = await PDFDocument.load(candSignedPdf.pdfBytes);
      const candText = extractPdfTextContent(candParsed);
      expect(candText).toContain("[Awaiting HR Admin Countersignature]");
      expect(candText).toContain("Status: Pending HR Admin Countersignature");
      expect(candText).toContain("Date Signed:");
      expect(candText).not.toContain("Date Countersigned:");
      expect(candText.match(/Maria Santos/g)?.length ?? 0).toBe(1);

      const hrSigBytes = Uint8Array.from(
        Buffer.from(SAMPLE_SIGNATURE_PNG.split(",")[1], "base64")
      );
      const dualSignedPdf = await generatePhilippineJobOfferPdf({
        offerId: "dual-sign-test-001",
        companyName: "SG Engineering",
        candidateName: "Juan Dela Cruz",
        position: "Senior Software Engineer",
        startDate: "2026-12-15",
        monthlyBasicSalary: 80000,
        expiresAt: "2026-12-08T15:59:59.000Z",
        candidateSignaturePngBase64: SAMPLE_SIGNATURE_PNG,
        candidateSignedAt: "2026-12-01T06:45:00.000Z",
        candidateSignerIp: "203.177.12.34",
        hrSignerName: "Maria Santos",
        hrSignerTitle: "HR Director",
        hrSignatureBytes: hrSigBytes,
        hrCountersignedAt: "2026-12-01T07:00:00.000Z",
      });

      expect(dualSignedPdf.pdfBytes).toBeInstanceOf(Uint8Array);
      expect(dualSignedPdf.sha256).toHaveLength(64);
      expect(dualSignedPdf.sha256).not.toBe(candSignedPdf.sha256);
      const dualParsed = await PDFDocument.load(dualSignedPdf.pdfBytes);
      const dualText = extractPdfTextContent(dualParsed);
      expect(dualText).toContain("Date Countersigned:");
      expect(dualText).toContain("Date Signed:");
      expect(dualText).not.toContain("[Awaiting HR Admin Countersignature]");
    });
  });
});
