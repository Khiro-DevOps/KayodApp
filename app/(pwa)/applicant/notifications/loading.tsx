import { ListPageSkeleton } from "@/components/pwa/PwaLoadingSkeletons";

export default function ApplicantNotificationsLoading() {
  return <ListPageSkeleton statCount={0} hasFilterBar rows={6} />;
}
