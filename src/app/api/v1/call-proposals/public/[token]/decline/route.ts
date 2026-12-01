import type { NextRequest } from "next/server";
import { handleApiError, jsonData } from "@/lib/api";
import { NotFoundError } from "@/lib/errors";
import { withPublicTokenOrganization } from "@/lib/platform/public-tokens";
import { declineProposalPublic } from "@/modules/call-proposals/call-proposal.service";

type Params = { params: Promise<{ token: string }> };

// Endpoint pubblico: NON chiama requireUser(), vedi route.ts nella cartella
// padre.
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const { token } = await params;
    return await withPublicTokenOrganization(
      "callProposal",
      token,
      async () => jsonData(await declineProposalPublic(token)),
      () => handleApiError(new NotFoundError("Proposta non trovata")),
    );
  } catch (error) {
    return handleApiError(error);
  }
}
