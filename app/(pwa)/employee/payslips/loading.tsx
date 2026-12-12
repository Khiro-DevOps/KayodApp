import { ListPageSkeleton } from "@/components/pwa/PwaLoadingSkeletons";

export default function EmployeePayslipsLoading() {
  return <ListPageSkeleton statCount={3} rows={5} />;
}
