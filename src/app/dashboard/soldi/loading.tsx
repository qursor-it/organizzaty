import {
  CardsSkeleton,
  ListRowsSkeleton,
  PageHeaderSkeleton,
} from "../_components/page-skeletons";

export default function Loading() {
  return (
    <div className="space-y-6">
      <PageHeaderSkeleton action />
      {/* Stesso ritmo della pagina: 4 metriche, poi la griglia dei conti,
          poi la tabella dei movimenti. */}
      <CardsSkeleton cards={4} />
      <CardsSkeleton cards={3} />
      <ListRowsSkeleton rows={6} />
    </div>
  );
}
