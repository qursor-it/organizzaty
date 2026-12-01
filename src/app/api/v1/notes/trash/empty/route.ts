import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { emptyNoteTrash } from "@/modules/notes/note.service";

export async function POST() {
  try {
    const actor = await requireUser();
    const deletedCount = await emptyNoteTrash(actor);
    return jsonData({ deletedCount });
  } catch (error) {
    return handleApiError(error);
  }
}
