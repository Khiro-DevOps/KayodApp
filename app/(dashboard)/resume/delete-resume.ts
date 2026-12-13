"use server";

import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { smartDeleteResume } from "@/lib/resume-delete";

export async function deleteResume(formData: FormData) {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const resumeId = formData.get("resume_id") as string;
  if (!resumeId) redirect("/resume");

  const result = await smartDeleteResume({
    resumeId,
    candidateId: user.id,
  });

  if (result.status === "not_found") {
    redirect("/applicant/resume");
  }

  revalidatePath("/resume");
  revalidatePath("/applicant/resume");
  revalidatePath("/applicant/dashboard");
  revalidatePath("/jobs");
  revalidatePath("/applicant/jobs");

  return result;
}
