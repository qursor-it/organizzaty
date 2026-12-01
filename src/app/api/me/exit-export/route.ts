import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { handleApiError, jsonTooManyRequests } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { PermissionDeniedError } from "@/lib/errors";
import { rateLimit } from "@/lib/rate-limit";
import { assertDeletionNotStarted } from "@/modules/exports/export.gate";
import { buildMemberExport } from "@/modules/member-exit/member-exit.export";

const DAILY_LIMIT = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Archivio dei dati personali di chi esce (C2, task 12c): uno zip in flusso, mai salvato. Solo sessione (un token
 * API riceve 403), 3 al giorno per utente, ammessa anche con l'azienda locked, suspended o deleting prima della
 * Partenza. Nessuna ricevuta firmata: l'interfaccia ha le due scelte esplicite.
 */
export async function GET() {
  try {
    const actor = await requireUser({ allowLocked: true, allowDeleting: true });
    if (actor.via !== "ui") throw new PermissionDeniedError("L'archivio dei dati personali si scarica solo dall'app");
    await assertDeletionNotStarted(actor.organizationId);

    const limit = await rateLimit(`member-exit-export:${actor.id}`, DAILY_LIMIT, DAY_MS);
    if (!limit.ok) return jsonTooManyRequests("Hai già scaricato l'archivio tre volte oggi: riprova domani.", limit.retryAfterMs);

    const { stream, fileName } = await buildMemberExport(actor);
    // Un errore a meta' flusso: solo il nome dell'errore, mai messaggi che potrebbero contenere dati personali.
    stream.on("error", (error) => {
      console.error("[member-exit-export] flusso interrotto:", error instanceof Error ? error.name : "errore");
    });

    return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
