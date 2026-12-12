import { HrTablePageSkeleton } from "@/components/hr/HrLoadingSkeletons";

export default function HrApprovalsLoading() {
  return <HrTablePageSkeleton kpiCount={4} hasAction={false} rows={5} />;
}
