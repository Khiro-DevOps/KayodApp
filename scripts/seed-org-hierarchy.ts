import * as dotenv from "dotenv";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

// ============================================================================
// Constants
// ============================================================================

const SG_TENANT_ID = "d4daade6-70b7-4dc3-9049-5e7b3fde52c0";
const EXECUTIVE_EMAIL = "bry1@gmail.com";

interface EmployeeRecord {
  id: string;
  employee_number: string | null;
  profile_id: string | null;
  job_title: string | null;
  job_level: string | null;
  department_id: string | null;
  reports_to: string | null;
  employment_status: string | null;
  work_location_id: string | null;
  department: { id: string; name: string } | Array<{ id: string; name: string }> | null;
  profile:
    | {
        id: string;
        first_name: string | null;
        last_name: string | null;
        email: string | null;
        role: string | null;
        hr_role: string | null;
      }
    | Array<{
        id: string;
        first_name: string | null;
        last_name: string | null;
        email: string | null;
        role: string | null;
        hr_role: string | null;
      }>
    | null;
}

function getAdminClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function unwrap<T>(val: T | T[] | null | undefined): T | null {
  if (!val) return null;
  return Array.isArray(val) ? (val[0] ?? null) : val;
}

function fullNameOf(emp: EmployeeRecord): string {
  const prof = unwrap(emp.profile);
  return (
    [prof?.first_name, prof?.last_name].filter(Boolean).join(" ").trim() ||
    emp.employee_number ||
    emp.id.slice(0, 8)
  );
}

// ============================================================================
// Main Runner
// ============================================================================

