import { HrTablePageSkeleton } from "@/components/hr/HrLoadingSkeletons";

export default function HrInterviewsLoading() {
  return <HrTablePageSkeleton kpiCount={4} hasAction rows={5} />;
}
