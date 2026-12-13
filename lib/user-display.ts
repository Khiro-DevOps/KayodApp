export interface UserIdentityInput {
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
  email?: string | null;
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Resolves a real user display name from profile fields, auth user_metadata,
 * and email prefix so pages never fall back to generic labels like "Employee Profile".
 */
export function resolveUserDisplayName(
  primary?: UserIdentityInput | null,
  fallback?: UserIdentityInput | null
): string {
  const first = clean(primary?.firstName) || clean(fallback?.firstName);
  const last = clean(primary?.lastName) || clean(fallback?.lastName);
  const combined = [first, last].filter(Boolean).join(" ").trim();
  if (combined) return combined;

  const full = clean(primary?.fullName) || clean(fallback?.fullName);
  if (full) return full;

  const email = clean(primary?.email) || clean(fallback?.email);
  if (email) {
    const handle = email.split("@")[0]?.trim() ?? "";
    if (handle) return handle;
  }

  return "User";
}

/**
 * Computes consistent 2-letter initials matching the top-right header avatar.
 */
export function computeUserInitials(
  primary?: UserIdentityInput | null,
  fallback?: UserIdentityInput | null
): string {
  const first = clean(primary?.firstName) || clean(fallback?.firstName);
  const last = clean(primary?.lastName) || clean(fallback?.lastName);

  if (first && last) {
    return `${first[0]}${last[0]}`.toUpperCase();
  }

  const displayName = resolveUserDisplayName(primary, fallback);
  const parts = displayName
    .split(/[\s._-]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }

  return "U";
}
