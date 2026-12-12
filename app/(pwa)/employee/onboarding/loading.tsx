import { ListPageSkeleton } from "@/components/pwa/PwaLoadingSkeletons";

export default function EmployeeOnboardingLoading() {
  return <ListPageSkeleton statCount={3} rows={5} />;
}
