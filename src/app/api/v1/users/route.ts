import type { NextRequest } from "next/server";
import { handleApiError, jsonData, jsonList } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { createUserWithPassword, listUsers } from "@/modules/users/user.service";

export async function GET() {
  try {
    const actor = await requireUser();
    const users = await listUsers(actor);
    return jsonList(users, {
      page: 1,
      pageSize: users.length,
      total: users.length,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireUser();
    const body = await req.json().catch(() => ({}));
    const user = await createUserWithPassword(actor, body);
    return jsonData({ user }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
