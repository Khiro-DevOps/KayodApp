import { ListPageSkeleton } from "@/components/pwa/PwaLoadingSkeletons";

export default function ApplicantResumeLoading() {
  return <ListPageSkeleton statCount={3} hasAction rows={4} />;
}
