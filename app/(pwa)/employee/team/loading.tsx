import { ListPageSkeleton } from "@/components/pwa/PwaLoadingSkeletons";

export default function EmployeeTeamLoading() {
  return <ListPageSkeleton statCount={3} hasFilterBar rows={5} />;
}
