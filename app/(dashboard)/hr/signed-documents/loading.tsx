import { HrTablePageSkeleton } from "@/components/hr/HrLoadingSkeletons";

export default function HrSignedDocumentsLoading() {
  return <HrTablePageSkeleton kpiCount={3} hasAction={false} rows={5} />;
}
