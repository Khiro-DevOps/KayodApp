import { HrTablePageSkeleton } from "@/components/hr/HrLoadingSkeletons";

export default function HrJobApplicantsLoading() {
  return <HrTablePageSkeleton kpiCount={4} hasAction={false} rows={6} />;
}
