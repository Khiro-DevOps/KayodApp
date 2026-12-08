import { describe, expect, it } from "vitest";
import { evaluateClockOut } from "@/lib/attendance/clock-out-engine";
import {
  computeDoleAttendancePayroll,
  computeEmployeeDemoPayslip,
  computePerMinuteRate,
  DOLE_DAY_TYPE_MULTIPLIERS,
  evaluateUnworkedRegularHolidays,
  getMonthlyIncrementalMultiplier,
} from "@/lib/payroll-calculator";

describe("Philippine Labor Code & BIR TRAIN Payroll Calculator", () => {
  it("computes entry-level employee (₱18,000/mo) with 0 tax and exact SSS/PhilHealth/Pag-IBIG", () => {
    const slip = computeEmployeeDemoPayslip({
      monthlyBaseSalary: 18_000,
      payFrequency: "monthly",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-01",
      workDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      attendanceLogs: [
        {
          date: "2026-12-01",
          clock_in: "2026-12-01T00:00:00Z", // 08:00 PHT
          clock_out: "2026-12-01T09:00:00Z", // 17:00 PHT
        },
      ],
      approvedLeaves: [],
      simulateFullMonth: true,
    });

    expect(slip.remarks).toContain("Demo Computation (Full Month Simulation)");

    expect(slip.basic_pay).toBe(18_000);
    // SSS: 5% of ₱18,000 MSC = ₱900.00
    expect(slip.sss_contribution).toBe(900);
    // PhilHealth: 2.5% of ₱18,000 = ₱450.00
    expect(slip.philhealth_contrib).toBe(450);
    // Pag-IBIG: ₱200.00
    expect(slip.pagibig_contrib).toBe(200);
    // Taxable = 18,000 - 1,550 = ₱16,450 <= ₱20,833.33 -> 0 tax
    expect(slip.withholding_tax).toBe(0);
    expect(slip.total_deductions).toBe(1_550);
    expect(slip.net_pay).toBe(16_450);
  });

  it("caps PhilHealth at ₱2,500, SSS at ₱1,750, Pag-IBIG at ₱200, shields de minimis, and applies BIR TRAIN tax for ₱120,000/mo", () => {
    const slip = computeEmployeeDemoPayslip({
      monthlyBaseSalary: 120_000,
      payFrequency: "monthly",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-01",
      workDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      attendanceLogs: [
        {
          date: "2026-12-01",
          clock_in: "2026-12-01T00:00:00Z",
          clock_out: "2026-12-01T09:00:00Z",
        },
      ],
      approvedLeaves: [],
      contractAllowances: [
        { label: "Rice Subsidy", amount: 2_000 },
        { label: "Uniform / Clothing Allowance", amount: 500 },
        { label: "Medical Allowance", amount: 833.33 },
      ],
      simulateFullMonth: true,
    });

    expect(slip.sss_contribution).toBe(1_750);
    expect(slip.philhealth_contrib).toBe(2_500);
    expect(slip.pagibig_contrib).toBe(200);
    expect(slip.breakdown.deMinimisExemptAmount).toBe(3_333.33);
    // Taxable = (120,000 + 3,333.33) - 3,333.33 - 1,750 - 2,500 - 200 = 115,550
    expect(slip.breakdown.taxableIncome).toBe(115_550);
    // BIR TRAIN: 8,541.80 + (115,550 - 66,667) * 0.25 = 20,762.55
    expect(slip.withholding_tax).toBe(20_762.55);
  });

  it("scales semi-monthly cutoff (1st-15th) basic pay, statutory caps, and BIR TRAIN brackets by 0.5", () => {
    const slip = computeEmployeeDemoPayslip({
      monthlyBaseSalary: 40_000,
      payFrequency: "semi_monthly",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-01",
      workDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      attendanceLogs: [
        {
          date: "2026-12-01",
          clock_in: "2026-12-01T00:00:00Z",
          clock_out: "2026-12-01T09:00:00Z",
        },
      ],
      approvedLeaves: [],
      simulateFullMonth: true,
    });

    expect(slip.basic_pay).toBe(20_000);
    // SSS MSC capped at 35k -> 1,750/mo -> 875/cutoff
    expect(slip.sss_contribution).toBe(875);
    // PhilHealth 2.5% of 40k = 1,000/mo -> 500/cutoff
    expect(slip.philhealth_contrib).toBe(500);
    // Pag-IBIG 200/mo -> 100/cutoff
    expect(slip.pagibig_contrib).toBe(100);
    // Taxable = 20,000 - 1,475 = 18,525 (monthly eq 37,050)
    // Monthly tax = 1,875 + (37,050 - 33,333)*0.20 = 2,618.40 -> cutoff = 1,309.20
    expect(slip.withholding_tax).toBe(1_309.2);
  });

  it("computes graveyard shift (20:00-05:00) NSD, Regular OT (1.25x), RDOT (1.30x/1.69x), and counts approved paid VL/SL as non-absent", () => {
    // 22,000/mo -> dailyRate = 1,000 -> hourlyRate = 125
    const slip = computeEmployeeDemoPayslip({
      monthlyBaseSalary: 22_000,
      payFrequency: "monthly",
      periodStart: "2026-12-01", // Tue (worked 20:00-05:00 + 2h Regular OT 05:00-07:00)
      periodEnd: "2026-12-05",   // Wed-Fri covered by approved VL/SL, Sat RDOT 9h (08:00-17:00? 9h = 08:00-17:00 is 9h!)
      shiftStart: "20:00",
      shiftEnd: "05:00",
      workDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      attendanceLogs: [
        {
          date: "2026-12-01",
          clock_in: "2026-12-01T12:15:00Z", // 20:15 PHT (15m late)
          clock_out: "2026-12-01T23:00:00Z", // 07:00 PHT (+2h OT past 05:00)
          late_minutes: 15,
          night_diff_minutes: 420, // 22:00-05:00 = 7h
          total_lunch_minutes: 60,
        },
      ],
      approvedLeaves: [
        {
          start_date: "2026-12-02",
          end_date: "2026-12-04",
          status: "approved",
          leave_type: "vacation",
        },
      ],
      approvedOvertimes: [
        {
          work_date: "2026-12-05",
          start_time: "08:00",
          end_time: "17:00", // 9h on rest day -> 8h @ 1.30x + 1h @ 1.69x
          overtime_type: "rdot",
        },
      ],
    });

    // Approved VL covers Wed-Fri -> 0 unexcused absences
    expect(slip.breakdown.unexcusedAbsentDays).toBe(0);
    expect(slip.breakdown.absenceDeduction).toBe(0);
    expect(slip.breakdown.totalLateMinutes).toBe(15);
    expect(slip.breakdown.lateDeduction).toBe(31.25);

    // Regular OT: 15m late offsets 15m of post-shift time -> 105m (1.75h) net OT past 8h
    // 1.75h * 125 * 1.25 = 273.44
    expect(slip.breakdown.regularOtMinutes).toBe(105);
    expect(slip.breakdown.regularOtPay).toBe(273.44);

    // RDOT: 8h * 125 * 1.30 (1300) + 1h * 125 * 1.69 (211.25) = 1511.25
    expect(slip.breakdown.rdotRegularMinutes).toBe(480);
    expect(slip.breakdown.rdotExcessMinutes).toBe(60);
    expect(slip.breakdown.rdotPay).toBe(1511.25);
    expect(slip.overtime_pay).toBe(1784.69);

    // NSD: 7h * 125 * 0.10 = 87.50
    expect(slip.breakdown.nightDiffHours).toBe(7);
    expect(slip.breakdown.nightDiffPay).toBe(87.5);
  });

  it("strictly pro-rates basic pay, allowances, and statutory deductions on a 1-day period by default", () => {
    const slip = computeEmployeeDemoPayslip({
      monthlyBaseSalary: 120_000,
      payFrequency: "monthly",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-01",
      workDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      attendanceLogs: [
        {
          date: "2026-12-01",
          clock_in: "2026-12-01T00:00:00Z",
          clock_out: "2026-12-01T09:00:00Z",
        },
      ],
      approvedLeaves: [],
      contractAllowances: [{ label: "Rice Subsidy", amount: 2_200 }],
    });

    // 1 working day / 22 = 1/22
    expect(slip.basic_pay).toBe(5_454.55);
    expect(slip.allowances).toBe(100);
    // Statutory deductions scaled by 1/22: SSS 1,750/22=79.55, PhilHealth 2,500/22=113.64, Pag-IBIG 200/22=9.09
    expect(slip.sss_contribution).toBe(79.55);
    expect(slip.philhealth_contrib).toBe(113.64);
    expect(slip.pagibig_contrib).toBe(9.09);
    expect(slip.remarks).toContain("Pro-Rated Period Computation (1 working day(s))");
    expect(slip.net_pay).toBeLessThan(6_000);
  });

  it("returns ₱0.00 net pay on a 1-day period when the employee is absent", () => {
    const slip = computeEmployeeDemoPayslip({
      monthlyBaseSalary: 120_000,
      payFrequency: "monthly",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-01",
      workDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      attendanceLogs: [],
      approvedLeaves: [],
    });

    expect(slip.breakdown.unexcusedAbsentDays).toBe(1);
    expect(slip.net_pay).toBe(0);
    expect(slip.remarks).toContain("Pro-Rated Period Computation (1 working day(s))");
  });

  it("strictly pro-rates a 5-working-day period (5/22) by default", () => {
    const slip = computeEmployeeDemoPayslip({
      monthlyBaseSalary: 22_000,
      payFrequency: "semi_monthly",
      periodStart: "2026-12-01", // Tue
      periodEnd: "2026-12-07",   // Mon -> 5 weekdays (Tue, Wed, Thu, Fri, Mon)
      workDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      attendanceLogs: [
        { date: "2026-12-01", clock_in: "2026-12-01T00:00:00Z", clock_out: "2026-12-01T09:00:00Z" },
        { date: "2026-12-02", clock_in: "2026-12-02T00:00:00Z", clock_out: "2026-12-02T09:00:00Z" },
        { date: "2026-12-03", clock_in: "2026-12-03T00:00:00Z", clock_out: "2026-12-03T09:00:00Z" },
        { date: "2026-12-04", clock_in: "2026-12-04T00:00:00Z", clock_out: "2026-12-04T09:00:00Z" },
        { date: "2026-12-07", clock_in: "2026-12-07T00:00:00Z", clock_out: "2026-12-07T09:00:00Z" },
      ],
      approvedLeaves: [],
    });

    expect(slip.basic_pay).toBe(5_000);
    expect(slip.breakdown.unexcusedAbsentDays).toBe(0);
    expect(slip.remarks).toContain("Pro-Rated Period Computation (5 working day(s))");
  });
});

