import * as dotenv from "dotenv";
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";

dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

import {
  DEFAULT_CLEARANCE_ITEMS,
  addCalendarDays,
  calculateDoleFinalPayDueDate,
  getTodayPhtDate,
  type ClearanceDepartment,
  type ClearanceItemStatus,
  type OffboardingStatus,
  type SeparationType,
} from "../lib/offboarding-calculations";
import {
  generateNoticeOfDecisionPdf,
  generateNoticeToExplainPdf,
} from "../lib/disciplinary-pdf";
import { generateResignationLetterPdf } from "../lib/offboarding-pdf";

// ============================================================================
// Constants & Safety Guardrails
// ============================================================================

const DEMO_DOMAIN = "@demo.kayod.ph";
const DEMO_PASSWORD = process.env.KAYOD_DEMO_PASSWORD || "KayodDemo2026!";
const SG_TENANT_FALLBACK_ID = "d4daade6-70b7-4dc3-9049-5e7b3fde52c0";
const DISCIPLINARY_BUCKET = "disciplinary-docs";
const OFFBOARDING_BUCKET = "offboarding-docs";

/**
 * Existing production/dev accounts that MUST NEVER be modified or deleted.
 */
const PROTECTED_EMAILS = new Set([
  "bry1@gmail.com",
  "bry2@gmail.com",
  "sgcompany@hr.com",
]);

interface SeedEmployeeSpec {
  key: "ramon" | "camille" | "miguel" | "angela" | "paolo";
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  city: string;
  address: string;
  employeeNumber: string;
  departmentName: string;
  jobTitle: string;
  workMode: "onsite" | "hybrid" | "remote";
  dailyWorkModes: Record<string, "onsite" | "wfh" | "off">;
  baseSalary: number;
  monthlyAllowance: number;
  attendanceIncentive: number;
  startDaysAgo: number;
  shiftStart: string;
  shiftEnd: string;
  silEntitled: number;
  silUsed: number;
  scenarioLabel: string;
}

const HYBRID_MON_WED_ONSITE: Record<string, "onsite" | "wfh" | "off"> = {
  Mon: "onsite",
  Tue: "wfh",
  Wed: "onsite",
  Thu: "wfh",
  Fri: "wfh",
  Sat: "off",
  Sun: "off",
};

const FULL_ONSITE: Record<string, "onsite" | "wfh" | "off"> = {
  Mon: "onsite",
  Tue: "onsite",
  Wed: "onsite",
  Thu: "onsite",
  Fri: "onsite",
  Sat: "off",
  Sun: "off",
};

const SEED_EMPLOYEES: SeedEmployeeSpec[] = [
  {
    key: "ramon",
    firstName: "Ramon",
    lastName: "Pascual",
    email: "ramon.pascual@demo.kayod.ph",
    phone: "+63 917 510 8801",
    city: "Cebu City",
    address: "Unit 304 Banilad Town Homes, Cebu City",
    employeeNumber: "EMP-0901",
    departmentName: "Data & AI",
    jobTitle: "Junior Data Analyst",
    workMode: "hybrid",
    dailyWorkModes: HYBRID_MON_WED_ONSITE,
    baseSalary: 36000,
    monthlyAllowance: 3000,
    attendanceIncentive: 1500,
    startDaysAgo: 280,
    shiftStart: "09:00",
    shiftEnd: "18:00",
    silEntitled: 5,
    silUsed: 1,
    scenarioLabel: "IR (Draft / Pending HR Review & NTE Issuance)",
  },
  {
    key: "camille",
    firstName: "Camille",
    lastName: "Soriano",
    email: "camille.soriano@demo.kayod.ph",
    phone: "+63 917 510 8802",
    city: "Mandaue City",
    address: "18 Hernan Cortes St., Mandaue City, Cebu",
    employeeNumber: "EMP-0902",
    departmentName: "Data & AI",
    jobTitle: "BI Reporting Specialist",
    workMode: "hybrid",
    dailyWorkModes: HYBRID_MON_WED_ONSITE,
    baseSalary: 42000,
    monthlyAllowance: 3500,
    attendanceIncentive: 1500,
    startDaysAgo: 410,
    shiftStart: "09:00",
    shiftEnd: "18:00",
    silEntitled: 5,
    silUsed: 2,
    scenarioLabel: "IR (NTE Issued — Awaiting Employee Acknowledgment & Explanation)",
  },
  {
    key: "miguel",
    firstName: "Miguel",
    lastName: "Bautista",
    email: "miguel.bautista@demo.kayod.ph",
    phone: "+63 917 510 8803",
    city: "Cebu City",
    address: "42 Salinas Drive, Lahug, Cebu City",
    employeeNumber: "EMP-0903",
    departmentName: "Data & AI",
    jobTitle: "Data Pipeline Engineer",
    workMode: "onsite",
    dailyWorkModes: FULL_ONSITE,
    baseSalary: 52000,
    monthlyAllowance: 4000,
    attendanceIncentive: 1500,
    startDaysAgo: 540,
    shiftStart: "09:00",
    shiftEnd: "18:00",
    silEntitled: 5,
    silUsed: 1,
    scenarioLabel: "Offboarding (Clearance in Progress — Pending Jay Gomez & IT Sign-off)",
  },
  {
    key: "angela",
    firstName: "Angela",
    lastName: "Navarro",
    email: "angela.navarro@demo.kayod.ph",
    phone: "+63 917 510 8804",
    city: "Lapu-Lapu City",
    address: "Blk 6 Lot 12 Marigondon, Lapu-Lapu City, Cebu",
    employeeNumber: "EMP-0904",
    departmentName: "Data & AI",
    jobTitle: "Analytics QA Associate",
    workMode: "hybrid",
    dailyWorkModes: HYBRID_MON_WED_ONSITE,
    baseSalary: 44000,
    monthlyAllowance: 3500,
    attendanceIncentive: 1500,
    startDaysAgo: 620,
    shiftStart: "09:00",
    shiftEnd: "18:00",
    silEntitled: 5,
    silUsed: 1,
    scenarioLabel: "Offboarding (3/4 Cleared — Ready for Final HR Sign-off & Final Pay)",
  },
  {
    key: "paolo",
    firstName: "Paolo",
    lastName: "Villanueva",
    email: "paolo.villanueva@demo.kayod.ph",
    phone: "+63 917 510 8805",
    city: "Cebu City",
    address: "75 Escario St., Kamputhaw, Cebu City",
    employeeNumber: "EMP-0905",
    departmentName: "Data & AI",
    jobTitle: "Junior Systems Analyst",
    workMode: "onsite",
    dailyWorkModes: FULL_ONSITE,
    baseSalary: 38000,
    monthlyAllowance: 3000,
    attendanceIncentive: 1500,
    startDaysAgo: 350,
    shiftStart: "09:00",
    shiftEnd: "18:00",
    silEntitled: 5,
    silUsed: 3,
    scenarioLabel: "IR (Resolved: Termination) → Linked Just-Cause Offboarding",
  },
];

