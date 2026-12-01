import { signOut } from "@/auth";
import { handleApiError, jsonData } from "@/lib/api";

export async function POST() {
  try {
    await signOut({ redirect: false });
    return jsonData({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
