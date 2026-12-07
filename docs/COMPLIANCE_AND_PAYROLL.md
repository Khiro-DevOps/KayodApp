# Philippine Compliance & Payroll Specification — Kayod

> **Canonical Implementation:** `lib/payroll-calculator.ts`, `lib/job-offer-contract-pdf.ts`, `lib/offboarding-calculations.ts`, `lib/signature-validation.ts`

---

## 1. Philippine Statutory Payroll (`lib/payroll-calculator.ts`)

All timestamps are normalized to **Philippine Time (`Asia/Manila`, UTC+8)** (`PHT_OFFSET_MS = 8 * 60 * 60 * 1000`).

### 1.1 Rates & Pro-Rata Computation
- **Daily Rate:** `monthlyBaseSalary / 22`
- **Hourly Rate:** `dailyRate / 8` (minute rate = `dailyRate / 480`)
- **Pay Frequency:** Supports `monthly` (`freqDivisor = 1`) and `semi_monthly` / `biweekly` (`freqDivisor = 2`).
- **Pro-Rata Scaling:** Counts scheduled workdays (`workDays`, default `Mon–Fri`) between `periodStart` and `periodEnd`, respecting mid-cutoff `startDate` / `hireDate`. When `simulateFullMonth` is `false` (default), `compScaleFactor = Math.min(1, effectiveWorkingDays / 22)`.

### 1.2 Overtime, RDOT & Night Shift Differential (Labor Code Art. 83–87)
| Component | Rule in `computeEmployeeDemoPayslip()` | Multiplier |
| :--- | :--- | :--- |
| **Regular Overtime (OT)** | Non-RDOT days where `clockOut - shiftEnd >= 30 mins` and `netWorkedMinutes > 480`; capped at `120 mins/day` auto-eligible | `hourlyRate × 1.25` |
| **Rest Day / Special OT (RDOT)** | Approved `overtime_type === "rdot"` grouped per `work_date`: first 8 hours (`<= 480m`) | `hourlyRate × 1.30` |
| **RDOT Excess (>8h)** | Approved RDOT minutes beyond `480m` on the same `work_date` | `hourlyRate × 1.69` |
| **Night Shift Differential (NSD)** | Work between **22:00 and 06:00 PHT** (`computeNsdMinutes()`) | `hourlyRate × 0.10` (base); `1.25 × 0.10` on regular OT NSD; `1.30 × 0.10` on RDOT NSD |

### 1.3 Attendance Deductions & Incentives
- **Tardiness (Late):** Beyond 5-minute grace (`diffLate > 5`), capped at `480 mins/day` → `(totalLateMinutes / 60) * hourlyRate`.
- **Undertime:** Approved `undertime_requests` with `deduction_mode === "payroll_deduction"` → `(dailyRate / 480) * totalApprovedUndertimeMinutes` (requests using `leave_offset` do not deduct pay).
- **Overbreak:** Lunch > 60m or short breaks > 30m → `(totalOverbreakMinutes / 60) * hourlyRate`.
- **Unexcused Absences:** Scheduled workdays without attendance log, approved leave, or half-day undertime → `unexcusedAbsentDays * dailyRate`.
- **Attendance Incentive:** Awarded only if `totalLateMinutes === 0 && unexcusedAbsentDays === 0`; otherwise forfeited.

### 1.4 De Minimis Tax-Exempt Allowances (`computeDeMinimisMonthlyExempt`)
Monthly tax-exempt ceilings matched by allowance label:
- **Rice Subsidy:** up to `₱2,000.00 / mo`
- **Clothing / Uniform:** up to `₱500.00 / mo`
- **Laundry:** up to `₱300.00 / mo`
- **Medical:** up to `₱833.33 / mo`
- **Meal / General De Minimis:** up to `₱2,000.00 / mo`

### 1.5 Statutory Contributions (2025/2026 Schedules)
Scaled by `statutoryScale` (`1 / freqDivisor` in full-month simulation, or `periodProRataFactor`):
1. **SSS (Employee Share):**
   - Monthly Salary Credit (MSC) rounded to nearest ₱500, clamped to **`₱5,000 – ₱35,000`**.
   - `monthlySss = monthlyMsc * 0.05` (**5% EE share**, ₱250–₱1,750/mo).
