import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import type { DefaultSession } from "next-auth";
import type { Role } from "@/generated/prisma/client";
import { authorizeCredentials, authorizeTotp } from "@/lib/auth/authorize";
import { jwtCallback, sessionCallback } from "@/lib/auth/jwt-callbacks";

// ─── Type augmentation ────────────────────────────────────────────────────────
declare module "next-auth" {
  interface User {
    role: Role;
    organizationId: string;
  }
  interface Session {
    user: {
      id: string;
      role: Role;
      /** Azienda della sessione, dal JWT. Verificata contro la membership in getCurrentUser. */
      organizationId?: string | undefined;
      /** Istante del login in millisecondi (dal JWT): per chiudere le sessioni nate prima di un cambio di password. */
      issuedAt?: number | undefined;
      /** Il login e' passato dal secondo fattore (dal JWT, lo scrive il login in due passi). Lo legge solo requirePlatformAdmin. */
      mfa?: boolean | undefined;
    } & DefaultSession["user"];
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    /** Secondo fattore superato al login (amministratori della piattaforma). */
    mfa?: boolean;
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: { strategy: "jwt" },

  pages: {
    signIn: "/login",
    error: "/login",
  },

  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      // Respinge chi ha un secondo passo da fare (TOTP o amministratore): vedi lib/auth/authorize.ts.
      authorize: (credentials) => authorizeCredentials(credentials),
    }),

    // Secondo passo del login: l'unica via di sessione per chi ha il TOTP. Campi `ticket` e `code`
    // (pagine di accesso) oppure `email`, `password` e `code` (API v1).
    Credentials({
      id: "totp",
      name: "totp",
      credentials: {
        ticket: { type: "text" },
        email: { type: "email" },
        password: { type: "password" },
        code: { type: "text" },
      },
      authorize: (credentials) => authorizeTotp(credentials),
    }),

  ],

  callbacks: {
    jwt: jwtCallback,
    session: sessionCallback,
  },
});