// Deterministic case numbers so re-runs are 100% idempotent
const IR_CASE_NUMBERS = {
  ramon: "IR-2026-9001",
  camille: "IR-2026-9002",
  paolo: "IR-2026-9003",
} as const;

// ============================================================================
// Helpers
// ============================================================================

function getAdminClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local / .env"
    );
  }
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function assertDemoEmail(email: string): void {
  const normalized = email.trim().toLowerCase();
  if (PROTECTED_EMAILS.has(normalized) || !normalized.endsWith(DEMO_DOMAIN)) {
    throw new Error(`Refusing to modify non-demo or protected account: ${email}`);
  }
}

function isoHoursOffset(hoursOffset: number): string {
  return new Date(Date.now() + hoursOffset * 3_600_000).toISOString();
}

function isoDaysOffset(daysOffset: number): string {
  return new Date(Date.now() + daysOffset * 86_400_000).toISOString();
}

function getManilaMondayIso(todayIso: string): string {
  const [y, m, d] = todayIso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diffToMon);
  return dt.toISOString().slice(0, 10);
}

async function listAllAuthUsers(admin: SupabaseClient): Promise<Map<string, User>> {
  const byEmail = new Map<string, User>();
  let page = 1;
  const perPage = 200;
  while (true) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) {
      throw new Error(`Failed to list auth users: ${error.message}`);
    }
    for (const user of data.users) {
      if (user.email) {
        byEmail.set(user.email.toLowerCase(), user);
      }
    }
    if (data.users.length < perPage) break;
    page += 1;
  }
  return byEmail;
}

async function ensureDemoAuthAndProfile(
  admin: SupabaseClient,
  usersByEmail: Map<string, User>,
  spec: SeedEmployeeSpec,
  tenantId: string,
  tenantName: string
): Promise<string> {
  const email = spec.email.trim().toLowerCase();
  assertDemoEmail(email);

  let userId: string;
  const existing = usersByEmail.get(email);
  if (existing) {
    userId = existing.id;
  } else {
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      password: DEMO_PASSWORD,
      email_confirm: true,
      user_metadata: {
        first_name: spec.firstName,
        last_name: spec.lastName,
        full_name: `${spec.firstName} ${spec.lastName}`,
        phone: spec.phone,
        role: "employee",
        city: spec.city,
        address: spec.address,
        country: "Philippines",
        work_setup: spec.workMode,
      },
    });
    if (createErr || !created.user) {
      throw new Error(`Failed to create auth user ${email}: ${createErr?.message ?? "unknown"}`);
    }
    userId = created.user.id;
    usersByEmail.set(email, created.user);
  }

  const { error: profileErr } = await admin.from("profiles").upsert(
    {
      id: userId,
      email,
      first_name: spec.firstName,
      last_name: spec.lastName,
      phone: spec.phone,
      role: "employee",
      hr_role: null,
      tenant_id: tenantId,
      tenant_name: tenantName,
      is_tenant_owner: false,
      city: spec.city,
      address: spec.address,
      country: "Philippines",
      work_setup: spec.workMode,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "id" }
  );

  if (profileErr) {
    throw new Error(`Failed to upsert profile for ${email}: ${profileErr.message}`);
  }

  return userId;
}

async function ensurePrivateBucket(admin: SupabaseClient, bucketName: string): Promise<void> {
  const { data: existing } = await admin.storage.getBucket(bucketName);
  if (!existing) {
    await admin.storage.createBucket(bucketName, {
      public: false,
      fileSizeLimit: 15_728_640,
    });
  }
}

async function uploadPdfIdempotent(
  admin: SupabaseClient,
  bucketName: string,
  objectPath: string,
  pdfBytes: Uint8Array
): Promise<void> {
  const { error } = await admin.storage.from(bucketName).upload(objectPath, pdfBytes, {
    contentType: "application/pdf",
    upsert: true,
  });
  if (error) {
    throw new Error(`Failed to upload ${bucketName}/${objectPath}: ${error.message}`);
  }
}

async function upsertIncidentReportByCaseNumber(
  admin: SupabaseClient,
  tenantId: string,
  caseNumber: string,
  payload: Record<string, unknown>
): Promise<string> {
  const { data: existing, error: fetchErr } = await admin
    .from("incident_reports")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("case_number", caseNumber)
    .maybeSingle<{ id: string }>();

  if (fetchErr) {
    throw new Error(`Failed to check incident_reports ${caseNumber}: ${fetchErr.message}`);
  }

  if (existing) {
    const { error: updateErr } = await admin
      .from("incident_reports")
      .update({
        ...payload,
        updated_at: new Date().toISOString(),
      })
      .eq("id", existing.id);
    if (updateErr) {
      throw new Error(`Failed to update incident_report ${caseNumber}: ${updateErr.message}`);
    }
    return existing.id;
  }

  const { data: inserted, error: insertErr } = await admin
    .from("incident_reports")
    .insert({
      tenant_id: tenantId,
      case_number: caseNumber,
      ...payload,
    })
    .select("id")
    .single<{ id: string }>();

  if (insertErr || !inserted) {
    throw new Error(`Failed to insert incident_report ${caseNumber}: ${insertErr?.message}`);
  }

  return inserted.id;
}