describe("Phase 3 DOLE Payroll Engine — 8 Multipliers, Divisors, Rate-Aware NSD & Holiday Rules", () => {
  const ph = (iso: string) => new Date(`${iso}+08:00`).toISOString();

  it("verifies all 8 DOLE day-type multipliers (regular & OT) on daily-paid segments", () => {
    expect(DOLE_DAY_TYPE_MULTIPLIERS).toEqual({
      REGULAR: { regular: 1.0, ot: 1.25 },
      REST_DAY: { regular: 1.3, ot: 1.69 },
      SPECIAL_NON_WORKING: { regular: 1.3, ot: 1.69 },
      SPECIAL_NON_WORKING_REST_DAY: { regular: 1.5, ot: 1.95 },
      REGULAR_HOLIDAY: { regular: 2.0, ot: 2.6 },
      REGULAR_HOLIDAY_REST_DAY: { regular: 2.6, ot: 3.38 },
      DOUBLE_HOLIDAY: { regular: 3.0, ot: 3.9 },
      DOUBLE_HOLIDAY_REST_DAY: { regular: 3.9, ot: 5.07 },
    });

    // Daily rate = ₱800 (₱100/hr, expected_work_mins = 480); 8h regular + 1h approved OT on DOUBLE_HOLIDAY_REST_DAY
    const res = computeDoleAttendancePayroll({
      payBasis: "daily",
      dailyRate: 800,
      expectedWorkMins: 480,
      periodStart: "2026-04-09",
      periodEnd: "2026-04-09",
      segments: [
        {
          segment_date: "2026-04-09",
          day_type: "DOUBLE_HOLIDAY_REST_DAY",
          regular_mins: 480,
          approved_ot_mins: 60,
          unapproved_ot_mins: 0,
          nsd_regular_mins: 0,
          nsd_approved_ot_mins: 0,
          nsd_unapproved_ot_mins: 0,
        },
      ],
    });

    // Regular = 800 * 3.90 = 3,120.00; OT = 100 * 5.07 = 507.00
    expect(res.regularWorkedPay).toBe(3_120);
    expect(res.approvedOtPay).toBe(507);
  });

  it("verifies monthly-paid incremental add-ons across 365, 313/261, and 309/257 (incl. DOUBLE_HOLIDAY_REST_DAY +2.90x)", () => {
    // 365
    expect(getMonthlyIncrementalMultiplier("REST_DAY", 365)).toBe(0.3);
    expect(getMonthlyIncrementalMultiplier("SPECIAL_NON_WORKING", 365)).toBe(0.3);
    expect(getMonthlyIncrementalMultiplier("SPECIAL_NON_WORKING_REST_DAY", 365)).toBe(0.5);
    expect(getMonthlyIncrementalMultiplier("REGULAR_HOLIDAY", 365)).toBe(1.0);
    expect(getMonthlyIncrementalMultiplier("REGULAR_HOLIDAY_REST_DAY", 365)).toBe(1.6);
    expect(getMonthlyIncrementalMultiplier("DOUBLE_HOLIDAY", 365)).toBe(2.0);
    expect(getMonthlyIncrementalMultiplier("DOUBLE_HOLIDAY_REST_DAY", 365)).toBe(2.9);

    // 313 & 261
    for (const div of [313, 261] as const) {
      expect(getMonthlyIncrementalMultiplier("REST_DAY", div)).toBe(1.3);
      expect(getMonthlyIncrementalMultiplier("SPECIAL_NON_WORKING", div)).toBe(0.3);
      expect(getMonthlyIncrementalMultiplier("SPECIAL_NON_WORKING_REST_DAY", div)).toBe(1.5);
      expect(getMonthlyIncrementalMultiplier("REGULAR_HOLIDAY", div)).toBe(1.0);
      expect(getMonthlyIncrementalMultiplier("REGULAR_HOLIDAY_REST_DAY", div)).toBe(1.6);
      expect(getMonthlyIncrementalMultiplier("DOUBLE_HOLIDAY", div)).toBe(2.0);
      expect(getMonthlyIncrementalMultiplier("DOUBLE_HOLIDAY_REST_DAY", div)).toBe(2.9);
    }

    // 309 & 257: Special Non-Working workday adds full +1.30x
    for (const div of [309, 257] as const) {
      expect(getMonthlyIncrementalMultiplier("SPECIAL_NON_WORKING", div)).toBe(1.3);
      expect(getMonthlyIncrementalMultiplier("REST_DAY", div)).toBe(1.3);
      expect(getMonthlyIncrementalMultiplier("DOUBLE_HOLIDAY_REST_DAY", div)).toBe(2.9);
    }

    // Monthly rate = ₱26,100, divisor = 261 -> daily_rate = (26,100 * 12) / 261 = ₱1,200
    const res = computeDoleAttendancePayroll({
      payBasis: "monthly",
      monthlyRate: 26_100,
      monthlyDivisor: 261,
      periodStart: "2026-04-09",
      periodEnd: "2026-04-09",
      segments: [
        {
          segment_date: "2026-04-09",
          day_type: "DOUBLE_HOLIDAY_REST_DAY",
          regular_mins: 480,
          approved_ot_mins: 0,
          unapproved_ot_mins: 0,
          nsd_regular_mins: 0,
          nsd_approved_ot_mins: 0,
          nsd_unapproved_ot_mins: 0,
        },
      ],
    });
    expect(res.dailyRate).toBe(1_200);
    // +2.90 * 1,200 = ₱3,480.00 incremental add-on
    expect(res.regularWorkedPay).toBe(3_480);
  });

  it("schedule-based 30m late arrival + 30m unapproved post-shift stay has zero double deduction and zero unauthorized OT pay", () => {
    const clockOut = evaluateClockOut({
      log: {
        clock_in: ph("2026-12-09T09:30:00"),
        effective_work_start: ph("2026-12-09T09:30:00"),
        expected_start: ph("2026-12-09T09:00:00"),
        expected_end: ph("2026-12-09T18:00:00"),
        expected_work_mins: 480,
        expected_lunch_mins: 60,
        late_minutes: 30,
        shift_kind: "scheduled",
      },
      breaks: [
        {
          break_type: "lunch",
          started_at: ph("2026-12-09T12:00:00"),
          ended_at: ph("2026-12-09T13:00:00"),
        },
      ],
      clockOut: ph("2026-12-09T18:30:00"),
    });

    // Monthly ₱26,100 @ 261 -> daily ₱1,200 -> per-min ₱2.50 (₱150/hr)
    const dole = computeDoleAttendancePayroll({
      payBasis: "monthly",
      monthlyRate: 26_100,
      monthlyDivisor: 261,
      expectedWorkMins: 480,
      periodStart: "2026-12-09",
      periodEnd: "2026-12-09",
      segments: clockOut.segments,
      unworkedMinutes: { lateMins: 30 },
    });

    expect(clockOut.regularMins).toBe(450);
    expect(clockOut.unapprovedOtMins).toBe(30);
    expect(clockOut.flags).toContain("UNAPPROVED_OT");
    // Deducts ONLY the 30 late minutes (30 * ₱2.50 = ₱75.00), leaving ₱1,125 (= 450 * ₱2.50) for the day
    expect(dole.lateDeduction).toBe(75);
    expect(dole.approvedOtPay).toBe(0);
    expect(dole.unapprovedOtMins).toBe(30);
  });

  it("cross-midnight shift (22:00–07:00, Regular -> Regular Holiday) with Date-2 lunch computes rate-aware NSD on both dates", () => {
    const holidays = [{ date: "2026-05-01", category: "regular" as const, name: "Labor Day" }];
    const clockOut = evaluateClockOut({
      log: {
        clock_in: ph("2026-04-30T22:00:00"),
        effective_work_start: ph("2026-04-30T22:00:00"),
        expected_start: ph("2026-04-30T22:00:00"),
        expected_end: ph("2026-05-01T07:00:00"),
        expected_work_mins: 480,
        expected_lunch_mins: 60,
        shift_kind: "scheduled",
      },
      breaks: [
        {
          break_type: "lunch",
          started_at: ph("2026-05-01T02:00:00"),
          ended_at: ph("2026-05-01T03:00:00"),
        },
      ],
      clockOut: ph("2026-05-01T07:00:00"),
      holidays,
    });

    // Daily-paid ₱800/day -> ₱100/hr
    const daily = computeDoleAttendancePayroll({
      payBasis: "daily",
      dailyRate: 800,
      expectedWorkMins: 480,
      periodStart: "2026-04-30",
      periodEnd: "2026-05-01",
      segments: clockOut.segments,
      holidays,
    });

    // Date 1 (REGULAR): 2h * ₱100 * 1.00 = ₱200 regular; 2h * ₱100 * 1.00 * 0.10 = ₱20 NSD
    // Date 2 (REGULAR_HOLIDAY): 6h * ₱100 * 2.00 = ₱1,200 regular; 5h * ₱100 * 2.00 * 0.10 = ₱100 NSD
    expect(daily.regularWorkedPay).toBe(1_400);
    expect(daily.nsdRegularPay).toBe(120);
    expect(daily.totalNsdPay).toBe(120);
  });

  it("supports 4x10 compressed workweek (600m expected_work_mins) with exact Art. 113 per-minute deductions and 0 OT", () => {
    const rate = computePerMinuteRate({
      payBasis: "daily",
      dailyRate: 1_200,
      expectedWorkMins: 600,
    });
    expect(rate.perMinuteRate).toBe(2); // ₱1,200 / 600m = ₱2.00/min (₱120/hr)
    expect(rate.hourlyRate).toBe(120);

    // Monthly ₱26,100 @ 261 -> daily ₱1,200 -> 600m schedule -> ₱2.00/min
    // Unworked: 10m late + 15m undertime + 20m overlunch + 5m overbreak = 50m -> ₱100.00 exact Art. 113 deduction
    const dole = computeDoleAttendancePayroll({
      payBasis: "monthly",
      monthlyRate: 26_100,
      monthlyDivisor: 261,
      expectedWorkMins: 600,
      periodStart: "2026-12-09",
      periodEnd: "2026-12-09",
      segments: [
        {
          segment_date: "2026-12-09",
          day_type: "REGULAR",
          regular_mins: 550,
          approved_ot_mins: 0,
          unapproved_ot_mins: 0,
          nsd_regular_mins: 0,
          nsd_approved_ot_mins: 0,
          nsd_unapproved_ot_mins: 0,
        },
      ],
      unworkedMinutes: {
        lateMins: 10,
        undertimeMins: 15,
        overlunchMins: 20,
        overbreakMins: 5,
      },
    });

    expect(dole.approvedOtMins).toBe(0);
    expect(dole.approvedOtPay).toBe(0);
    expect(dole.totalUnworkedMins).toBe(50);
    expect(dole.totalUnworkedMinuteDeduction).toBe(100);
  });

  it("distinguishes PAID_LEAVE vs ABSENT_UNPAID on preceding workday, handles two successive regular holidays, and adds +1.00x on unworked Double Holiday for monthly-paid", () => {
    // 2026-04-01 (Wed, regular workday), 2026-04-02 (Maundy Thursday), 2026-04-03 (Good Friday)
    const holyWeek = [
      { date: "2026-04-02", category: "regular" as const, name: "Maundy Thursday" },
      { date: "2026-04-03", category: "regular" as const, name: "Good Friday" },
    ];

    // Case 1: PAID_LEAVE on Wednesday -> eligible for BOTH unworked holidays
    const paidLeaveCase = evaluateUnworkedRegularHolidays({
      periodStart: "2026-04-01",
      periodEnd: "2026-04-03",
      payBasis: "monthly",
      monthlyDivisor: 261,
      dailyRate: 1_000,
      holidays: holyWeek,
      workedDates: new Set(),
      paidLeaveDates: new Set(["2026-04-01"]),
    });
    expect(paidLeaveCase.decisions.map((d) => d.eligible)).toEqual([true, true]);
    expect(paidLeaveCase.totalForfeitureDeduction).toBe(0);

    // Case 2: ABSENT_UNPAID on Wednesday & neither holiday worked -> forfeits BOTH
    const absentBothCase = evaluateUnworkedRegularHolidays({
      periodStart: "2026-04-01",
      periodEnd: "2026-04-03",
      payBasis: "monthly",
      monthlyDivisor: 261,
      dailyRate: 1_000,
      holidays: holyWeek,
      workedDates: new Set(),
      paidLeaveDates: new Set(),
    });
    expect(absentBothCase.decisions.map((d) => d.eligible)).toEqual([false, false]);
    expect(absentBothCase.totalForfeitureDeduction).toBe(2_000);

    // Case 3: ABSENT_UNPAID on Wednesday, but employee WORKS Maundy Thursday -> restores eligibility for unworked Good Friday!
    const workedFirstCase = evaluateUnworkedRegularHolidays({
      periodStart: "2026-04-01",
      periodEnd: "2026-04-03",
      payBasis: "monthly",
      monthlyDivisor: 261,
      dailyRate: 1_000,
      holidays: holyWeek,
      workedDates: new Set(["2026-04-02"]),
      paidLeaveDates: new Set(),
    });
    expect(workedFirstCase.decisions[0]).toMatchObject({
      date: "2026-04-02",
      worked: true,
      eligible: true,
    });
    expect(workedFirstCase.decisions[1]).toMatchObject({
      date: "2026-04-03",
      worked: false,
      eligible: true,
      governingState: "WORKED_PRECEDING_HOLIDAY",
      forfeitureDeduction: 0,
    });
    expect(workedFirstCase.totalForfeitureDeduction).toBe(0);

    // Case 4: Eligible unworked Double Regular Holiday adds +1.00x for monthly-paid (and +2.00x for daily-paid)
    const doubleHol = [
      { date: "2026-04-09", category: "regular" as const, name: "Araw ng Kagitingan" },
      { date: "2026-04-09", category: "regular" as const, name: "Maundy Thursday" },
    ];
    const monthlyDouble = evaluateUnworkedRegularHolidays({
      periodStart: "2026-04-09",
      periodEnd: "2026-04-09",
      payBasis: "monthly",
      monthlyDivisor: 261,
      dailyRate: 1_200,
      holidays: doubleHol,
      workedDates: new Set(["2026-04-08"]),
      paidLeaveDates: new Set(),
    });
    expect(monthlyDouble.totalIncrementalHolidayPay).toBe(1_200); // +1.00x add-on on top of monthly base

    const dailyDouble = evaluateUnworkedRegularHolidays({
      periodStart: "2026-04-09",
      periodEnd: "2026-04-09",
      payBasis: "daily",
      dailyRate: 1_200,
      holidays: doubleHol,
      workedDates: new Set(["2026-04-08"]),
      paidLeaveDates: new Set(),
    });
    expect(dailyDouble.totalIncrementalHolidayPay).toBe(2_400); // 2.00x total pay for daily-paid
  });
});

