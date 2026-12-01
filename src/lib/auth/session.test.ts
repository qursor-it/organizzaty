import { describe, it, expect } from "vitest";
import { signCollabTicket, signSession, verifyCollabTicket, verifySession } from "@/lib/auth/session";

const SECRET = "test-secret-please-change";

describe("session token", () => {
  it("firma e verifica un payload valido", () => {
    const exp = Date.now() + 10_000;
    const token = signSession({ userId: "u_1", exp }, SECRET);
    const payload = verifySession(token, SECRET);
    expect(payload).toEqual({ userId: "u_1", exp });
  });

  it("rifiuta un token scaduto", () => {
    const token = signSession({ userId: "u_1", exp: Date.now() - 1 }, SECRET);
    expect(verifySession(token, SECRET)).toBeNull();
  });

  it("rifiuta una firma con secret diverso", () => {
    const token = signSession({ userId: "u_1", exp: Date.now() + 10_000 }, SECRET);
    expect(verifySession(token, "altro-secret")).toBeNull();
  });

  it("rifiuta un token manomesso", () => {
    const token = signSession({ userId: "u_1", exp: Date.now() + 10_000 }, SECRET);
    const tampered = token.slice(0, -2) + "xx";
    expect(verifySession(tampered, SECRET)).toBeNull();
  });

  it("rifiuta formati malformati", () => {
    expect(verifySession("non-un-token", SECRET)).toBeNull();
    expect(verifySession("", SECRET)).toBeNull();
  });
});

describe("ticket del collab", () => {
  it("porta l'azienda e la restituisce alla verifica", () => {
    const exp = Date.now() + 10_000;
    const ticket = signCollabTicket({ userId: "u_1", organizationId: "org_a", exp }, SECRET);
    expect(verifyCollabTicket(ticket, SECRET)).toEqual({ userId: "u_1", organizationId: "org_a", exp });
  });

  it("un token senza azienda (ticket del formato precedente) non è un ticket valido", () => {
    const vecchio = signSession({ userId: "u_1", exp: Date.now() + 10_000 }, SECRET);
    expect(verifyCollabTicket(vecchio, SECRET)).toBeNull();
  });

  it("un'azienda vuota o non testuale è rifiutata", () => {
    const exp = Date.now() + 10_000;
    expect(verifyCollabTicket(signCollabTicket({ userId: "u_1", organizationId: "", exp }, SECRET), SECRET)).toBeNull();
    const finto = signSession({ userId: "u_1", exp, organizationId: 7 } as never, SECRET);
    expect(verifyCollabTicket(finto, SECRET)).toBeNull();
  });

  it("scaduto o con un altro segreto: nullo", () => {
    const scaduto = signCollabTicket({ userId: "u_1", organizationId: "org_a", exp: Date.now() - 1 }, SECRET);
    expect(verifyCollabTicket(scaduto, SECRET)).toBeNull();
    const buono = signCollabTicket({ userId: "u_1", organizationId: "org_a", exp: Date.now() + 10_000 }, SECRET);
    expect(verifyCollabTicket(buono, "altro-secret")).toBeNull();
  });
});
