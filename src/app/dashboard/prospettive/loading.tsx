import {
  CardsSkeleton,
  ListRowsSkeleton,
  PageHeaderSkeleton,
} from "../_components/page-skeletons";

export default function Loading() {
  return (
    <div className="space-y-6">
      <PageHeaderSkeleton />
      <CardsSkeleton cards={4} />
      <ListRowsSkeleton rows={4} />
    </div>
  );
}
