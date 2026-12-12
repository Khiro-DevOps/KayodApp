import { ListPageSkeleton } from "@/components/pwa/PwaLoadingSkeletons";

export default function EmployeeLeavesLoading() {
  return <ListPageSkeleton statCount={4} hasAction rows={5} />;
}
