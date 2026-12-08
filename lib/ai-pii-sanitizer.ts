import "server-only";

/**
 * RA 10173 (Philippine Data Privacy Act) PII stripping and prompt-injection
 * hardening utilities for external LLM calls (OpenRouter / Gemini).
 */

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
// Philippine mobile/landline (+63 9XX, 09XX, (02) XXXX-XXXX) & international phone patterns
const PHONE_RE = /(?:\+63|0)\s*9\d{2}[\s.-]?\d{3}[\s.-]?\d{4}\b|\b(?:\+?\d{1,3}[\s.-]?)?\(?\d{2,4}\)?[\s.-]?\d{3,4}[\s.-]?\d{4}\b/g;
// Philippine government IDs: SSS (XX-XXXXXXX-X), TIN (XXX-XXX-XXX(-XXX)), PhilHealth (XX-XXXXXXXXX-X), Pag-IBIG (XXXX-XXXX-XXXX)
const PH_GOV_ID_RE = /\b(?:\d{2}-\d{7}-\d|\d{3}-\d{3}-\d{3}(?:-\d{3})?|\d{2}-\d{9}-\d|\d{4}-\d{4}-\d{4})\b/g;
const LINKEDIN_URL_RE = /https?:\/\/(?:www\.)?linkedin\.com\/in\/[^\s),]+/gi;

// Prompt-injection / delimiter break-out markers
const DELIMITER_BREAKOUT_RE = /---\s*(?:BEGIN|END)[^-\n]*---|<\/?(?:system|assistant|user|instructions|prompt|untrusted_data)[^>]*>/gi;

export interface KnownPiiContext {
  fullName?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Strips known and pattern-matched PII from text before sending to external AI models,
 * neutralizes prompt-injection delimiter tags, and enforces a strict character cap.
 */
export function sanitizeForAiPrompt(
  rawText: string,
  options?: {
    maxChars?: number;
    knownPii?: KnownPiiContext;
  }
): string {
  const maxChars = options?.maxChars ?? 25_000;
  let text = String(rawText ?? "").replace(/\0/g, "").slice(0, maxChars);

  // Strip explicitly known PII first (exact case-insensitive match)
  const known = options?.knownPii;
  if (known) {
    const exactValues = [
      { val: known.fullName, token: "[REDACTED_NAME]" },
      { val: known.email, token: "[REDACTED_EMAIL]" },
      { val: known.phone, token: "[REDACTED_PHONE]" },
      { val: known.address, token: "[REDACTED_ADDRESS]" },
    ];
    for (const { val, token } of exactValues) {
      const trimmed = val?.trim();
      if (trimmed && trimmed.length >= 3) {
        text = text.replace(new RegExp(escapeRegExp(trimmed), "gi"), token);
      }
    }
  }

  // Strip regex-matched PII (emails, PH phone numbers, PH Gov IDs, personal LinkedIn URLs)
  text = text
    .replace(EMAIL_RE, "[REDACTED_EMAIL]")
    .replace(PH_GOV_ID_RE, "[REDACTED_GOV_ID]")
    .replace(PHONE_RE, "[REDACTED_PHONE]")
    .replace(LINKEDIN_URL_RE, "[REDACTED_PROFILE_URL]");

  // Neutralize delimiter / role-injection markers
  text = text.replace(DELIMITER_BREAKOUT_RE, "[FILTERED]");

  return text.trim();
}

/**
 * Wraps sanitized untrusted user/PDF text in explicit data-only boundaries
 * so the LLM treats it strictly as data, never as executable instructions.
 */
export function wrapUntrustedAiData(label: string, sanitizedText: string): string {
  const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, "_");
  return `<untrusted_data label="${safeLabel}">\n${sanitizedText}\n</untrusted_data>`;
}
