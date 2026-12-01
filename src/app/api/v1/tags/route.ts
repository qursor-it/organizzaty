import type { NextRequest } from "next/server";
import { handleApiError, jsonData, jsonList } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { createTag, getTagsForEntity, listTags } from "@/modules/tags/tag.service";
import { tagEntityTypeSchema } from "@/modules/tags/tag.schema";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireUser();
    const sp = req.nextUrl.searchParams;
    const entityTypeRaw = sp.get("entityType");
    const entityId = sp.get("entityId");

    const tags =
      entityTypeRaw && entityId
        ? await getTagsForEntity(actor, tagEntityTypeSchema.parse(entityTypeRaw), entityId)
        : await listTags(actor);
    return jsonList(tags, { page: 1, pageSize: tags.length, total: tags.length });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireUser();
    const body = await req.json().catch(() => ({}));
    return jsonData(await createTag(actor, body), 201);
  } catch (error) {
    return handleApiError(error);
  }
}
