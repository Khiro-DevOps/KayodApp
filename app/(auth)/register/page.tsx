import type { Metadata } from "next";
import { Suspense } from "react";

export const metadata: Metadata = {
  title: "Sign Up",
};
import { redirect } from "next/navigation";
import { getAdminClient } from "@/lib/supabase/admin";
import { PH_CITIES, PH_PROVINCES } from "@/lib/ph-locations";
import { AuthOrbitalRings } from "@/components/auth/AuthShowcase";
import ApplicantRegisterForm, {
  type CityOption,
  type ProvinceOption,
} from "@/components/auth/applicant-register-form";

export const dynamic = "force-dynamic";

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string }>;
}) {
  const resolvedParams = await searchParams;
  const inviteToken =
    typeof resolvedParams?.invite === "string" ? resolvedParams.invite.trim() : null;

  if (inviteToken) {
    redirect(`/register/hr?invite=${encodeURIComponent(inviteToken)}`);
  }

  let provinces: ProvinceOption[] = [];
  let cities: CityOption[] = [];

  try {
    const admin = getAdminClient();
    const [{ data: dbProvinces }, { data: dbCities }] = await Promise.all([
      admin.from("provinces").select("id, name").order("name").returns<ProvinceOption[]>(),
      admin
        .from("cities")
        .select("id, name, province_id")
        .order("name")
        .returns<CityOption[]>(),
    ]);
    provinces = dbProvinces ?? [];
    cities = dbCities ?? [];
  } catch {
    provinces = [];
    cities = [];
  }

  if (provinces.length === 0 || cities.length === 0) {
    provinces = PH_PROVINCES;
    cities = PH_CITIES;
  }

  return (
    <Suspense>
      <div className="relative flex min-h-[calc(100dvh-3rem)] w-full flex-col items-center justify-start overflow-y-auto pb-[calc(2rem+env(safe-area-inset-bottom))] lg:justify-center lg:py-4">
        <AuthOrbitalRings />
        <ApplicantRegisterForm provinces={provinces} cities={cities} />
      </div>
    </Suspense>
  );
}