2. **PhilHealth (Employee Share):**
   - **5% total / 2.5% EE share** of `monthlyBaseSalary`, clamped to **`₱250.00/mo` floor** (₱10k salary) and **`₱2,500.00/mo` ceiling** (₱100k salary).
3. **Pag-IBIG / HDMF (Employee Share):**
   - **2% EE share** of `monthlyBaseSalary`, capped at **`₱200.00/mo`** (₱100/cutoff on semi-monthly).

### 1.6 BIR TRAIN Law Withholding Tax (`computeMonthlyBirTrainTax`)
`taxableIncome = max(0, grossPay - deMinimisExemptAmount - sss - philhealth - pagibig)`  
Normalized to monthly equivalent (`taxableIncome / statutoryScale`), evaluated against TRAIN brackets, and scaled back by `statutoryScale`:

| Monthly Taxable Income | Base Tax | Marginal Rate on Excess |
| :--- | :--- | :--- |
| `<= ₱20,833.33` | `₱0.00` | `0%` |
| `₱20,833.34 – ₱33,332.99` | `₱0.00` | `15%` over `₱20,833.33` |
| `₱33,333.00 – ₱66,666.99` | `₱1,875.00` | `20%` over `₱33,333.00` |
| `₱66,667.00 – ₱166,666.99` | `₱8,541.80` | `25%` over `₱66,667.00` |
| `₱166,667.00 – ₱666,666.99` | `₱33,541.80` | `30%` over `₱166,667.00` |
| `>= ₱666,667.00` | `₱183,541.80` | `35%` over `₱666,667.00` |

---

## 2. Philippine Labor Code Contracts (`lib/job-offer-contract-pdf.ts`)

Contracts are rendered natively via `pdf-lib` merging Tier 1 (`tenants.company_policies`) and Tier 2 (`job_postings.role_policies` + `DEFAULT_ROLE_CLAUSE_LIBRARY`) into a 7-section Philippine employment contract covering:
1. **Probationary & Regularization KPIs (Art. 296 [281]):** Max 180 calendar days; 3rd/5th-month evaluations.
2. **Floor Operations, Equipment & Shifting Schedule (Art. 83–87):** 8h/day, 1h unpaid meal break, 2×15m paid breaks, OT/NSD premiums.
3. **Compensation & Statutory Benefits:** Base salary, itemized allowances/incentives, 13th-month pay (P.D. 851), SSS/PhilHealth/Pag-IBIG.
4. **Leave & Attendance Policies:** Art. 95 SIL, geofenced attendance.
5. **Confidentiality, IP & Data Privacy (R.A. 8293 & R.A. 10173):** Employer IP ownership and strict confidentiality.
6. **Code of Conduct & Due Process (Art. 297 [282], R.A. 7877, R.A. 11313):** Twin-notice NTE/Decision due process.
7. **Dual E-Signature & RA 8792 Attestation:** Candidate PNG canvas signature (`validateSignatureBytes()`, min 1,800 bytes, max 512 KB, min 100×40 px) + HR countersignature + SHA-256 PDF hash.

---

## 3. Offboarding & Final Pay (`lib/offboarding-calculations.ts`)

- **Notice Period (Art. 300 [285]):** 30-day notice for voluntary resignation.
- **Final Pay Formula:**
  `net_final_pay = unpaid_salary + prorated_13th_month (ytd_basic_earned / 12) + sil_conversion_amount (unusedSilDays * dailyRate) - deductions_amount`
- **4-Department Clearance:** `Supervisor / Operations`, `IT & Company Assets`, `Finance & Payroll`, `HR Admin`.

---

## 4. Data Privacy Act of 2012 (RA 10173)

- **PII Stripping:** Candidate names, emails, phones, and addresses are stripped before Gemini AI match scoring (`lib/matching.ts`).
- **Tenant Isolation:** PostgreSQL RLS prevents cross-tenant data leakage.
- **Private Storage:** `job-offer-contracts`, `incident-reports`, and `offboarding-documents` are private buckets (`public: false`) accessed via short-lived signed URLs.
