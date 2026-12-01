import { type NextRequest } from "next/server";
import { handleApiError, jsonData, jsonList } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import {
  createEmailAccount,
  listEmailAccounts,
} from "@/modules/email-accounts/email-account.service";

export async function GET() {
  try {
    const actor = await requireUser();
    const accounts = await listEmailAccounts(actor);
    return jsonList(accounts, {
      page: 1,
      pageSize: accounts.length,
      total: accounts.length,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireUser();
    const body = await req.json().catch(() => ({}));
    const account = await createEmailAccount(actor, body);
    return jsonData(account, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
