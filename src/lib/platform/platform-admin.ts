import { platformDb } from "@/lib/db";

/**
 * Chi e' amministratore della piattaforma. Modulo senza React ne' `next/navigation`: lo
 * importano anche il login (secondo passo) e il layout, senza tirarsi dietro le pagine.
 * `PlatformAdmin` e' una tabella che `hub_app` non puo' toccare: il flag non si accende
 * con un `update` troppo largo di un'azione dell'app (docs/SECURITY.md).
 */
export async function isPlatformAdmin(userId: string): Promise<boolean> {
  const row = await platformDb.platformAdmin.findUnique({ where: { userId }, select: { userId: true } });
  return row !== null;
}
