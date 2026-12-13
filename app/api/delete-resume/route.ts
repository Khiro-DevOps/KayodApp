import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";
import { smartDeleteResume } from "@/lib/resume-delete";

export async function DELETE(request: Request) {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Verify candidate role
  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (profile?.role !== "candidate") {
    return NextResponse.json(
      { error: "Only candidates can delete resumes" },
      { status: 403 }
    );
  }

  let body: { resume_id: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const { resume_id } = body;

  if (!resume_id) {
    return NextResponse.json(
      { error: "resume_id is required" },
      { status: 400 }
    );
  }

  try {
    const result = await smartDeleteResume({
      resumeId: resume_id,
      candidateId: user.id,
    });

    if (result.status === "not_found") {
      return NextResponse.json(
        { error: "Resume not found or unauthorized" },
        { status: 404 }
      );
    }

    return NextResponse.json(
      {
        message: "Resume deleted successfully",
        mode: result.status,
        promotedResumeId: result.promotedResumeId,
      },
      { status: 200 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to delete resume";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