async function runHierarchySeed(): Promise<void> {
  const admin = getAdminClient();
  console.log("🏢 Auditing & aligning SG Engineering 3-track Org Hierarchy...\n");

  // 1. Resolve Executive / HR Admin Head (Bryan Sumalinog)
  const { data: execProfile, error: execProfErr } = await admin
    .from("profiles")
    .select("id, email, first_name, last_name, tenant_id")
    .eq("tenant_id", SG_TENANT_ID)
    .eq("email", EXECUTIVE_EMAIL)
    .maybeSingle<{
      id: string;
      email: string;
      first_name: string | null;
      last_name: string | null;
      tenant_id: string;
    }>();

  if (execProfErr || !execProfile) {
    throw new Error(
      `Executive HR Admin (${EXECUTIVE_EMAIL}) not found in SG Engineering: ${execProfErr?.message ?? "missing"}`
    );
  }

  // Resolve departments & primary branch
  const [{ data: depts }, { data: branch }] = await Promise.all([
    admin.from("departments").select("id, name"),
    admin
      .from("office_branches")
      .select("id")
      .eq("tenant_id", SG_TENANT_ID)
      .order("is_primary", { ascending: false })
      .limit(1)
      .maybeSingle<{ id: string }>(),
  ]);

  const deptByName = new Map(
    (depts ?? []).map((d) => [(d as { name: string }).name.toLowerCase(), (d as { id: string }).id])
  );
  const hrDeptId = deptByName.get("human resources") ?? null;
  const dataAiDeptId = deptByName.get("data & ai") ?? null;
  const engDeptId = deptByName.get("engineering") ?? null;
  const qaDeptId = deptByName.get("quality assurance") ?? null;
  const opsDeptId = deptByName.get("operations") ?? null;
  const prodAnalyticsDeptId = deptByName.get("product & analytics") ?? null;

  // Ensure Executive / HR Admin Head has an active employee record (without touching his profiles.role)
  const { data: existingExecEmp } = await admin
    .from("employees")
    .select("id")
    .eq("profile_id", execProfile.id)
    .eq("tenant_id", SG_TENANT_ID)
    .maybeSingle<{ id: string }>();

  let execEmployeeId: string;
  if (existingExecEmp) {
    execEmployeeId = existingExecEmp.id;
    await admin
      .from("employees")
      .update({
        job_title: "HR & Operations Director",
        job_level: "manager",
        department_id: hrDeptId,
        reports_to: null,
        employment_status: "active",
        is_active: true,
        updated_at: new Date().toISOString(),
      })
      .eq("id", execEmployeeId);
  } else {
    const { data: insertedExec, error: insExecErr } = await admin
      .from("employees")
      .insert({
        tenant_id: SG_TENANT_ID,
        profile_id: execProfile.id,
        employee_number: "EMP-0100",
        department_id: hrDeptId,
        reports_to: null,
        job_level: "manager",
        job_title: "HR & Operations Director",
        employment_type: "full_time",
        employment_status: "active",
        is_active: true,
        start_date: "2025-01-06",
        base_salary: 120000,
        salary: 120000,
        monthly_allowance: 10000,
        attendance_incentive: 0,
        pay_frequency: "semi_monthly",
        pay_basis: "monthly",
        monthly_divisor: 261,
        currency: "PHP",
        work_mode: "hybrid",
        work_location_id: branch?.id ?? null,
        shift_start: "09:00",
        shift_end: "18:00",
        work_days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
        daily_work_modes: {
          Mon: "onsite",
          Tue: "onsite",
          Wed: "onsite",
          Thu: "wfh",
          Fri: "wfh",
          Sat: "off",
          Sun: "off",
        },
      })
      .select("id")
      .single<{ id: string }>();

    if (insExecErr || !insertedExec) {
      throw new Error(`Failed to create executive employee record: ${insExecErr?.message}`);
    }
    execEmployeeId = insertedExec.id;
  }

  // 2. Fetch all active SG Engineering employees
  const { data: rawEmps, error: empErr } = await admin
    .from("employees")
    .select(
      "id, employee_number, profile_id, job_title, job_level, department_id, reports_to, employment_status, work_location_id, department:departments!department_id(id, name), profile:profiles!profile_id(id, first_name, last_name, email, role, hr_role)"
    )
    .eq("tenant_id", SG_TENANT_ID)
    .eq("employment_status", "active")
    .order("employee_number", { ascending: true });

  if (empErr) {
    throw new Error(`Failed to query employees: ${empErr.message}`);
  }

  const employees = (rawEmps ?? []) as EmployeeRecord[];
  const byEmail = new Map<string, EmployeeRecord>();
  for (const e of employees) {
    const email = unwrap(e.profile)?.email?.toLowerCase();
    if (email) byEmail.set(email, e);
  }

  // 3. Identify & configure the 3 Team Leads
  const jayLead = byEmail.get("bry2@gmail.com"); // Track 1: Data & AI
  const carloLead = byEmail.get("carlo.mendoza@demo.kayod.ph"); // Track 2: Software / Full-Stack Engineering
  const joshuaLead = byEmail.get("joshua.lim@demo.kayod.ph"); // Track 3: Operations

  if (!jayLead || !carloLead || !joshuaLead) {
    throw new Error(
      `Missing expected Team Lead candidates (jay=${Boolean(jayLead)}, carlo=${Boolean(carloLead)}, joshua=${Boolean(joshuaLead)})`
    );
  }

  // Configure Team Lead 1: Jay Gomez (Data & AI)
  await admin
    .from("employees")
    .update({
      job_level: "team_lead",
      job_title: "Data & AI Team Lead",
      department_id: dataAiDeptId ?? jayLead.department_id,
      reports_to: execEmployeeId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", jayLead.id);

  // Configure Team Lead 2: Carlo Mendoza (Engineering)
  await admin
    .from("employees")
    .update({
      job_level: "team_lead",
      job_title: "Engineering Team Lead",
      department_id: engDeptId ?? carloLead.department_id,
      reports_to: execEmployeeId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", carloLead.id);

  // Promote Team Lead 3: Joshua Lim (Operations)
  await admin
    .from("employees")
    .update({
      job_level: "team_lead",
      job_title: "Operations Team Lead",
      department_id: opsDeptId ?? joshuaLead.department_id,
      reports_to: execEmployeeId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", joshuaLead.id);

  // Sync departments.manager_id (references profiles.id)
  const deptManagerLinks: Array<{ deptId: string | null; profileId: string | null }> = [
    { deptId: hrDeptId, profileId: execProfile.id },
    { deptId: dataAiDeptId, profileId: unwrap(jayLead.profile)?.id ?? null },
    { deptId: prodAnalyticsDeptId, profileId: unwrap(jayLead.profile)?.id ?? null },
    { deptId: engDeptId, profileId: unwrap(carloLead.profile)?.id ?? null },
    { deptId: qaDeptId, profileId: unwrap(carloLead.profile)?.id ?? null },
    { deptId: opsDeptId, profileId: unwrap(joshuaLead.profile)?.id ?? null },
  ];

  for (const link of deptManagerLinks) {
    if (link.deptId && link.profileId) {
      await admin
        .from("departments")
        .update({ manager_id: link.profileId })
        .eq("id", link.deptId);
    }
  }

  // 4. Align every staff employee's reports_to by department & position
  const leadIds = new Set([execEmployeeId, jayLead.id, carloLead.id, joshuaLead.id]);

  for (const emp of employees) {
    if (leadIds.has(emp.id)) continue;

    const deptName = unwrap(emp.department)?.name?.toLowerCase() ?? "";
    const title = (emp.job_title ?? "").toLowerCase();

    let targetSupervisorId: string;
    if (
      deptName.includes("data") ||
      deptName.includes("analytics") ||
      title.includes("data") ||
      title.includes("bi ") ||
      title.includes("analytics") ||
      title.includes("analyst")
    ) {
      targetSupervisorId = jayLead.id;
    } else if (
      deptName.includes("engineering") ||
      deptName.includes("quality") ||
      deptName.includes("platform") ||
      title.includes("engineer") ||
      title.includes("developer") ||
      title.includes("qa")
    ) {
      targetSupervisorId = carloLead.id;
    } else {
      targetSupervisorId = joshuaLead.id;
    }

    if (emp.reports_to !== targetSupervisorId || emp.job_level !== "staff") {
      const { error: updErr } = await admin
        .from("employees")
        .update({
          reports_to: targetSupervisorId,
          job_level: "staff",
          updated_at: new Date().toISOString(),
        })
        .eq("id", emp.id);
      if (updErr) {
        throw new Error(`Failed to update reports_to for ${fullNameOf(emp)}: ${updErr.message}`);
      }
    }

    // Keep pending leave_requests.supervisor_id aligned with current supervisor
    await admin
      .from("leave_requests")
      .update({ supervisor_id: targetSupervisorId })
      .eq("employee_id", emp.id)
      .in("status", ["pending", "pending_supervisor", "pending_hr"]);
  }

  // 5. Re-query final state & verify zero unassigned non-executive employees
  const { data: finalRaw, error: finalErr } = await admin
    .from("employees")
    .select(
      "id, employee_number, job_title, job_level, department_id, reports_to, employment_status, department:departments!department_id(id, name), profile:profiles!profile_id(id, first_name, last_name, email)"
    )
    .eq("tenant_id", SG_TENANT_ID)
    .eq("employment_status", "active")
    .order("employee_number", { ascending: true });

  if (finalErr) {
    throw new Error(`Failed to re-query final org state: ${finalErr.message}`);
  }

  const finalEmps = (finalRaw ?? []) as EmployeeRecord[];
  const nameByEmpId = new Map(finalEmps.map((e) => [e.id, fullNameOf(e)]));
  const directReportCount = new Map<string, number>();

  for (const e of finalEmps) {
    if (e.reports_to) {
      directReportCount.set(e.reports_to, (directReportCount.get(e.reports_to) ?? 0) + 1);
    }
  }

  const unassignedNonExec = finalEmps.filter((e) => e.id !== execEmployeeId && !e.reports_to);
  if (unassignedNonExec.length > 0) {
    throw new Error(`Found ${unassignedNonExec.length} unassigned non-executive employees!`);
  }

  const teamLeads = finalEmps.filter((e) => e.job_level === "team_lead");

  console.log("==========================================================================");
  console.log("TEAM LEADS SUMMARY — SG Engineering (3 Functional Tracks)");
  console.log("==========================================================================");
  console.table(
    teamLeads.map((tl) => ({
      EmpNo: tl.employee_number,
      TeamLead: fullNameOf(tl),
      Email: unwrap(tl.profile)?.email ?? "-",
      Position: tl.job_title,
      Department: unwrap(tl.department)?.name ?? "-",
      ReportsTo: tl.reports_to ? nameByEmpId.get(tl.reports_to) ?? tl.reports_to : "TOP",
      DirectReports: directReportCount.get(tl.id) ?? 0,
    }))
  );

  console.log("\n==========================================================================");
  console.log(
    `FULL ORG CHART — SG Engineering (${finalEmps.length} Active Employees | Unassigned Staff/TLs: ${unassignedNonExec.length})`
  );
  console.log("==========================================================================");
  console.table(
    finalEmps.map((e) => ({
      EmpNo: e.employee_number,
      Name: fullNameOf(e),
      Email: unwrap(e.profile)?.email ?? "-",
      Level: e.job_level,
      Position: e.job_title,
      Department: unwrap(e.department)?.name ?? "-",
      ReportsTo: e.reports_to ? nameByEmpId.get(e.reports_to) ?? e.reports_to : "EXECUTIVE (TOP)",
    }))
  );
}

runHierarchySeed().catch((err) => {
  console.error("❌ Org hierarchy seed failed:", err);
  process.exit(1);
});
