import { ListPageSkeleton } from "@/components/pwa/PwaLoadingSkeletons";

export default function TeamApprovalsLoading() {
  return <ListPageSkeleton statCount={3} hasFilterBar rows={5} />;
}
