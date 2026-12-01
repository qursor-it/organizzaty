"use server";

import { after } from "next/server";
import { clientIpFromHeaders } from "@/lib/client-ip";
import { requestAccountErasure } from "@/modules/account-erasure/account-erasure.service";

export interface RequestErasureState {
  sent?: boolean;
}

/** Chiede il link di cancellazione. Risposta identica per qualunque indirizzo; il resto parte dopo, con `after()`. */
export async function requestAccountErasureAction(
  _prev: RequestErasureState,
  formData: FormData,
): Promise<RequestErasureState> {
  await requestAccountErasure(formData.get("email"), await clientIpFromHeaders(), (work) => after(work));
  return { sent: true };
}
