import { ListPageSkeleton } from "@/components/pwa/PwaLoadingSkeletons";

export default function ApplicantInterviewsLoading() {
  return <ListPageSkeleton statCount={3} hasFilterBar rows={4} />;
}
