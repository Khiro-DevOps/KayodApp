"use client";

import { useEffect, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, Eye, FileText, Pencil, Trash2, X } from "lucide-react";
import type { Resume } from "@/lib/types";
import { deleteResume } from "@/app/(dashboard)/resume/delete-resume";

interface ResumeCardProps {
  resume: Resume;
  isSelected?: boolean;
  onSelect: (resume: Resume) => void;
  onRenamed?: (id: string, nextTitle: string) => void;
  onDeleted?: (id: string) => void;
}

export default function ResumeCard({
  resume,
  isSelected = false,
  onSelect,
  onRenamed,
  onDeleted,
}: ResumeCardProps) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  const [isEditing, setIsEditing] = useState(false);
  const [displayTitle, setDisplayTitle] = useState(resume.title || "Untitled Resume");
  const [draftTitle, setDraftTitle] = useState(resume.title || "");
  const [savingRename, setSavingRename] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (!isDeleteModalOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !deleting) {
        setIsDeleteModalOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isDeleteModalOpen, deleting]);

  useEffect(() => {
    setDisplayTitle(resume.title || "Untitled Resume");
    if (!isEditing) {
      setDraftTitle(resume.title || "");
    }
  }, [resume.title, isEditing]);

  async function handleRename() {
    if (savingRename) return;
    const trimmed = draftTitle.trim();
    if (!trimmed || trimmed === displayTitle) {
      setIsEditing(false);
      setDraftTitle(displayTitle);
      return;
    }

    const previousTitle = displayTitle;
    setDisplayTitle(trimmed);
    setIsEditing(false);
    setSavingRename(true);
    onRenamed?.(resume.id, trimmed);

    try {
      const res = await fetch(`/api/resume/${resume.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: trimmed }),
      });

      if (res.ok) {
        startTransition(() => {
          router.refresh();
        });
      } else {
        setDisplayTitle(previousTitle);
        setDraftTitle(previousTitle);
      }
    } catch {
      setDisplayTitle(previousTitle);
      setDraftTitle(previousTitle);
    } finally {
      setSavingRename(false);
    }
  }

  async function handleDelete() {
    if (deleting) return;
    setDeleteError(null);
    setDeleting(true);

    try {
      const formData = new FormData();
      formData.set("resume_id", resume.id);
      await deleteResume(formData);
      setIsDeleteModalOpen(false);
      onDeleted?.(resume.id);
      startTransition(() => {
        router.refresh();
      });
    } catch (err) {
      console.error("Delete failed:", err);
      setDeleteError(
        err instanceof Error ? err.message : "Failed to delete resume.",
      );
      setDeleting(false);
    }
  }

  return (
    <>
      <div
        onClick={() => !isEditing && !deleting && onSelect({ ...resume, title: displayTitle })}
        className={`group relative min-w-0 rounded-2xl border p-3.5 sm:p-4 transition-colors duration-150 ${
          deleting ? "opacity-50 pointer-events-none" : "cursor-pointer"
        } ${
          isSelected
            ? "border-[#1E1B4B]/40 bg-[#EDE9F9]/60 shadow-xs"
            : "border-[#1E1B4B]/[0.08] bg-[#F8F9FC] hover:border-[#1E1B4B]/25 hover:bg-white"
        }`}
      >
        <div className="flex flex-col gap-3">
          {/* Top Row: Icon + Title/Meta + Top-Right Edit Pencil */}
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EDE9F9] text-[#1E1B4B]">
                <FileText className="h-5 w-5" />
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex min-h-[30px] items-center">
                  {isEditing ? (
                    <div
                      className="flex w-full items-center gap-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        value={draftTitle}
                        onChange={(e) => setDraftTitle(e.target.value)}
                        aria-label="Resume title"
                        className="h-[30px] min-w-0 flex-1 rounded-lg border border-[#1E1B4B]/25 bg-white px-2.5 text-sm font-semibold text-[#1E1B4B] outline-none focus:border-[#1E1B4B]"
                        autoFocus
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void handleRename();
                          }
                          if (e.key === "Escape") {
                            setDraftTitle(displayTitle);
                            setIsEditing(false);
                          }
                        }}
                      />
                      <button
                        type="button"
                        aria-label="Save resume name"
                        onClick={() => void handleRename()}
                        className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg bg-[#1E1B4B] text-white hover:bg-[#2a2666]"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Cancel rename"
                        onClick={() => {
                          setDraftTitle(displayTitle);
                          setIsEditing(false);
                        }}
                        className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <p className="truncate text-sm font-semibold text-[#1E1B4B]">
                      {displayTitle}
                    </p>
                  )}
                </div>

                <div className="mt-0.5 flex flex-wrap items-center gap-2">
                  <span className="text-xs text-slate-500">
                    {new Date(resume.created_at).toLocaleDateString("en-PH", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}
                  </span>
                  {resume.is_primary && (
                    <span className="rounded-full bg-[#EDE9F9] px-2 py-0.5 text-[10px] font-bold text-[#1E1B4B]">
                      Primary
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Top-right Edit Pencil Icon */}
            {!isEditing && (
              <button
                type="button"
                aria-label="Rename resume"
                title="Rename resume"
                disabled={deleting}
                onClick={(e) => {
                  e.stopPropagation();
                  setDraftTitle(displayTitle);
                  setIsEditing(true);
                }}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-transparent text-slate-500 transition-colors hover:border-[#1E1B4B]/10 hover:bg-[#EDE9F9] hover:text-[#1E1B4B] disabled:opacity-40"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Bottom Row: Preview + Delete */}
          <div
            className="flex items-center justify-end gap-2 border-t border-[#1E1B4B]/[0.06] pt-2.5"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => onSelect({ ...resume, title: displayTitle })}
              className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#EDE9F9] px-3 text-xs font-semibold text-[#1E1B4B] transition-colors hover:bg-[#1E1B4B] hover:text-white sm:flex-none"
            >
              <Eye className="h-3.5 w-3.5" />
              <span>Preview</span>
            </button>

            <button
              type="button"
              aria-label="Delete resume"
              title="Delete resume"
              disabled={deleting}
              onClick={() => {
                setDeleteError(null);
                setIsDeleteModalOpen(true);
              }}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-transparent text-rose-500 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {isDeleteModalOpen && typeof document !== "undefined"
        ? createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby={`delete-resume-title-${resume.id}`}
              onClick={() => {
                if (!deleting) setIsDeleteModalOpen(false);
              }}
              className="fixed inset-0 z-[130] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
              >
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
                    <AlertTriangle className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3
                      id={`delete-resume-title-${resume.id}`}
                      className="text-base font-bold text-[#1E1B4B]"
                    >
                      Remove Resume?
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      Are you sure you want to remove{" "}
                      <span className="font-semibold text-[#1E1B4B]">
                        &ldquo;{displayTitle}&rdquo;
                      </span>
                      ? This frees up your saved resume slot. Any job applications
                      already submitted with this resume will keep access to it.
                    </p>
                  </div>
                </div>

                {deleteError && (
                  <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                    {deleteError}
                  </p>
                )}

                <div className="mt-5 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => setIsDeleteModalOpen(false)}
                    className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void handleDelete()}
                    className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-700 disabled:opacity-50"
                  >
                    {deleting ? "Removing..." : "Remove Resume"}
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
