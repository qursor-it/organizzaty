import Link from "next/link";
import { FileText } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { addDaysToKey, dayKeyInTz, formatRome } from "@/lib/datetime";
import type { NoteData } from "@/modules/notes/note.types";
import { noteHref } from "@/app/dashboard/note/note-utils";

function relativeNoteDate(date: Date): string {
  const key = dayKeyInTz(date);
  const todayKey = dayKeyInTz(new Date());
  if (key === todayKey) return "Oggi";
  if (key === addDaysToKey(todayKey, -1)) return "Ieri";
  return formatRome(date, { day: "2-digit", month: "short" });
}

/** Card "Note recenti": ultime note create/modificate, ispirata a "Recent
 * Notes" di next-shadcn-admin-dashboard/productivity. */
export function RecentNotesCard({
  notes,
  className,
}: {
  notes: Pick<NoteData, "id" | "title" | "updatedAt">[];
  className?: string;
}) {
  return (
    <Card className={className}>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">Note recenti</CardTitle>
        <Link
          href="/dashboard/note"
          className="text-sm text-muted-foreground hover:text-foreground"
        >
          Vedi tutte
        </Link>
      </CardHeader>
      <CardContent className="space-y-4">
        {notes.length === 0 ? (
          <div className="flex h-32 items-center justify-center text-sm text-muted-foreground">
            Nessuna nota
          </div>
        ) : (
          notes.map((n) => (
            <Link key={n.id} href={noteHref(n.id)} className="group flex items-start gap-3">
              <FileText className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <div className="truncate text-sm font-medium group-hover:underline">
                  {n.title || "Nota senza titolo"}
                </div>
                <div className="text-xs text-muted-foreground">
                  {relativeNoteDate(n.updatedAt)}
                </div>
              </div>
            </Link>
          ))
        )}
      </CardContent>
    </Card>
  );
}
