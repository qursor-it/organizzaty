import Link from "next/link";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { TableHead } from "@/components/ui/table";

/** Intestazione tabella cliccabile per ordinare per una colonna (asc/desc). */
export function SortableTableHead({
  label,
  sortKey,
  currentSort,
  currentDir,
  defaultDir = "asc",
  basePath,
  searchParams,
  className,
}: {
  label: string;
  sortKey: string;
  currentSort?: string;
  currentDir?: "asc" | "desc";
  defaultDir?: "asc" | "desc";
  basePath: string;
  searchParams: Record<string, string | undefined>;
  className?: string;
}) {
  const active = currentSort === sortKey;
  const nextDir: "asc" | "desc" = active
    ? currentDir === "asc"
      ? "desc"
      : "asc"
    : defaultDir;

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (value) params.set(key, value);
  }
  params.set("sort", sortKey);
  params.set("dir", nextDir);
  params.delete("page");

  const Icon = !active ? ArrowUpDown : currentDir === "asc" ? ArrowUp : ArrowDown;

  return (
    <TableHead className={className}>
      <Link
        href={`${basePath}?${params.toString()}`}
        className="inline-flex items-center gap-1 hover:text-foreground"
      >
        {label}
        <Icon className="h-3.5 w-3.5 text-muted-foreground" />
      </Link>
    </TableHead>
  );
}
