import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { createWorkspace, listWorkspaces } from "@/modules/workspaces/workspace.service";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireUser();
    const isPrivate = req.nextUrl.searchParams.get("isPrivate") === "true";
    return jsonData(await listWorkspaces(actor, isPrivate));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireUser();
    const body = await req.json().catch(() => ({}));
    return jsonData(await createWorkspace(actor, body), 201);
  } catch (error) {
    return handleApiError(error);
  }
}
