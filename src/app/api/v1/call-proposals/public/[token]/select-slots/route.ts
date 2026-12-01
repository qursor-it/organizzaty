import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { NotFoundError } from "@/lib/errors";
import { withPublicTokenOrganization } from "@/lib/platform/public-tokens";
import { selectSlotsPublic } from "@/modules/call-proposals/call-proposal.service";

type Params = { params: Promise<{ token: string }> };

// Endpoint pubblico: NON chiama requireUser(), vedi route.ts nella cartella
// padre.
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { token } = await params;
    const body = await req.json().catch(() => ({}));
    return await withPublicTokenOrganization(
      "callProposal",
      token,
      async () => jsonData(await selectSlotsPublic(token, body)),
      () => handleApiError(new NotFoundError("Proposta non trovata")),
    );
  } catch (error) {
    return handleApiError(error);
  }
}
