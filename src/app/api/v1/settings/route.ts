import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  getSettingsForActor,
  updateSettings,
} from "@/modules/settings/settings.service";

export async function GET() {
  try {
    const actor = await requireUser();
    const settings = await getSettingsForActor(actor);
    return jsonData(settings);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const actor = await requireUser();
    const body = await req.json().catch(() => ({}));
    const settings = await updateSettings(actor, body);
    return jsonData(settings);
  } catch (error) {
    return handleApiError(error);
  }
}
