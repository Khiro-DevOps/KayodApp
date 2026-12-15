export interface OnboardingRequirementFlag {
  is_required?: boolean | null;
  is_optional?: boolean | null;
}

export function isRequirementRequired(req: OnboardingRequirementFlag): boolean {
  if (req.is_optional === true) return false;
  return req.is_required !== false;
}

export function getRequiredRequirements<T extends OnboardingRequirementFlag>(
  requirements: readonly T[],
): T[] {
  const required = requirements.filter((req) => isRequirementRequired(req));
  return required.length > 0 ? required : [...requirements];
}

export function computeOnboardingCounts<
  TReq extends OnboardingRequirementFlag,
  TStatus extends "pending" | "submitted" | "approved" | "rejected",
>(items: ReadonlyArray<{ requirement: TReq; status: TStatus }>) {
  const requiredItems = items.filter((item) => isRequirementRequired(item.requirement));
  const targetItems = requiredItems.length > 0 ? requiredItems : items;

  const counts = {
    pending: 0,
    submitted: 0,
    approved: 0,
    rejected: 0,
  };

  for (const item of targetItems) {
    counts[item.status] = (counts[item.status] || 0) + 1;
  }

  const totalRequirements = targetItems.length;
  const approvedCount = counts.approved;
  const completionPercentage =
    totalRequirements > 0
      ? Math.round((approvedCount / totalRequirements) * 100)
      : 0;

  return {
    totalRequirements,
    approvedCount,
    completionPercentage,
    counts,
  };
}
