import { ListPageSkeleton } from "@/components/pwa/PwaLoadingSkeletons";

export default function EmployeeNoticesLoading() {
  return <ListPageSkeleton statCount={2} rows={4} />;
}
