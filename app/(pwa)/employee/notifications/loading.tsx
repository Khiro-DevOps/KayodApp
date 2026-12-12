import { ListPageSkeleton } from "@/components/pwa/PwaLoadingSkeletons";

export default function EmployeeNotificationsLoading() {
  return <ListPageSkeleton statCount={0} hasFilterBar rows={6} />;
}
