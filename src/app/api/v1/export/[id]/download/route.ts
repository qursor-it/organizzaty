import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getExportDownload } from "@/modules/exports/export.service";

/**
 * Scarica l'archivio. S3: 302 verso un link firmato di 5 minuti. Disco: i byte
 * passano dall'app. Solo owner, solo sessione.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireUser({ allowLocked: true, allowDeleting: true });
    const { id } = await params;
    const download = await getExportDownload(actor, id);
    if (download.kind === "redirect") return NextResponse.redirect(download.url, 302);
    return new Response(download.stream, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${download.fileName}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
