import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getAccount } from "@/modules/money/money.service";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireUser();
    const { id } = await params;
    const account = await getAccount(actor, id);
    return jsonData({ accountId: account.id, balance: account.balance });
  } catch (error) {
    return handleApiError(error);
  }
}
