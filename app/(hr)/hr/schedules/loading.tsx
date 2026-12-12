import { HrTablePageSkeleton } from "@/components/hr/HrLoadingSkeletons";

export default function HrSchedulesLoading() {
  return <HrTablePageSkeleton kpiCount={4} hasAction rows={6} />;
}
