import type { NextRequest } from "next/server";
import { handleApiError, jsonData, jsonList } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { ValidationError } from "@/lib/errors";
import {
  listAttachments,
  uploadAttachment,
} from "@/modules/attachments/attachment.service";
import {
  attachmentEntityTypeSchema,
  MAX_UPLOAD_BYTES,
} from "@/modules/attachments/attachment.schema";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireUser();
    const sp = req.nextUrl.searchParams;
    const entityType = attachmentEntityTypeSchema.parse(sp.get("entityType"));
    const entityId = sp.get("entityId") ?? "";
    const items = await listAttachments(actor, entityType, entityId);
    return jsonList(items, { page: 1, pageSize: items.length, total: items.length });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireUser();
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new ValidationError("File mancante");
    }
    // Controllo precoce sulla dimensione dichiarata (header multipart, non
    // richiede di leggere il corpo) PRIMA di bufferizzare l'intero file in
    // memoria con arrayBuffer(): evita un DoS da esaurimento memoria con
    // upload enormi. Il limite di bodySizeLimit delle Server Action non si
    // applica ai Route Handler, quindi il controllo va fatto qui a mano. Il
    // service esegue comunque lo stesso controllo come difesa in profondità.
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new ValidationError("File troppo grande");
    }
    const clientIdField = form.get("clientId");
    const record = await uploadAttachment(actor, {
      entityType: String(form.get("entityType") ?? ""),
      entityId: String(form.get("entityId") ?? ""),
      fileName: file.name,
      mimeType: file.type,
      size: file.size,
      data: Buffer.from(await file.arrayBuffer()),
      clientId: clientIdField ? String(clientIdField) : undefined,
    });
    return jsonData(record, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
