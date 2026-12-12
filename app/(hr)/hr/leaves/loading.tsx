import { HrTablePageSkeleton } from "@/components/hr/HrLoadingSkeletons";

export default function HrLeavesLoading() {
  return <HrTablePageSkeleton kpiCount={4} hasAction={false} rows={6} />;
}
