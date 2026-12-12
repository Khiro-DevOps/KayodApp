import { HrTablePageSkeleton } from "@/components/hr/HrLoadingSkeletons";

export default function HrApplicantsLoading() {
  return <HrTablePageSkeleton kpiCount={4} hasAction rows={6} />;
}
