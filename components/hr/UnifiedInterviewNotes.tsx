"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, ListChecks, Loader2, Mic, MicOff, RotateCcw } from "lucide-react";
import type { AiInterviewMinutes } from "@/lib/interview-minutes";

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export interface UnifiedInterviewNotesProps {
  interviewId: string;
  value: string;
  onChange: (nextValue: string) => void;
  status?: "saved" | "saving" | "error";
  label?: string;
  placeholder?: string;
  rows?: number;
  disabled?: boolean;
  compact?: boolean;
  interviewType?: "hr_interview" | "technical_interview";
  candidateName?: string;
  jobTitle?: string;
  onAiMinutesGenerated?: (minutes: AiInterviewMinutes) => void;
  onConfirmComplete?: () => void;
  isConfirmingComplete?: boolean;
}

export function formatMinutesAsStructuredNotes(minutes: AiInterviewMinutes): string {
  const sections: string[] = [];

  if (minutes.summary?.trim()) {
    sections.push(`Summary:\n${minutes.summary.trim()}`);
  }
  if (minutes.key_discussion_points.length > 0) {
    sections.push(
      `Key Takeaways:\n${minutes.key_discussion_points.map((pt) => `- ${pt}`).join("\n")}`
    );
  }
  if (minutes.candidate_strengths.length > 0) {
    sections.push(
      `Strengths:\n${minutes.candidate_strengths.map((st) => `- ${st}`).join("\n")}`
    );
  }
  if (minutes.red_flags.length > 0) {
    sections.push(
      `Concerns / Follow-ups:\n${minutes.red_flags.map((rf) => `- ${rf}`).join("\n")}`
    );
  }
  if (minutes.recommended_next_steps?.trim()) {
    sections.push(`Recommendation:\n${minutes.recommended_next_steps.trim()}`);
  }

  return sections.join("\n\n");
}

