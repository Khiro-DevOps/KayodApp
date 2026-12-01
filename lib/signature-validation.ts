export interface SignatureValidationResult {
  valid: boolean;
  error?: string;
  mimeType?: string;
  byteLength?: number;
  width?: number;
  height?: number;
}

export interface ValidateSignatureOptions {
  /** Allow image/jpeg and image/webp in addition to image/png (for HR Admin uploads). */
  allowImageVariants?: boolean;
  /** Minimum decoded byte length (default 1,800 bytes to reject blank/single-dot canvases). */
  minBytes?: number;
  /** Maximum decoded byte length (default 512 KB). */
  maxBytes?: number;
}

const DEFAULT_MIN_SIGNATURE_BYTES = 1800;
const DEFAULT_MAX_SIGNATURE_BYTES = 512 * 1024;
const MIN_PNG_WIDTH = 100;
const MIN_PNG_HEIGHT = 40;

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function hasPngMagic(bytes: Uint8Array): boolean {
  if (bytes.length < 24) return false;
  for (let i = 0; i < PNG_MAGIC.length; i += 1) {
    if (bytes[i] !== PNG_MAGIC[i]) return false;
  }
  return true;
}

function readUInt32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  );
}

export function validateSignatureBytes(
  bytes: Uint8Array,
  mimeType: string,
  options: ValidateSignatureOptions = {}
): SignatureValidationResult {
  const minBytes = options.minBytes ?? DEFAULT_MIN_SIGNATURE_BYTES;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_SIGNATURE_BYTES;
  const normalizedMime = mimeType.toLowerCase() === "image/jpg" ? "image/jpeg" : mimeType.toLowerCase();

  const allowedMimes = options.allowImageVariants
    ? ["image/png", "image/jpeg", "image/webp"]
    : ["image/png"];

  if (!allowedMimes.includes(normalizedMime)) {
    return {
      valid: false,
      error: options.allowImageVariants
        ? "Signature must be a PNG, JPG, or WebP image."
        : "Signature must be a valid PNG data URL.",
    };
  }

  if (!bytes || bytes.length === 0) {
    return {
      valid: false,
      error: "Signature image is empty. Please draw or type your full signature.",
    };
  }

  if (bytes.length < minBytes) {
    return {
      valid: false,
      error:
        "Signature is too short or blank — please draw your full signature before submitting.",
      byteLength: bytes.length,
    };
  }

  if (bytes.length > maxBytes) {
    return {
      valid: false,
      error: "Signature image exceeds the maximum allowed size (512 KB).",
      byteLength: bytes.length,
    };
  }

  if (normalizedMime === "image/png") {
    if (!hasPngMagic(bytes)) {
      return {
        valid: false,
        error: "Invalid PNG signature payload.",
        byteLength: bytes.length,
      };
    }

    const ihdrTag = String.fromCharCode(
      bytes[12],
      bytes[13],
      bytes[14],
      bytes[15]
    );
    if (ihdrTag !== "IHDR") {
      return {
        valid: false,
        error: "Malformed PNG signature header.",
        byteLength: bytes.length,
      };
    }

    const width = readUInt32BE(bytes, 16);
    const height = readUInt32BE(bytes, 20);
    if (width < MIN_PNG_WIDTH || height < MIN_PNG_HEIGHT) {
      return {
        valid: false,
        error:
          "Signature dimensions are too small — please draw your full signature.",
        byteLength: bytes.length,
        width,
        height,
      };
    }

    return {
      valid: true,
      mimeType: normalizedMime,
      byteLength: bytes.length,
      width,
      height,
    };
  }

  return {
    valid: true,
    mimeType: normalizedMime,
    byteLength: bytes.length,
  };
}

export function validateSignatureDataUrl(
  dataUrl: string | null | undefined,
  options: ValidateSignatureOptions = {}
): SignatureValidationResult {
  const trimmed = String(dataUrl ?? "").trim();
  if (!trimmed) {
    return {
      valid: false,
      error: "Please draw or type your digital signature before submitting.",
    };
  }

  const pattern = options.allowImageVariants
    ? /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i
    : /^data:(image\/png);base64,([A-Za-z0-9+/=]+)$/i;

  const match = pattern.exec(trimmed);
  if (!match) {
    return {
      valid: false,
      error: options.allowImageVariants
        ? "Invalid signature format. Please upload a PNG, JPG, or WebP image."
        : "Invalid signature format. Expected a base64-encoded PNG data URL.",
    };
  }

  const mimeType = match[1];
  const base64Data = match[2];
  const decodedBytes = Uint8Array.from(Buffer.from(base64Data, "base64"));

  return validateSignatureBytes(decodedBytes, mimeType, options);
}