describe("Payroll Audit Regression Suite — Fallback, Tax Base, Semi-Monthly, Short-Cutoff & Lookback", () => {
  it("1. falls back cleanly to attendanceLogs + approvedOvertimes when segments are absent even with holidays and monthlyDivisor set", () => {
    const slip = computeEmployeeDemoPayslip({
      monthlyBaseSalary: 26_100, // divisor 261 -> dailyRate = 1,200 -> hourlyRate = 150
      payBasis: "monthly",
      monthlyDivisor: 261,
      payFrequency: "monthly",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-01",
      shiftStart: "20:00",
      shiftEnd: "05:00",
      workDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      holidays: [{ date: "2026-12-25", category: "regular", name: "Christmas Day" }],
      daySegments: [],
      attendanceLogs: [
        {
          date: "2026-12-01",
          clock_in: "2026-12-01T12:00:00Z", // 20:00 PHT
          clock_out: "2026-12-01T23:00:00Z", // 07:00 PHT (+2h OT)
          night_diff_minutes: 420, // 7h NSD
          total_lunch_minutes: 60,
        },
      ],
      approvedLeaves: [],
    });

    // Must NOT zero out OT or NSD when daySegments is empty
    expect(slip.breakdown.regularOtMinutes).toBe(120);
    expect(slip.breakdown.regularOtPay).toBe(375); // 2h * 150 * 1.25
    expect(slip.breakdown.nightDiffHours).toBe(7);
    expect(slip.breakdown.nightDiffPay).toBe(105); // 7h * 150 * 0.10
    expect(slip.basic_pay).toBe(1_200);
  });

  it("2. excludes absence, late, undertime, overbreak, and overlunch deductions from BIR TRAIN taxableIncome", () => {
    // 60,000/mo on semi-monthly cutoff (15 calendar days: 2026-12-01 to 2026-12-15 -> exact 0.5x = 30,000)
    // dailyRate = 60,000 / 22 = 2,727.2727...; perMinuteRate = dailyRate / 480
    const slip = computeEmployeeDemoPayslip({
      monthlyBaseSalary: 60_000,
      payFrequency: "semi_monthly",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-15",
      workDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      attendanceLogs: [
        // Worked 10 of 11 weekdays (absent on 2026-12-15), with 30m late, 15m overbreak, 10m overlunch on Dec 1
        {
          date: "2026-12-01",
          clock_in: "2026-12-01T00:30:00Z",
          clock_out: "2026-12-01T09:00:00Z",
          late_minutes: 30,
          overbreak_minutes: 15,
          overlunch_minutes: 10,
        },
        { date: "2026-12-02", clock_in: "2026-12-02T00:00:00Z", clock_out: "2026-12-02T09:00:00Z" },
        { date: "2026-12-03", clock_in: "2026-12-03T00:00:00Z", clock_out: "2026-12-03T09:00:00Z" },
        { date: "2026-12-04", clock_in: "2026-12-04T00:00:00Z", clock_out: "2026-12-04T09:00:00Z" },
        { date: "2026-12-07", clock_in: "2026-12-07T00:00:00Z", clock_out: "2026-12-07T09:00:00Z" },
        { date: "2026-12-08", clock_in: "2026-12-08T00:00:00Z", clock_out: "2026-12-08T09:00:00Z" },
        { date: "2026-12-09", clock_in: "2026-12-09T00:00:00Z", clock_out: "2026-12-09T09:00:00Z" },
        { date: "2026-12-10", clock_in: "2026-12-10T00:00:00Z", clock_out: "2026-12-10T09:00:00Z" },
        { date: "2026-12-11", clock_in: "2026-12-11T00:00:00Z", clock_out: "2026-12-11T09:00:00Z" },
        { date: "2026-12-14", clock_in: "2026-12-14T00:00:00Z", clock_out: "2026-12-14T09:00:00Z" },
      ],
      approvedLeaves: [],
      approvedUndertimes: [
        {
          work_date: "2026-12-02",
          undertime_type: "early_out",
          scheduled_out: "17:00",
          requested_out: "16:00",
          undertime_minutes: 60,
          deduction_mode: "payroll_deduction",
          status: "approved",
        },
      ],
    });

    const expectedUnworked =
      slip.breakdown.absenceDeduction +
      slip.breakdown.lateDeduction +
      slip.breakdown.undertimeDeduction +
      slip.breakdown.overbreakDeduction +
      (slip.breakdown.overlunchDeduction ?? 0);

    expect(expectedUnworked).toBeGreaterThan(0);
    const expectedTaxable =
      Math.round(
        (slip.gross_pay -
          expectedUnworked -
          slip.sss_contribution -
          slip.philhealth_contrib -
          slip.pagibig_contrib) *
          100
      ) / 100;
    expect(slip.breakdown.taxableIncome).toBe(expectedTaxable);
  });

  it("3. pays exact 50% of monthly salary and 0.50x statutory scale on a 12-working-day semi-monthly cutoff (not 54.55%)", () => {
    // 2026-12-16 (Wed) to 2026-12-31 (Thu) = 16 calendar days, 12 weekdays (Mon-Fri)
    const weekdays = [
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
      "2026-12-25",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
    ];
    const slip = computeEmployeeDemoPayslip({
      monthlyBaseSalary: 40_000,
      payFrequency: "semi_monthly",
      periodStart: "2026-12-16",
      periodEnd: "2026-12-31",
      workDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      attendanceLogs: weekdays.map((d) => ({
        date: d,
        clock_in: `${d}T00:00:00Z`,
        clock_out: `${d}T09:00:00Z`,
      })),
      approvedLeaves: [],
    });

    expect(slip.basic_pay).toBe(20_000); // exact 50%, not 21,818.18 (12/22)
    expect(slip.sss_contribution).toBe(875); // exact 0.5x of 1,750
    expect(slip.philhealth_contrib).toBe(500); // exact 0.5x of 1,000
    expect(slip.pagibig_contrib).toBe(100); // exact 0.5x of 200
  });

  it("4. enforces zero-work guardrail on 1-day custom cutoff (Nov 24 – Nov 24) with 1 absence", () => {
    const slip = computeEmployeeDemoPayslip({
      monthlyBaseSalary: 44_000,
      payFrequency: "semi_monthly",
      periodStart: "2026-11-24",
      periodEnd: "2026-11-24",
      workDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      attendanceLogs: [],
      approvedLeaves: [],
      contractAllowances: [{ label: "Rice Subsidy", amount: 2_000 }],
    });

    expect(slip.breakdown.unexcusedAbsentDays).toBe(1);
    expect(slip.allowances).toBe(0);
    expect(slip.sss_contribution).toBe(0);
    expect(slip.philhealth_contrib).toBe(0);
    expect(slip.pagibig_contrib).toBe(0);
    expect(slip.withholding_tax).toBe(0);
    expect(slip.total_deductions).toBe(0);
    expect(slip.net_pay).toBe(0);
  });

  it("5. preserves unworked regular holiday on period_start when prior workday in 14-day lookback window was WORKED", () => {
    // 2026-06-12 (Fri) is Independence Day (regular holiday) and is period_start;
    // employee worked 2026-06-11 (Thu) which is in the 14-day lookback window.
    const slip = computeEmployeeDemoPayslip({
      monthlyBaseSalary: 26_100,
      payBasis: "monthly",
      monthlyDivisor: 261,
      payFrequency: "semi_monthly",
      periodStart: "2026-06-12",
      periodEnd: "2026-06-26",
      workDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      holidays: [{ date: "2026-06-12", category: "regular", name: "Independence Day" }],
      attendanceLogs: [
        // Lookback log from prior cutoff (Thu Jun 11)
        {
          date: "2026-06-11",
          clock_in: "2026-06-11T00:00:00Z",
          clock_out: "2026-06-11T09:00:00Z",
          late_minutes: 30, // lookback late must NOT be deducted in current period
        },
      ],
      approvedLeaves: [],
    });

    expect(slip.breakdown.holidayForfeitureDeduction).toBe(0);
    // Lookback log's 30m late must not leak into current period deductions
    expect(slip.breakdown.totalLateMinutes).toBe(0);
  });

  it("6. enforces 2026 statutory caps for ₱120,000/mo employee (SSS ₱1,750, PhilHealth ₱2,500, Pag-IBIG ₱200) and 1% Pag-IBIG tier at ≤₱1,500", () => {
    const highEarner = computeEmployeeDemoPayslip({
      monthlyBaseSalary: 120_000,
      payFrequency: "monthly",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      workDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      attendanceLogs: [],
      approvedLeaves: [],
      simulateFullMonth: true,
    });

    expect(highEarner.sss_contribution).toBe(1_750);
    expect(highEarner.philhealth_contrib).toBe(2_500);
    expect(highEarner.pagibig_contrib).toBe(200);

    const lowEarner = computeEmployeeDemoPayslip({
      monthlyBaseSalary: 1_500,
      payFrequency: "monthly",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      workDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      attendanceLogs: [],
      approvedLeaves: [],
      simulateFullMonth: true,
    });

    // SSS MSC floor ₱5,000 * 5% = ₱250; PhilHealth floor ₱10,000 * 2.5% = ₱250; Pag-IBIG 1% of ₱1,500 = ₱15
    expect(lowEarner.sss_contribution).toBe(250);
    expect(lowEarner.philhealth_contrib).toBe(250);
    expect(lowEarner.pagibig_contrib).toBe(15);
  });
});
