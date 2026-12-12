import { HrTablePageSkeleton } from "@/components/hr/HrLoadingSkeletons";

export default function HrIncidentsLoading() {
  return <HrTablePageSkeleton kpiCount={4} hasAction rows={5} />;
}