async function upsertOffboardingCaseForEmployee(
  admin: SupabaseClient,
  params: {
    tenantId: string;
    employeeId: string;
    userId: string;
    separationType: SeparationType;
    status: OffboardingStatus;
    noticeSubmittedAt: string;
    lastWorkingDay: string;
    finalPayDueDate: string;
    earlyReleaseRequested: boolean;
    earlyReleaseApproved: boolean | null;
    resignationReason: string;
    incidentReportId: string | null;
    resignationLetterPdfPath: string | null;
    resignationLetterHash: string | null;
    resignationSignedAt: string | null;
    tlAcknowledgedAt: string | null;
    tlAcknowledgedBy: string | null;
    tlNotes: string | null;
  }
): Promise<string> {
  const { data: existing, error: fetchErr } = await admin
    .from("offboarding_cases")
    .select("id")
    .eq("tenant_id", params.tenantId)
    .eq("employee_id", params.employeeId)
    .eq("separation_type", params.separationType)
    .neq("status", "cancelled")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ id: string }>();

  if (fetchErr) {
    throw new Error(`Failed to lookup offboarding_cases: ${fetchErr.message}`);
  }

  const record = {
    tenant_id: params.tenantId,
    employee_id: params.employeeId,
    user_id: params.userId,
    separation_type: params.separationType,
    status: params.status,
    notice_submitted_at: params.noticeSubmittedAt,
    last_working_day: params.lastWorkingDay,
    final_pay_due_date: params.finalPayDueDate,
    early_release_requested: params.earlyReleaseRequested,
    early_release_approved: params.earlyReleaseApproved,
    resignation_reason: params.resignationReason,
    incident_report_id: params.incidentReportId,
    resignation_letter_pdf_path: params.resignationLetterPdfPath,
    resignation_letter_hash: params.resignationLetterHash,
    resignation_signed_at: params.resignationSignedAt,
    tl_acknowledged_at: params.tlAcknowledgedAt,
    tl_acknowledged_by: params.tlAcknowledgedBy,
    tl_notes: params.tlNotes,
    updated_at: new Date().toISOString(),
  };

  if (existing) {
    const { error: updateErr } = await admin
      .from("offboarding_cases")
      .update(record)
      .eq("id", existing.id);
    if (updateErr) {
      throw new Error(`Failed to update offboarding_case ${existing.id}: ${updateErr.message}`);
    }
    return existing.id;
  }

  const { data: inserted, error: insertErr } = await admin
    .from("offboarding_cases")
    .insert(record)
    .select("id")
    .single<{ id: string }>();

  if (insertErr || !inserted) {
    throw new Error(`Failed to insert offboarding_case: ${insertErr?.message}`);
  }

  return inserted.id;
}

async function syncClearanceItems(
  admin: SupabaseClient,
  caseId: string,
  itemsSpec: Array<{
    department: ClearanceDepartment;
    item_title: string;
    status: ClearanceItemStatus;
    remarks: string | null;
    cleared_by: string | null;
    cleared_at: string | null;
  }>
): Promise<void> {
  const { data: existingItems, error: fetchErr } = await admin
    .from("offboarding_clearance_items")
    .select("id, department")
    .eq("offboarding_case_id", caseId);

  if (fetchErr) {
    throw new Error(`Failed to fetch clearance items for ${caseId}: ${fetchErr.message}`);
  }

  const existingByDept = new Map<string, string>();
  for (const row of existingItems ?? []) {
    const r = row as { id: string; department: string };
    existingByDept.set(r.department, r.id);
  }

  for (const item of itemsSpec) {
    const existingId = existingByDept.get(item.department);
    if (existingId) {
      const { error } = await admin
        .from("offboarding_clearance_items")
        .update({
          item_title: item.item_title,
          status: item.status,
          remarks: item.remarks,
          cleared_by: item.cleared_by,
          cleared_at: item.cleared_at,
        })
        .eq("id", existingId);
      if (error) {
        throw new Error(`Failed to update clearance item (${item.department}): ${error.message}`);
      }
    } else {
      const { error } = await admin.from("offboarding_clearance_items").insert({
        offboarding_case_id: caseId,
        department: item.department,
        item_title: item.item_title,
        status: item.status,
        remarks: item.remarks,
        cleared_by: item.cleared_by,
        cleared_at: item.cleared_at,
      });
      if (error) {
        throw new Error(`Failed to insert clearance item (${item.department}): ${error.message}`);
      }
    }
  }
}

// ============================================================================
// Optional Cleanup (--cleanup)
// ============================================================================

async function runCleanup(admin: SupabaseClient): Promise<void> {
  console.log("🧹 Cleaning up IR & Offboarding seeded demo accounts...");
  const usersByEmail = await listAllAuthUsers(admin);
  const targetEmails = SEED_EMPLOYEES.map((e) => e.email.toLowerCase());
  const targetUserIds: string[] = [];

  for (const email of targetEmails) {
    assertDemoEmail(email);
    const u = usersByEmail.get(email);
    if (u) targetUserIds.push(u.id);
  }

  if (targetUserIds.length > 0) {
    const { data: emps } = await admin
      .from("employees")
      .select("id")
      .in("profile_id", targetUserIds);
    const empIds = (emps ?? []).map((e) => (e as { id: string }).id);

    if (empIds.length > 0) {
      await admin.from("offboarding_cases").delete().in("employee_id", empIds);
      await admin.from("incident_reports").delete().in("employee_id", empIds);
      await admin.from("employee_leave_balances").delete().in("employee_id", empIds);
      await admin.from("schedules").delete().in("employee_id", empIds);
      await admin.from("employees").delete().in("id", empIds);
    }

    await admin.from("profiles").delete().in("id", targetUserIds);
    for (const uid of targetUserIds) {
      await admin.auth.admin.deleteUser(uid);
    }
  }

  console.log(`✓ Cleanup complete (${targetUserIds.length} demo accounts removed).`);
}

