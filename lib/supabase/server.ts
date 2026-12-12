import { cache } from "react";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import 'server-only';
import type { User } from '@supabase/supabase-js';
import type { Employee, Profile } from '@/lib/types';
import { getAdminClient } from '@/lib/supabase/admin';
import { resolveUserRoutingContext, type UserRoutingContext } from '@/lib/offboarding-server';

export const createClient = cache(async () => {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Ignore in Server Components
          }
        },
      },
    }
  );
});

/**
 * Request-deduplicated Supabase Auth user lookup.
 * Prevents duplicate auth round-trips when both layout.tsx and page.tsx run on the same navigation.
 */
export const getCachedUser = cache(async (): Promise<User | null> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user ?? null;
});

const CACHED_PROFILE_COLUMNS =
  "id, role, first_name, last_name, email, phone, avatar_url, date_of_birth, address, city, country, work_setup, work_location_id, city_id, province_id, tenant_id, created_at, updated_at";

/**
 * Request-deduplicated profile lookup for the authenticated user.
 */
export const getCachedProfile = cache(async (userId: string): Promise<Profile | null> => {
  const supabase = await createClient();
  const { data } = await supabase
    .from("profiles")
    .select(CACHED_PROFILE_COLUMNS)
    .eq("id", userId)
    .maybeSingle<Profile>();
  return data ?? null;
});

/**
 * Request-deduplicated latest employee record lookup (admin client, explicit ownership filter by profile_id).
 */
export const getCachedEmployee = cache(async (userId: string): Promise<
  (Employee & { departments?: { id?: string; name: string } | null }) | null
> => {
  const admin = getAdminClient();
  const { data } = await admin
    .from("employees")
    .select(
      "id, tenant_id, profile_id, application_id, department_id, reports_to, job_level, employee_number, job_title, employment_type, employment_status, start_date, probation_end_date, end_date, base_salary, pay_frequency, currency, work_location_id, work_mode, shift_start, shift_end, work_days, created_at, updated_at, departments(id, name)"
    )
    .eq("profile_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  return (data as (Employee & { departments?: { id?: string; name: string } | null }) | null) ?? null;
});

/**
 * Request-deduplicated routing context lookup (shared between ApplicantLayout and applicant pages).
 */
export const getCachedRoutingContext = cache(
  async (userId: string, authRole?: string | null): Promise<UserRoutingContext> => {
    return resolveUserRoutingContext(userId, authRole);
  }
);

export const getAuthUser = cache(async (): Promise<{
  id: string;
  email: string;
  profile: Profile;
  employee: Employee | null;
} | null> => {
  const user = await getCachedUser();
  if (!user) return null;

  const [profile, employee] = await Promise.all([
    getCachedProfile(user.id),
    getCachedEmployee(user.id),
  ]);

  if (!profile) return null;

  return {
    id: user.id,
    email: user.email!,
    profile,
    employee: ['employee', 'hr_manager', 'admin'].includes(profile.role) ? employee : null,
  };
});