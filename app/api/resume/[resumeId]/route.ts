import { NextRequest, NextResponse, after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { invalidateStaleMatchScores } from "@/lib/matching-cache";
import {
  buildResumeEmbeddingText,
  formatPgVector,
  generateDocumentEmbedding,
} from "@/lib/matching/embeddings";
import { structureAndEmbedResume } from "@/lib/matching/resume-structure-service";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ resumeId: string }> }
) {
  try {
    const { resumeId } = await context.params;
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      title?: string;
      content_text?: string;
    };

    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (typeof body.title === "string" && body.title.trim()) {
      updates.title = body.title.trim();
    }
    if (typeof body.content_text === "string" && body.content_text.trim()) {
      updates.content_text = body.content_text.trim();
    }

    const { data, error } = await supabase
      .from("resumes")
      .update(updates)
      .eq("id", resumeId)
      .eq("candidate_id", user.id)
      .is("deleted_at", null)
      .select()
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (!data) {
      return NextResponse.json({ error: "Resume not found" }, { status: 404 });
    }

    after(async () => {
      try {
        const result = await structureAndEmbedResume({
          resumeId,
          candidateId: user.id,
        });

        // Builder-managed resumes skip restructuring; still refresh embedding on edit.
        if (result.skipped) {
          const updatedEmbeddingVector = await generateDocumentEmbedding(
            buildResumeEmbeddingText(data)
          );
          const formattedUpdatedEmbedding = formatPgVector(updatedEmbeddingVector);
          if (formattedUpdatedEmbedding) {
            await supabase
              .from("resumes")
              .update({ embedding: formattedUpdatedEmbedding })
              .eq("id", resumeId)
              .eq("candidate_id", user.id);
          }
        }

        await invalidateStaleMatchScores({
          applicantId: user.id,
          clearApplicationScores: true,
        });
      } catch (bgErr) {
        console.error("[resume PATCH] Background structure/embed failed:", bgErr);
      }
    });

    return NextResponse.json({ resume: data }, { status: 200 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update resume" },
      { status: 500 }
    );
  }
}