// ============================================================================
// Main Seed Runner
// ============================================================================

async function runSeed(): Promise<void> {
  const admin = getAdminClient();

  if (process.argv.includes("--cleanup")) {
    await runCleanup(admin);
    return;
  }

  console.log("🚀 Starting idempotent IR & Offboarding seed for SG Engineering...\n");

  // 1. Resolve SG Engineering tenant
  let { data: sgTenant } = await admin
    .from("tenants")
    .select("id, name, address")
    .ilike("name", "%SG Engineering%")
    .limit(1)
    .maybeSingle<{ id: string; name: string; address?: string | null }>();

  if (!sgTenant) {
    const fallback = await admin
      .from("tenants")
      .select("id, name, address")
      .eq("id", SG_TENANT_FALLBACK_ID)
      .maybeSingle<{ id: string; name: string; address?: string | null }>();
    sgTenant = fallback.data;
  }

  if (!sgTenant) {
    throw new Error("SG Engineering tenant not found in public.tenants.");
  }

  const tenantId = sgTenant.id;
  const tenantName = sgTenant.name;
  const tenantAddress = sgTenant.address ?? "Cebu IT Park, Cebu City, Philippines";

  // 2. Resolve Jay Gomez in SG Engineering (profile + employee)
  const { data: jayProfile, error: jayProfileErr } = await admin
    .from("profiles")
    .select("id, email, first_name, last_name, tenant_id")
    .eq("tenant_id", tenantId)
    .ilike("first_name", "Jay")
    .ilike("last_name", "Gomez")
    .limit(1)
    .maybeSingle<{
      id: string;
      email: string;
      first_name: string;
      last_name: string;
      tenant_id: string;
    }>();

  if (jayProfileErr || !jayProfile) {
    throw new Error(
      `Jay Gomez profile not found in ${tenantName}: ${jayProfileErr?.message ?? "missing"}`
    );
  }

  const { data: jayEmployee, error: jayEmpErr } = await admin
    .from("employees")
    .select("id, employee_number, job_title, job_level, department_id, work_location_id")
    .eq("profile_id", jayProfile.id)
    .eq("tenant_id", tenantId)
    .eq("employment_status", "active")
    .limit(1)
    .maybeSingle<{
      id: string;
      employee_number: string | null;
      job_title: string | null;
      job_level: string | null;
      department_id: string | null;
      work_location_id: string | null;
    }>();

  if (jayEmpErr || !jayEmployee) {
    throw new Error(
      `Jay Gomez active employee record not found in ${tenantName}: ${jayEmpErr?.message ?? "missing"}`
    );
  }

  // 3. Resolve SG Engineering HR Admin (for NTE / Decision issuance & clearance)
  const { data: hrAdminProfile } = await admin
    .from("profiles")
    .select("id, email, first_name, last_name, hr_role")
    .eq("tenant_id", tenantId)
    .in("role", ["hr_manager", "hr", "admin"])
    .order("hr_role", { ascending: true })
    .limit(1)
    .maybeSingle<{
      id: string;
      email: string;
      first_name: string | null;
      last_name: string | null;
      hr_role: string | null;
    }>();

  if (!hrAdminProfile) {
    throw new Error(`No HR Admin profile found for ${tenantName}.`);
  }

  const hrAdminName =
    [hrAdminProfile.first_name, hrAdminProfile.last_name].filter(Boolean).join(" ").trim() ||
    "HR Administration";
  const jayFullName = `${jayProfile.first_name} ${jayProfile.last_name}`.trim();

  // 4. Resolve department & office branch
  let targetDepartmentId = jayEmployee.department_id;
  if (!targetDepartmentId) {
    const { data: dept } = await admin
      .from("departments")
      .select("id")
      .eq("name", "Data & AI")
      .limit(1)
      .maybeSingle<{ id: string }>();
    targetDepartmentId = dept?.id ?? null;
  }

  let targetBranchId = jayEmployee.work_location_id;
  if (!targetBranchId) {
    const { data: branch } = await admin
      .from("office_branches")
      .select("id")
      .eq("tenant_id", tenantId)
      .order("is_primary", { ascending: false })
      .limit(1)
      .maybeSingle<{ id: string }>();
    targetBranchId = branch?.id ?? null;
  }

  console.log(`✓ Tenant:      ${tenantName} (${tenantId})`);
  console.log(
    `✓ Team Lead:   ${jayFullName} (${jayProfile.email}) | employee_id=${jayEmployee.id} | profile_id=${jayProfile.id}`
  );
  console.log(`✓ HR Admin:    ${hrAdminName} (${hrAdminProfile.email}) | id=${hrAdminProfile.id}`);
  console.log(`✓ Department:  ${targetDepartmentId ?? "none"} | Branch: ${targetBranchId ?? "none"}\n`);

  // Ensure private storage buckets exist
  await ensurePrivateBucket(admin, DISCIPLINARY_BUCKET);
  await ensurePrivateBucket(admin, OFFBOARDING_BUCKET);

  // 5. Seed the 5 test employees reporting directly to Jay Gomez
  const usersByEmail = await listAllAuthUsers(admin);
  const todayPht = getTodayPhtDate();
  const currentYear = Number(todayPht.slice(0, 4));
  const currentWeekStart = getManilaMondayIso(todayPht);

  const empMap = new Map<
    SeedEmployeeSpec["key"],
    { spec: SeedEmployeeSpec; profileId: string; employeeId: string; startDate: string }
  >();

  for (const spec of SEED_EMPLOYEES) {
    const profileId = await ensureDemoAuthAndProfile(
      admin,
      usersByEmail,
      spec,
      tenantId,
      tenantName
    );
    const startDate = addCalendarDays(todayPht, -spec.startDaysAgo);
    const probationEndDate = addCalendarDays(startDate, 180);

    const { data: upsertedEmp, error: empErr } = await admin
      .from("employees")
      .upsert(
        {
          tenant_id: tenantId,
          profile_id: profileId,
          employee_number: spec.employeeNumber,
          department_id: targetDepartmentId,
          reports_to: jayEmployee.id,
          job_level: "staff",
          job_title: spec.jobTitle,
          employment_type: "full_time",
          employment_status: "active",
          is_active: true,
          start_date: startDate,
          probation_end_date: probationEndDate,
          base_salary: spec.baseSalary,
          salary: spec.baseSalary,
          monthly_allowance: spec.monthlyAllowance,
          attendance_incentive: spec.attendanceIncentive,
          pay_frequency: "semi_monthly",
          pay_basis: "monthly",
          monthly_divisor: 261,
          currency: "PHP",
          work_mode: spec.workMode,
          work_location_id: targetBranchId,
          shift_start: spec.shiftStart,
          shift_end: spec.shiftEnd,
          work_days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
          daily_work_modes: spec.dailyWorkModes,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "profile_id" }
      )
      .select("id")
      .single<{ id: string }>();

    if (empErr || !upsertedEmp) {
      throw new Error(`Failed to upsert employee ${spec.email}: ${empErr?.message}`);
    }

    // Published schedule for current week
    const { error: schedErr } = await admin.from("schedules").upsert(
      {
        employee_id: upsertedEmp.id,
        created_by: hrAdminProfile.id,
        week_start: currentWeekStart,
        shift: "morning",
        shift_start: spec.shiftStart,
        shift_end: spec.shiftEnd,
        work_days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
        daily_work_modes: spec.dailyWorkModes,
        location: spec.workMode === "hybrid" ? "hybrid" : "office",
        notes: `${spec.workMode.toUpperCase()} Mon–Fri ${spec.shiftStart}–${spec.shiftEnd}`,
        is_published: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "employee_id,week_start" }
    );
    if (schedErr) {
      throw new Error(`Failed to upsert schedule for ${spec.email}: ${schedErr.message}`);
    }

    // SIL leave balance (used by Final Pay SIL conversion)
    const { error: silErr } = await admin.from("employee_leave_balances").upsert(
      {
        tenant_id: tenantId,
        employee_id: upsertedEmp.id,
        year: currentYear,
        leave_type: "SIL",
        entitled_days: spec.silEntitled,
        used_days: spec.silUsed,
        pending_days: 0,
        is_active: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "employee_id,year,leave_type" }
    );
    if (silErr) {
      console.warn(`⚠️  SIL balance upsert warning for ${spec.email}: ${silErr.message}`);
    }

    empMap.set(spec.key, {
      spec,
      profileId,
      employeeId: upsertedEmp.id,
      startDate,
    });
  }

  console.log(`✓ Upserted ${empMap.size} test employees reporting to ${jayFullName}.\n`);

  const ramon = empMap.get("ramon")!;
  const camille = empMap.get("camille")!;
  const miguel = empMap.get("miguel")!;
  const angela = empMap.get("angela")!;
  const paolo = empMap.get("paolo")!;

  // ==========================================================================
  // 6. Seed Incident Reports (IR)
  // ==========================================================================

  // 6A. Ramon Pascual — Draft IR filed by Jay Gomez, awaiting HR review & NTE issuance
  const ramonIrDate = addCalendarDays(todayPht, -2);
  const ramonIrId = await upsertIncidentReportByCaseNumber(admin, tenantId, IR_CASE_NUMBERS.ramon, {
    employee_id: ramon.employeeId,
    reported_by: jayProfile.id,
    incident_date: ramonIrDate,
    offense_category: "Attendance / Tardiness",
    policy_violated: "Company Handbook Sec. 4.2 — Punctuality & Daily Standup Attendance",
    description:
      "Employee incurred four (4) unexcused late clock-ins exceeding 35 minutes within the current cutoff period and missed the 09:30 AM client analytics standup on two consecutive workdays without prior notice to the Team Lead, delaying daily KPI dashboard handoff.",
    evidence_paths: [],
    status: "draft",
    nte_issued_at: null,
    nte_issued_by: null,
    nte_deadline_at: null,
    nte_document_path: null,
    nte_hr_signature_name: null,
    nte_hr_signed_at: null,
    nte_acknowledged_at: null,
    nte_document_sha256: null,
    employee_explanation: null,
    explanation_submitted_at: null,
    sanction_type: null,
    resolution_notes: null,
    decision_document_path: null,
    resolved_at: null,
    resolved_by: null,
  });

  // 6B. Camille Soriano — NTE Issued (awaiting employee acknowledgment & written explanation)
  const camilleIrDate = addCalendarDays(todayPht, -4);
  const camilleNteIssuedAt = isoHoursOffset(-18);
  const camilleNteDeadlineAt = isoDaysOffset(5); // >= 5 days from nte_issued_at (Labor Code compliant)
  const camilleNteDesc =
    "Weekly executive BI extract was published to an external client folder without executing the mandatory PII masking checklist and peer QA sign-off, exposing internal test records containing personal mobile numbers. Promptly recalled within 20 minutes after Team Lead audit.";

  const camilleNtePdf = await generateNoticeToExplainPdf({
    tenantName,
    tenantAddress,
    caseNumber: IR_CASE_NUMBERS.camille,
    issuedAt: camilleNteIssuedAt,
    deadlineAt: camilleNteDeadlineAt,
    employeeName: `${camille.spec.firstName} ${camille.spec.lastName}`,
    employeeNumber: camille.spec.employeeNumber,
    employeePosition: camille.spec.jobTitle,
    employeeDepartment: camille.spec.departmentName,
    supervisorName: jayFullName,
    incidentDate: camilleIrDate,
    offenseCategory: "Negligence / Quality",
    policyViolated: "Data Governance SOP 3.1 — Client Analytics QA & PII Masking",
    description: camilleNteDesc,
    issuedByName: hrAdminName,
    issuedByTitle: "HR Administrator",
    hrSignatoryName: hrAdminName,
    hrSignedAt: camilleNteIssuedAt,
  });

  const camilleNtePath = `${tenantId}/${IR_CASE_NUMBERS.camille}/nte-${IR_CASE_NUMBERS.camille}.pdf`;
  await uploadPdfIdempotent(admin, DISCIPLINARY_BUCKET, camilleNtePath, camilleNtePdf.pdfBytes);

  const camilleIrId = await upsertIncidentReportByCaseNumber(
    admin,
    tenantId,
    IR_CASE_NUMBERS.camille,
    {
      employee_id: camille.employeeId,
      reported_by: jayProfile.id,
      incident_date: camilleIrDate,
      offense_category: "Negligence / Quality",
      policy_violated: "Data Governance SOP 3.1 — Client Analytics QA & PII Masking",
      description: camilleNteDesc,
      evidence_paths: [],
      status: "nte_issued",
      nte_issued_at: camilleNteIssuedAt,
      nte_issued_by: hrAdminProfile.id,
      nte_deadline_at: camilleNteDeadlineAt,
      nte_document_path: camilleNtePath,
      nte_hr_signature_name: hrAdminName,
      nte_hr_signed_at: camilleNteIssuedAt,
      nte_acknowledged_at: null,
      nte_document_sha256: camilleNtePdf.sha256,
      employee_explanation: null,
      explanation_submitted_at: null,
      sanction_type: null,
      resolution_notes: null,
      decision_document_path: null,
      resolved_at: null,
      resolved_by: null,
    }
  );

  // 6C. Paolo Villanueva — Resolved IR with Termination sanction (linked to Offboarding)
  const paoloIrDate = addCalendarDays(todayPht, -14);
  const paoloNteIssuedAt = isoDaysOffset(-12);
  const paoloNteDeadlineAt = isoDaysOffset(-6); // 6 days after nte_issued_at
  const paoloNteAckAt = isoDaysOffset(-11);
  const paoloExplAt = isoDaysOffset(-9);
  const paoloResolvedAt = isoDaysOffset(-2);
  const paoloDesc =
    "Audit logs confirmed unauthorized bulk export of proprietary client analytics datasets to a personal cloud drive outside approved VPN channels, in direct violation of the Information Security Policy and Confidentiality Agreement after a prior final written warning.";
  const paoloExpl =
    "I acknowledge exporting the dataset to work on query optimization over the weekend on my personal device. I did not intend to share the files externally and have since deleted the local copies.";
  const paoloResolutionNotes =
    "Following administrative hearing and review of audit logs and employee's written explanation, management finds substantial evidence of willful breach of trust and Information Security Policy Sec. 7.1 (Art. 297, Labor Code of the Philippines). Employment is terminated for just cause; case escalated to Offboarding for immediate asset retrieval and DOLE 30-day final pay processing.";

  const paoloNtePdf = await generateNoticeToExplainPdf({
    tenantName,
    tenantAddress,
    caseNumber: IR_CASE_NUMBERS.paolo,
    issuedAt: paoloNteIssuedAt,
    deadlineAt: paoloNteDeadlineAt,
    employeeName: `${paolo.spec.firstName} ${paolo.spec.lastName}`,
    employeeNumber: paolo.spec.employeeNumber,
    employeePosition: paolo.spec.jobTitle,
    employeeDepartment: paolo.spec.departmentName,
    supervisorName: jayFullName,
    incidentDate: paoloIrDate,
    offenseCategory: "Policy Violation",
    policyViolated: "Information Security Policy Sec. 7.1 — Unauthorized External Data Export",
    description: paoloDesc,
    issuedByName: hrAdminName,
    issuedByTitle: "HR Administrator",
    hrSignatoryName: hrAdminName,
    hrSignedAt: paoloNteIssuedAt,
  });
  const paoloNtePath = `${tenantId}/${IR_CASE_NUMBERS.paolo}/nte-${IR_CASE_NUMBERS.paolo}.pdf`;
  await uploadPdfIdempotent(admin, DISCIPLINARY_BUCKET, paoloNtePath, paoloNtePdf.pdfBytes);

  const paoloDecisionPdf = await generateNoticeOfDecisionPdf({
    tenantName,
    tenantAddress,
    caseNumber: IR_CASE_NUMBERS.paolo,
    resolvedAt: paoloResolvedAt,
    nteIssuedAt: paoloNteIssuedAt,
    nteAcknowledgedAt: paoloNteAckAt,
    explanationSubmittedAt: paoloExplAt,
    employeeName: `${paolo.spec.firstName} ${paolo.spec.lastName}`,
    employeeNumber: paolo.spec.employeeNumber,
    employeePosition: paolo.spec.jobTitle,
    employeeDepartment: paolo.spec.departmentName,
    incidentDate: paoloIrDate,
    offenseCategory: "Policy Violation",
    policyViolated: "Information Security Policy Sec. 7.1 — Unauthorized External Data Export",
    sanctionType: "termination",
    resolutionNotes: paoloResolutionNotes,
    resolvedByName: hrAdminName,
    resolvedByTitle: "HR Administrator",
    hrSignatoryName: hrAdminName,
    hrSignedAt: paoloResolvedAt,
  });
  const paoloDecisionPath = `${tenantId}/${IR_CASE_NUMBERS.paolo}/decision-${IR_CASE_NUMBERS.paolo}.pdf`;
  await uploadPdfIdempotent(
    admin,
    DISCIPLINARY_BUCKET,
    paoloDecisionPath,
    paoloDecisionPdf.pdfBytes
  );

  const paoloIrId = await upsertIncidentReportByCaseNumber(admin, tenantId, IR_CASE_NUMBERS.paolo, {
    employee_id: paolo.employeeId,
    reported_by: jayProfile.id,
    incident_date: paoloIrDate,
    offense_category: "Policy Violation",
    policy_violated: "Information Security Policy Sec. 7.1 — Unauthorized External Data Export",
    description: paoloDesc,
    evidence_paths: [],
    status: "resolved",
    nte_issued_at: paoloNteIssuedAt,
    nte_issued_by: hrAdminProfile.id,
    nte_deadline_at: paoloNteDeadlineAt,
    nte_document_path: paoloNtePath,
    nte_hr_signature_name: hrAdminName,
    nte_hr_signed_at: paoloNteIssuedAt,
    nte_acknowledged_at: paoloNteAckAt,
    nte_document_sha256: paoloNtePdf.sha256,
    employee_explanation: paoloExpl,
    explanation_submitted_at: paoloExplAt,
    sanction_type: "termination",
    resolution_notes: paoloResolutionNotes,
    decision_document_path: paoloDecisionPath,
    decision_hr_signature_name: hrAdminName,
    decision_hr_signed_at: paoloResolvedAt,
    decision_document_sha256: paoloDecisionPdf.sha256,
    resolved_at: paoloResolvedAt,
    resolved_by: hrAdminProfile.id,
  });

  console.log(
    `✓ Upserted 3 Incident Reports: ${IR_CASE_NUMBERS.ramon} (draft), ${IR_CASE_NUMBERS.camille} (nte_issued), ${IR_CASE_NUMBERS.paolo} (resolved/termination).`
  );

  // ==========================================================================
  // 7. Seed Offboarding Cases & Exit Clearance Checklists
  // ==========================================================================

  // 7A. Miguel Bautista — Early / Clearance in Progress (pending Jay Gomez & IT sign-off)
  const miguelSubmittedAt = isoDaysOffset(-5);
  const miguelLastDay = addCalendarDays(todayPht, 25);
  const miguelFinalPayDue = calculateDoleFinalPayDueDate(miguelLastDay);
  const miguelReason =
    "I am tendering my voluntary resignation to pursue graduate studies in Data Engineering abroad. I am committed to completing full ETL documentation and knowledge transfer during my 30-day notice period.";

  const miguelLetterPdf = await generateResignationLetterPdf({
    companyName: tenantName,
    companyAddress: tenantAddress,
    referenceNumber: `RES-2026-${miguel.spec.employeeNumber}`,
    submittedAt: miguelSubmittedAt,
    employeeName: `${miguel.spec.firstName} ${miguel.spec.lastName}`,
    employeeNumber: miguel.spec.employeeNumber,
    position: miguel.spec.jobTitle,
    department: miguel.spec.departmentName,
    lastWorkingDay: miguelLastDay,
    earlyReleaseRequested: false,
    reason: miguelReason,
    typedSignatureName: `${miguel.spec.firstName} ${miguel.spec.lastName}`,
    signedAt: miguelSubmittedAt,
  });
  const miguelLetterPath = `${tenantId}/${miguel.employeeId}/resignation-letter-seed.pdf`;
  await uploadPdfIdempotent(admin, OFFBOARDING_BUCKET, miguelLetterPath, miguelLetterPdf.pdfBytes);

  const miguelCaseId = await upsertOffboardingCaseForEmployee(admin, {
    tenantId,
    employeeId: miguel.employeeId,
    userId: miguel.profileId,
    separationType: "voluntary_resignation",
    status: "clearance_in_progress",
    noticeSubmittedAt: miguelSubmittedAt,
    lastWorkingDay: miguelLastDay,
    finalPayDueDate: miguelFinalPayDue,
    earlyReleaseRequested: false,
    earlyReleaseApproved: null,
    resignationReason: miguelReason,
    incidentReportId: null,
    resignationLetterPdfPath: miguelLetterPath,
    resignationLetterHash: miguelLetterPdf.sha256,
    resignationSignedAt: miguelSubmittedAt,
    tlAcknowledgedAt: isoDaysOffset(-4),
    tlAcknowledgedBy: jayProfile.id,
    tlNotes: "Acknowledged notice. Handover checklist scheduled with Data & AI team.",
  });

  await syncClearanceItems(
    admin,
    miguelCaseId,
    DEFAULT_CLEARANCE_ITEMS.map((item) => ({
      department: item.department,
      item_title: item.item_title,
      status: "pending",
      remarks:
        item.department === "Supervisor / Operations"
          ? "Awaiting Airflow DAG handover and client reporting runbook review."
          : item.department === "IT & Company Assets"
            ? "MacBook Pro 14 (Asset #SG-LP-104) & IT Park access card pending return."
            : null,
      cleared_by: null,
      cleared_at: null,
    }))
  );

  // 7B. Angela Navarro — Nearing completion (3/4 items cleared; ready for final HR sign-off & final pay)
  const angelaSubmittedAt = isoDaysOffset(-27);
  const angelaLastDay = addCalendarDays(todayPht, 3);
  const angelaFinalPayDue = calculateDoleFinalPayDueDate(angelaLastDay);
  const angelaReason =
    "Relocating with family to Manila. Thank you to SG Engineering and the Data & AI team for the growth and mentorship over the past two years.";

  const angelaLetterPdf = await generateResignationLetterPdf({
    companyName: tenantName,
    companyAddress: tenantAddress,
    referenceNumber: `RES-2026-${angela.spec.employeeNumber}`,
    submittedAt: angelaSubmittedAt,
    employeeName: `${angela.spec.firstName} ${angela.spec.lastName}`,
    employeeNumber: angela.spec.employeeNumber,
    position: angela.spec.jobTitle,
    department: angela.spec.departmentName,
    lastWorkingDay: angelaLastDay,
    earlyReleaseRequested: false,
    reason: angelaReason,
    typedSignatureName: `${angela.spec.firstName} ${angela.spec.lastName}`,
    signedAt: angelaSubmittedAt,
  });
  const angelaLetterPath = `${tenantId}/${angela.employeeId}/resignation-letter-seed.pdf`;
  await uploadPdfIdempotent(admin, OFFBOARDING_BUCKET, angelaLetterPath, angelaLetterPdf.pdfBytes);

  const angelaCaseId = await upsertOffboardingCaseForEmployee(admin, {
    tenantId,
    employeeId: angela.employeeId,
    userId: angela.profileId,
    separationType: "voluntary_resignation",
    status: "clearance_in_progress",
    noticeSubmittedAt: angelaSubmittedAt,
    lastWorkingDay: angelaLastDay,
    finalPayDueDate: angelaFinalPayDue,
    earlyReleaseRequested: false,
    earlyReleaseApproved: null,
    resignationReason: angelaReason,
    incidentReportId: null,
    resignationLetterPdfPath: angelaLetterPath,
    resignationLetterHash: angelaLetterPdf.sha256,
    resignationSignedAt: angelaSubmittedAt,
    tlAcknowledgedAt: isoDaysOffset(-26),
    tlAcknowledgedBy: jayProfile.id,
    tlNotes: "Full QA regression suite and handover docs reviewed and accepted.",
  });

  await syncClearanceItems(
    admin,
    angelaCaseId,
    DEFAULT_CLEARANCE_ITEMS.map((item) => {
      if (item.department === "HR Admin") {
        return {
          department: item.department,
          item_title: item.item_title,
          status: "pending",
          remarks: "Exit interview scheduled; ready for final HR clearance & Final Pay computation.",
          cleared_by: null,
          cleared_at: null,
        };
      }
      return {
        department: item.department,
        item_title: item.item_title,
        status: "cleared",
        remarks:
          item.department === "Supervisor / Operations"
            ? `Cleared by ${jayFullName} — QA test plans and dashboards handed over.`
            : item.department === "IT & Company Assets"
              ? "Company laptop, charger, and ID badge returned in good condition; VPN revoked."
              : "No outstanding cash advances or company loans.",
        cleared_by:
          item.department === "Supervisor / Operations" ? jayProfile.id : hrAdminProfile.id,
        cleared_at: isoDaysOffset(-2),
      };
    })
  );

  // 7C. Paolo Villanueva — Just-Cause Termination linked to IR-2026-9003
  const paoloLastDay = todayPht;
  const paoloFinalPayDue = calculateDoleFinalPayDueDate(paoloLastDay);

  const paoloCaseId = await upsertOffboardingCaseForEmployee(admin, {
    tenantId,
    employeeId: paolo.employeeId,
    userId: paolo.profileId,
    separationType: "just_cause_termination",
    status: "clearance_in_progress",
    noticeSubmittedAt: paoloResolvedAt,
    lastWorkingDay: paoloLastDay,
    finalPayDueDate: paoloFinalPayDue,
    earlyReleaseRequested: false,
    earlyReleaseApproved: null,
    resignationReason: `Involuntary separation escalated from ${IR_CASE_NUMBERS.paolo} (Information Security Policy Sec. 7.1 violation).`,
    incidentReportId: paoloIrId,
    resignationLetterPdfPath: null,
    resignationLetterHash: null,
    resignationSignedAt: null,
    tlAcknowledgedAt: isoDaysOffset(-1),
    tlAcknowledgedBy: jayProfile.id,
    tlNotes: "Immediate credential revocation requested; awaiting laptop & badge surrender.",
  });

  await syncClearanceItems(
    admin,
    paoloCaseId,
    DEFAULT_CLEARANCE_ITEMS.map((item) => ({
      department: item.department,
      item_title: item.item_title,
      status: item.department === "IT & Company Assets" ? "flagged" : "pending",
      remarks:
        item.department === "IT & Company Assets"
          ? "SSO/VPN revoked immediately. Company laptop (Asset #SG-LP-119) still pending physical return."
          : item.department === "Supervisor / Operations"
            ? "Pending supervisor verification of repository & ticket handover."
            : null,
      cleared_by: null,
      cleared_at: null,
    }))
  );

  console.log(
    `✓ Upserted 3 Offboarding Cases: Miguel (${miguelCaseId.slice(0, 8)}…), Angela (${angelaCaseId.slice(0, 8)}…), Paolo (${paoloCaseId.slice(0, 8)}… linked to ${IR_CASE_NUMBERS.paolo}).\n`
  );

  // ==========================================================================
  // 8. Print Clean Summary Table
  // ==========================================================================
  console.log("==========================================================================");
  console.log(`SEED SUMMARY — ${tenantName} (Team Lead: ${jayFullName} / ${jayProfile.email})`);
  console.log(`Demo Password (all seeded accounts): ${DEMO_PASSWORD}`);
  console.log("==========================================================================");
  console.table([
    {
      Employee: `${ramon.spec.firstName} ${ramon.spec.lastName}`,
      Email: ramon.spec.email,
      EmpNo: ramon.spec.employeeNumber,
      ReportsTo: jayFullName,
      Module: "Incident Report",
      CaseOrStatus: `${IR_CASE_NUMBERS.ramon} (draft)`,
      IR_ID: ramonIrId.slice(0, 8),
    },
    {
      Employee: `${camille.spec.firstName} ${camille.spec.lastName}`,
      Email: camille.spec.email,
      EmpNo: camille.spec.employeeNumber,
      ReportsTo: jayFullName,
      Module: "Incident Report",
      CaseOrStatus: `${IR_CASE_NUMBERS.camille} (nte_issued)`,
      IR_ID: camilleIrId.slice(0, 8),
    },
    {
      Employee: `${miguel.spec.firstName} ${miguel.spec.lastName}`,
      Email: miguel.spec.email,
      EmpNo: miguel.spec.employeeNumber,
      ReportsTo: jayFullName,
      Module: "Offboarding",
      CaseOrStatus: "voluntary_resignation / clearance_in_progress (0/4 cleared)",
      IR_ID: "-",
    },
    {
      Employee: `${angela.spec.firstName} ${angela.spec.lastName}`,
      Email: angela.spec.email,
      EmpNo: angela.spec.employeeNumber,
      ReportsTo: jayFullName,
      Module: "Offboarding",
      CaseOrStatus: "voluntary_resignation / clearance_in_progress (3/4 cleared)",
      IR_ID: "-",
    },
    {
      Employee: `${paolo.spec.firstName} ${paolo.spec.lastName}`,
      Email: paolo.spec.email,
      EmpNo: paolo.spec.employeeNumber,
      ReportsTo: jayFullName,
      Module: "IR → Offboarding",
      CaseOrStatus: `${IR_CASE_NUMBERS.paolo} (resolved/termination) → just_cause_termination`,
      IR_ID: paoloIrId.slice(0, 8),
    },
  ]);
}

runSeed().catch((err) => {
  console.error("❌ Seed failed:", err);
  process.exit(1);
});
