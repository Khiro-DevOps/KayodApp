import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = {
  title: "Applicant Sign Up",
};

export default async function LegacyApplicantRegisterRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const resolved = await searchParams;
  const sp = new URLSearchParams();

  for (const [key, value] of Object.entries(resolved)) {
    if (typeof value === "string" && value.trim()) {
      sp.set(key, value);
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (item.trim()) sp.append(key, item);
      }
    }
  }

  const qs = sp.toString();
  redirect(qs ? `/register?${qs}` : "/register");
}
