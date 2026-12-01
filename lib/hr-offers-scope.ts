export interface JobOwnershipFields {
  created_by?: string | null;
  posted_by?: string | null;
  recruiter_id?: string | null;
  hiring_manager_id?: string | null;
}

export function isJobOwnedByUser(
  job: JobOwnershipFields | null | undefined,
  userId: string | null | undefined
): boolean {
  if (!job || !userId) return false;
  return (
    job.created_by === userId ||
    job.posted_by === userId ||
    job.recruiter_id === userId ||
    job.hiring_manager_id === userId
  );
}

export function isActiveOfferBlueprintJob(job: {
  status?: string | null;
  is_active?: boolean | null;
  is_published?: boolean | null;
}): boolean {
  const status = String(job.status ?? "").trim().toLowerCase();
  if (status === "closed" || status === "archived") return false;
  if (job.is_active === true || job.is_published === true) return true;
  return status === "open" || status === "active" || status === "published";
}
