import { describe, expect, it } from "vitest";
import {
  calculateDoleFinalPayDueDate,
  canFinalizeSeparationToday,
  computePhilippineFinalPay,
  getDefaultResignationLastDay,
  isTlAcknowledgmentEscalated,
} from "./offboarding-calculations";
import {
  generateCertificateOfEmploymentPdf,
  generateFinalPayStatementPdf,
  generateResignationLetterPdf,
} from "./offboarding-pdf";

describe("offboarding-calculations", () => {
  it("adds exact 30 calendar days for DOLE Labor Advisory No. 06-20 final pay due date", () => {
    expect(calculateDoleFinalPayDueDate("2026-11-30")).toBe("2026-12-30");
    expect(calculateDoleFinalPayDueDate("2026-01-31")).toBe("2026-03-02");
    expect(calculateDoleFinalPayDueDate("2024-02-01")).toBe("2024-03-02"); // leap year
  });

  it("computes default resignation last working day +30 calendar days in PHT", () => {
    const submitted = new Date("2026-11-30T10:00:00+08:00");
    expect(getDefaultResignationLastDay(submitted)).toBe("2026-12-30");
  });

  it("computes Philippine final pay with P.D. 851 13th-month, SIL cap, deductions, and non-negative floor", () => {
    const breakdown = computePhilippineFinalPay({
      monthlyBasicSalary: 26000,
      unpaidDaysWorked: 10,
      ytdBasicSalaryEarned: 240000,
      unusedSilDays: 8, // capped at 5
      deductionsAmount: 1500,
      deductionNotes: "Unreturned ID & headset",
    });

    expect(breakdown.daily_rate).toBe(1000);
    expect(breakdown.unpaid_salary).toBe(10000);
    expect(breakdown.prorated_13th_month).toBe(20000);
    expect(breakdown.sil_conversion_days).toBe(5);
    expect(breakdown.sil_conversion_amount).toBe(5000);
    expect(breakdown.deductions_amount).toBe(1500);
    expect(breakdown.net_final_pay).toBe(33500);

    // Non-negative net pay floor when deductions exceed gross
    const floored = computePhilippineFinalPay({
      monthlyBasicSalary: 13000,
      unpaidDaysWorked: 1,
      ytdBasicSalaryEarned: 0,
      unusedSilDays: 0,
      deductionsAmount: 5000,
    });
    expect(floored.net_final_pay).toBe(0);
  });

  it("flags unacknowledged resignation notices after 48 hours (SLA safeguard)", () => {
    const submitted = "2026-11-28T08:00:00+08:00";
    const before48h = new Date("2026-11-30T07:59:00+08:00");
    const after48h = new Date("2026-11-30T08:05:00+08:00");

    expect(isTlAcknowledgmentEscalated(submitted, null, before48h)).toBe(false);
    expect(isTlAcknowledgmentEscalated(submitted, null, after48h)).toBe(true);
    expect(isTlAcknowledgmentEscalated(submitted, "2026-11-29T12:00:00+08:00", after48h)).toBe(
      false
    );
  });

  it("enforces Last Working Day separation guardrail in Asia/Manila", () => {
    const beforeLwd = new Date("2026-11-30T23:55:00+08:00");
    const onLwd = new Date("2026-12-01T00:05:00+08:00");
    const afterLwd = new Date("2026-12-05T09:00:00+08:00");

    expect(canFinalizeSeparationToday("2026-12-01", beforeLwd)).toBe(false);
    expect(canFinalizeSeparationToday("2026-12-01", onLwd)).toBe(true);
    expect(canFinalizeSeparationToday("2026-12-01", afterLwd)).toBe(true);
  });
});

describe("offboarding-pdf", () => {
  it("generates valid %PDF- bytes for Certificate of Employment (COE)", async () => {
    const result = await generateCertificateOfEmploymentPdf({
      companyName: "Kayod Tech Corp",
      referenceNumber: "COE-12345678",
      employeeName: "Juan Dela Cruz",
      employeeNumber: "EMP-0042",
      position: "Senior Software Engineer",
      department: "Engineering",
      startDate: "2024-03-01",
      separationDate: "2026-12-30",
      separationType: "voluntary_resignation",
      includeCompensation: true,
      monthlyBasicSalary: 65000,
      hrSignatoryName: "Maria Santos",
    });

    const header = new TextDecoder().decode(result.pdfBytes.slice(0, 5));
    expect(header).toBe("%PDF-");
    expect(result.pdfBytes.length).toBeGreaterThan(500);
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("generates valid %PDF- bytes for Final Pay Statement", async () => {
    const breakdown = computePhilippineFinalPay({
      monthlyBasicSalary: 26000,
      unpaidDaysWorked: 5,
      ytdBasicSalaryEarned: 120000,
      unusedSilDays: 3,
      deductionsAmount: 500,
      deductionNotes: "Clearance adjustment",
    });

    const result = await generateFinalPayStatementPdf({
      companyName: "Kayod Tech Corp",
      referenceNumber: "FP-12345678",
      employeeName: "Juan Dela Cruz",
      employeeNumber: "EMP-0042",
      position: "Senior Software Engineer",
      department: "Engineering",
      startDate: "2024-03-01",
      lastWorkingDay: "2026-12-30",
      finalPayDueDate: "2027-01-29",
      separationType: "voluntary_resignation",
      clearanceSummary: "All 4 departmental clearance items verified & cleared.",
      breakdown,
      hrSignatoryName: "Maria Santos",
    });

    const header = new TextDecoder().decode(result.pdfBytes.slice(0, 5));
    expect(header).toBe("%PDF-");
    expect(result.pdfBytes.length).toBeGreaterThan(500);
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("generates valid %PDF- bytes for Formal Signed Resignation Letter (Art. 300)", async () => {
    const result = await generateResignationLetterPdf({
      companyName: "Kayod Tech Corp",
      referenceNumber: "RL-12345678",
      submittedAt: "2026-11-30T10:00:00+08:00",
      employeeName: "Juan Dela Cruz",
      employeeNumber: "EMP-0042",
      position: "Senior Software Engineer",
      department: "Engineering",
      lastWorkingDay: "2026-12-30",
      earlyReleaseRequested: false,
      reason: "Pursuing a new career opportunity and ensuring full handover.",
      typedSignatureName: "Juan Dela Cruz",
      signedAt: "2026-11-30T10:00:00+08:00",
    });

    const header = new TextDecoder().decode(result.pdfBytes.slice(0, 5));
    expect(header).toBe("%PDF-");
    expect(result.pdfBytes.length).toBeGreaterThan(500);
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
  });
});
