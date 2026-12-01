import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { NotFoundError } from "@/lib/errors";
import { withPublicTokenOrganization } from "@/lib/platform/public-tokens";
import { getPublicProposal } from "@/modules/call-proposals/call-proposal.service";

type Params = { params: Promise<{ token: string }> };

// Endpoint pubblico: autenticato solo dal token nell'URL (destinatario
// esterno senza account HUB, stesso flusso di /call/[token]). NON chiama
// requireUser().
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { token } = await params;
    return await withPublicTokenOrganization(
      "callProposal",
      token,
      async () => jsonData(await getPublicProposal(token)),
      () => handleApiError(new NotFoundError("Proposta non trovata")),
    );
  } catch (error) {
    return handleApiError(error);
  }
}
