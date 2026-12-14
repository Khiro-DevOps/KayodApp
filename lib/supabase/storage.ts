const DEFAULT_RESUME_BUCKET_NAME = "resumes";
const DEFAULT_CONTRACT_BUCKET_NAME = "contracts";

export function getResumeBucketName() {
  const configuredName = process.env.NEXT_PUBLIC_SUPABASE_BUCKET_NAME?.trim();
  return configuredName || DEFAULT_RESUME_BUCKET_NAME;
}

export function getContractBucketName() {
  const configuredName = process.env.NEXT_PUBLIC_SUPABASE_CONTRACT_BUCKET_NAME?.trim();
  return configuredName || DEFAULT_CONTRACT_BUCKET_NAME;
}

function getPublicObjectPrefix(bucketName: string) {
  return `/storage/v1/object/public/${bucketName}/`;
}

export function getObjectPathFromPublicUrl(publicUrl: string, bucketName: string) {
  try {
    const url = new URL(publicUrl);
    const prefix = getPublicObjectPrefix(bucketName);

    if (!url.pathname.startsWith(prefix)) {
      return null;
    }

    // Decodes the URL to get the actual file path (handles spaces/special chars)
    return decodeURIComponent(url.pathname.slice(prefix.length));
  } catch {
    return null;
  }
}

export function extractResumeStoragePath(
  rawUrlOrPath: string | null | undefined,
  bucketName: string = getResumeBucketName(),
): string | null {
  const raw = rawUrlOrPath?.trim();
  if (!raw) return null;

  const fromPublic = getObjectPathFromPublicUrl(raw, bucketName);
  if (fromPublic) return fromPublic;

  const escapedBucket = bucketName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const bucketMatch = raw.match(
    new RegExp(`/storage/v1/object/(?:public|sign|authenticated)/${escapedBucket}/([^?]+)`),
  );
  if (bucketMatch?.[1]) {
    return decodeURIComponent(bucketMatch[1]);
  }

  const anyBucketMatch = raw.match(
    /\/storage\/v1\/object\/(?:public|sign|authenticated)\/[^/]+\/([^?]+)/,
  );
  if (anyBucketMatch?.[1]) {
    return decodeURIComponent(anyBucketMatch[1]);
  }

  if (!raw.startsWith("http://") && !raw.startsWith("https://")) {
    return raw.replace(/^\/+/, "");
  }

  return null;
}