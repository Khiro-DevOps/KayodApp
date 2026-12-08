import { z } from "zod";

/**
 * Shared server-side Zod validation primitives for Kayod HRIS/ATS.
 * - Emails: trimmed, lowercased, RFC max 254 chars.
 * - Passwords: 8..72 chars (bcrypt upper bound prevents DoS; never trimmed).
 * - Numbers: finite with explicit min/max bounds.
 */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, "Email address must be at most 254 characters.")
  .email("Please enter a valid email address.");

export const loginPasswordSchema = z
  .string()
  .min(1, "Password is required.")
  .max(72, "Password must be at most 72 characters.");

export const signupPasswordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters.")
  .max(72, "Password must be at most 72 characters.");

export const uuidSchema = z.string().trim().uuid("Invalid identifier format.");

export const shortNameSchema = z
  .string()
  .trim()
  .min(1, "This field is required.")
  .max(100, "Must be at most 100 characters.");

export const optionalShortText = (maxLen = 200) =>
  z
    .string()
    .trim()
    .max(maxLen, `Must be at most ${maxLen} characters.`)
    .optional()
    .nullable();

export const boundedReasonSchema = (minLen = 5, maxLen = 1000) =>
  z
    .string()
    .trim()
    .min(minLen, `Please provide at least ${minLen} characters.`)
    .max(maxLen, `Must be at most ${maxLen} characters.`);

export const latitudeSchema = z.coerce
  .number()
  .finite("Latitude must be a finite number.")
  .min(-90, "Latitude must be between -90 and 90.")
  .max(90, "Latitude must be between -90 and 90.");

export const longitudeSchema = z.coerce
  .number()
  .finite("Longitude must be a finite number.")
  .min(-180, "Longitude must be between -180 and 180.")
  .max(180, "Longitude must be between -180 and 180.");

export const geofenceRadiusSchema = z.coerce
  .number()
  .finite("Geofence radius must be a finite number.")
  .min(20, "Geofence radius must be at least 20 meters.")
  .max(5000, "Geofence radius must be at most 5,000 meters.");

export const accuracyMetersSchema = z.coerce
  .number()
  .finite("GPS accuracy must be a finite number.")
  .min(0, "GPS accuracy cannot be negative.")
  .max(50_000, "GPS accuracy value is out of range.");

export const moneyAmountSchema = z.coerce
  .number()
  .finite("Amount must be a finite number.")
  .min(0, "Amount cannot be negative.")
  .max(100_000_000, "Amount exceeds maximum allowed limit.");

export const isoDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be in YYYY-MM-DD format.");

export const timeHHMMSchema = z
  .string()
  .trim()
  .regex(/^\d{2}:\d{2}(:\d{2})?$/, "Time must be in HH:MM format.");

export const loginFormSchema = z.object({
  email: emailSchema,
  password: loginPasswordSchema,
});

export const branchSchema = z.object({
  name: z.string().trim().min(1, "Branch name is required.").max(120, "Branch name is too long."),
  address: z.string().trim().max(300, "Address is too long.").optional().nullable(),
  latitude: latitudeSchema,
  longitude: longitudeSchema,
  radius_meters: geofenceRadiusSchema.default(200),
});

export const fullNameSchema = z
  .string()
  .trim()
  .min(2, "Please enter your full name.")
  .max(120, "Full name must be at most 120 characters.")
  .refine(
    (val) => val.split(/\s+/).filter(Boolean).length >= 2,
    "Please enter both your first and last name."
  );

export const phoneNumberSchema = z
  .string()
  .trim()
  .min(7, "Please enter a valid phone number.")
  .max(30, "Phone number must be at most 30 characters.");

export const adultBirthDateSchema = isoDateSchema.refine((dob) => {
  const parsed = new Date(`${dob}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  const today = new Date();
  let age = today.getUTCFullYear() - parsed.getUTCFullYear();
  const monthDiff = today.getUTCMonth() - parsed.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getUTCDate() < parsed.getUTCDate())) {
    age--;
  }
  return age >= 18 && age <= 120;
}, "Applicants must be at least 18 years old.");

export const privacyConsentSchema = z.literal(true, {
  error: "Please accept the RA 10173 Data Privacy Notice to continue.",
});
