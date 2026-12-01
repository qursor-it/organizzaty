import type { JWT } from "next-auth/jwt";
import type { Session, User } from "next-auth";
import type { Role } from "@/generated/prisma/client";
import { recordLastLogin } from "./last-login";
import { organizationOfUser } from "./member";

/**
 * Callback `jwt` e `session` di NextAuth, in un file a parte perché si
 * possano provare senza avviare NextAuth (src/auth.ts lo avvia all'import).
 */

export async function jwtCallback({
  token,
  user,
  account,
}: {
  token: JWT;
  user?: User;
  account?: { provider?: string } | null;
}): Promise<JWT> {
  if (user) {
    // Istante del login, in millisecondi: `iat` non serve perche' NextAuth lo riscrive a ogni
    // rinnovo del cookie, e una sessione vecchia ma attiva sembrerebbe nata dopo il cambio
    // della password. Questa data si scrive solo qui e non si aggiorna mai.
    token["loginAt"] = Date.now();
    const u = user as { id?: string; role: Role; organizationId: string };
    token["id"] = u.id!;
    token["role"] = u.role;
    token["organizationId"] = u.organizationId;
    // Il secondo passo e' stato superato: solo il provider `totp` lo puo' dire (lo legge requirePlatformAdmin).
    if (account?.provider === "totp") {
      token["mfa"] = true;
      token["mfaAt"] = Date.now();
    }
    await recordLastLogin(token["id"]);
  }
  // Sessioni aperte prima della multi-azienda (A2): il JWT non ha
  // l'azienda. La si ricava una volta dalla membership, senza chiedere un
  // nuovo login; il cookie si aggiorna alla prima risposta che può scriverlo.
  if (token["id"] && !token["organizationId"]) {
    const organizationId = await organizationOfUser(token["id"] as string);
    if (organizationId) token["organizationId"] = organizationId;
  }
  return token;
}

export function sessionCallback({ session, token }: { session: Session; token: JWT }): Session {
  session.user.id = token["id"] as string;
  session.user.role = token["role"] as Role;
  // `session.user` eredita `User.organizationId: string` (quello del login): nella
  // sessione può mancare, per questo si scrive con il tipo della Session.
  (session.user as { organizationId?: string | undefined }).organizationId = token["organizationId"] as
    | string
    | undefined;
  const loginAt = token["loginAt"];
  (session.user as { issuedAt?: number | undefined }).issuedAt = typeof loginAt === "number" ? loginAt : undefined;
  (session.user as { mfa?: boolean | undefined }).mfa = token["mfa"] === true ? true : undefined;
  return session;
}
