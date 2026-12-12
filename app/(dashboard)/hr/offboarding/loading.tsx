import { HrTablePageSkeleton } from "@/components/hr/HrLoadingSkeletons";

export default function HrOffboardingLoading() {
  return <HrTablePageSkeleton kpiCount={4} hasAction rows={5} />;
}
