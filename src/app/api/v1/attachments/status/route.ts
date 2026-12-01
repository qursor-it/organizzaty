import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { isStorageReady } from "@/lib/storage";

export async function GET() {
  try {
    await requireUser();
    const ready = isStorageReady();
    return jsonData({ ready });
  } catch (error) {
    return handleApiError(error);
  }
}