export default function UnifiedInterviewNotes({
  interviewId,
  value,
  onChange,
  status,
  label = "Interview Notes",
  placeholder = "Type or dictate interview notes...",
  rows = 5,
  disabled = false,
  compact = false,
  interviewType = "hr_interview",
  candidateName,
  jobTitle,
  onAiMinutesGenerated,
  onConfirmComplete,
  isConfirmingComplete = false,
}: UnifiedInterviewNotesProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const listeningDesiredRef = useRef(false);
  const latestValueRef = useRef(value);
  const onChangeRef = useRef(onChange);

  const [speechSupported, setSpeechSupported] = useState(true);
  const [isListening, setIsListening] = useState(false);
  const [interimText, setInterimText] = useState("");
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [previousNotes, setPreviousNotes] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    latestValueRef.current = value;
  }, [value]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    if (!win.SpeechRecognition && !win.webkitSpeechRecognition) {
      setSpeechSupported(false);
    }
    return () => {
      listeningDesiredRef.current = false;
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore cleanup stop errors
      }
    };
  }, []);

  useEffect(() => {
    setPreviousNotes(null);
    setErrorMsg(null);
  }, [interviewId]);

  const insertDictatedText = (dictated: string) => {
    const trimmed = dictated.trim();
    if (!trimmed) return;

    const current = latestValueRef.current;
    const el = textareaRef.current;

    if (el && typeof el.selectionStart === "number" && typeof el.selectionEnd === "number") {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const before = current.slice(0, start);
      const after = current.slice(end);
      const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
      const needsTrailingSpace = after.length > 0 && !/^\s/.test(after);
      const insertion = `${needsLeadingSpace ? " " : ""}${trimmed}${needsTrailingSpace ? " " : ""}`;
      const next = `${before}${insertion}${after}`;
      latestValueRef.current = next;
      onChangeRef.current(next);
      window.requestAnimationFrame(() => {
        if (textareaRef.current) {
          const cursor = start + insertion.length;
          textareaRef.current.setSelectionRange(cursor, cursor);
        }
      });
      return;
    }

    const separator = current && !/\s$/.test(current) ? " " : "";
    const next = `${current}${separator}${trimmed}`;
    latestValueRef.current = next;
    onChangeRef.current(next);
  };

  const toggleDictation = () => {
    if (disabled || typeof window === "undefined") return;
    setErrorMsg(null);

    if (isListening) {
      listeningDesiredRef.current = false;
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore stop errors
      }
      setIsListening(false);
      setInterimText("");
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      setSpeechSupported(false);
      return;
    }

    if (!recognitionRef.current) {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = "en-US";

      rec.onresult = (rawEvent: unknown) => {
        const event = rawEvent as {
          resultIndex?: number;
          results?: ArrayLike<{
            isFinal?: boolean;
            0?: { transcript?: string };
          }>;
        };
        if (!event.results) return;
        let finalChunk = "";
        let interimChunk = "";
        for (let i = event.resultIndex ?? 0; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res?.[0]?.transcript ?? "";
          if (res?.isFinal) {
            finalChunk += `${text} `;
          } else {
            interimChunk += text;
          }
        }
        if (finalChunk.trim()) {
          insertDictatedText(finalChunk);
        }
        setInterimText(interimChunk.trim());
      };

      rec.onerror = () => {
        setIsListening(false);
        listeningDesiredRef.current = false;
        setInterimText("");
      };

      rec.onend = () => {
        setInterimText("");
        if (listeningDesiredRef.current) {
          try {
            rec.start();
          } catch {
            setIsListening(false);
            listeningDesiredRef.current = false;
          }
        } else {
          setIsListening(false);
        }
      };

      recognitionRef.current = rec;
    }

    try {
      listeningDesiredRef.current = true;
      recognitionRef.current.start();
      setIsListening(true);
    } catch {
      listeningDesiredRef.current = false;
      setIsListening(false);
      setErrorMsg("Unable to start microphone dictation.");
    }
  };

  const handleSummarizeWithAi = async () => {
    const raw = value.trim();
    if (!raw) {
      setErrorMsg("Type or dictate some notes first before summarizing with AI.");
      return;
    }

    setErrorMsg(null);
    setIsSummarizing(true);
    try {
      const response = await fetch(
        `/api/interviews/${encodeURIComponent(interviewId)}/generate-minutes`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            manualNotes: raw,
            transcript: raw,
            interviewType,
            candidateName,
            jobTitle,
          }),
        }
      );

      const payload = (await response.json().catch(() => ({}))) as {
        minutes?: AiInterviewMinutes;
        error?: string;
      };

      if (!response.ok || !payload.minutes) {
        throw new Error(payload.error || "Failed to summarize interview notes.");
      }

      const formatted = formatMinutesAsStructuredNotes(payload.minutes);
      if (formatted) {
        setPreviousNotes(value);
        onChange(formatted);
      }
      onAiMinutesGenerated?.(payload.minutes);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to summarize interview notes."
      );
    } finally {
      setIsSummarizing(false);
    }
  };

  const handleRevertNotes = () => {
    if (previousNotes === null) return;
    onChange(previousNotes);
    setPreviousNotes(null);
    setErrorMsg(null);
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-[0.12em] text-slate-500">
          {label}
        </span>

        <div className="flex flex-wrap items-center gap-1.5">
          {status ? (
            <span className="mr-1 text-[10px] font-medium text-slate-400">
              {status === "saving"
                ? "Auto-saving..."
                : status === "error"
                  ? "Save failed"
                  : "Auto-saved"}
            </span>
          ) : null}

          <button
            type="button"
            onClick={toggleDictation}
            disabled={disabled || !speechSupported}
            title={
              speechSupported
                ? isListening
                  ? "Stop speech-to-text dictation"
                  : "Start speech-to-text dictation"
                : "Speech recognition is not supported in this browser"
            }
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              isListening
                ? "border-rose-300 bg-rose-50 text-rose-700"
                : "border-slate-200 bg-white text-[#1E1B4B] hover:bg-slate-50"
            } disabled:cursor-not-allowed disabled:opacity-50`}
          >
            {isListening ? (
              <>
                <span className="h-2 w-2 animate-pulse rounded-full bg-rose-600" />
                <span>Stop Mic</span>
              </>
            ) : speechSupported ? (
              <>
                <Mic className="h-3.5 w-3.5" />
                <span>Dictate</span>
              </>
            ) : (
              <>
                <MicOff className="h-3.5 w-3.5" />
                <span>Mic Unavailable</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void handleSummarizeWithAi()}
            disabled={disabled || isSummarizing || !value.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E1B4B] px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-[#1E1B4B]/90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isSummarizing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Summarizing...</span>
              </>
            ) : (
              <>
                <ListChecks className="h-3.5 w-3.5" />
                <span>Summarize &amp; Structure with AI</span>
              </>
            )}
          </button>

          {previousNotes !== null ? (
            <button
              type="button"
              onClick={handleRevertNotes}
              disabled={disabled || isSummarizing}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-50"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Revert to original notes</span>
            </button>
          ) : null}
        </div>
      </div>

      <textarea
        ref={textareaRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={compact ? 4 : rows}
        disabled={disabled}
        placeholder={placeholder}
        className="w-full resize-y rounded-xl border border-slate-200 bg-[#F8F9FC] p-3 text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-[#1E1B4B] focus:bg-white focus:ring-2 focus:ring-[#1E1B4B]/15 disabled:opacity-60"
      />

      {isListening && interimText ? (
        <p className="rounded-lg border border-indigo-100 bg-indigo-50/60 px-2.5 py-1.5 text-xs italic text-[#1E1B4B]">
          Listening: {interimText}
        </p>
      ) : null}

      {errorMsg ? (
        <p className="text-xs font-medium text-rose-600">{errorMsg}</p>
      ) : null}

      {onConfirmComplete ? (
        <button
          type="button"
          onClick={onConfirmComplete}
          disabled={disabled || isConfirmingComplete}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isConfirmingComplete ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Confirming...</span>
            </>
          ) : (
            <>
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Confirm Interview Completed</span>
            </>
          )}
        </button>
      ) : null}
    </div>
  );
}
