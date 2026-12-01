import { describe, it, expect } from "vitest";
import {
  signShareAccess,
  verifyShareAccess,
  type ShareAccessPayload,
} from "./share-access";
import { signSession, verifySession } from "./session";

const SECRET = "test-secret-please-change";

function payload(exp = Date.now() + 10_000): ShareAccessPayload {
  return { shareId: "sh_1", pw: 1_700_000_000_000, exp };
}

describe("share access token", () => {
  it("firma e verifica un payload valido", () => {
    const p = payload();
    expect(verifyShareAccess(signShareAccess(p, SECRET), SECRET)).toEqual(p);
  });

  it("rifiuta un token scaduto", () => {
    const token = signShareAccess(payload(Date.now() - 1), SECRET);
    expect(verifyShareAccess(token, SECRET)).toBeNull();
  });

  it("rifiuta una firma manomessa", () => {
    const token = signShareAccess(payload(), SECRET);
    const last = token.slice(-1);
    const tampered = token.slice(0, -1) + (last === "a" ? "b" : "a");
    expect(verifyShareAccess(tampered, SECRET)).toBeNull();
  });

  it("rifiuta una firma con secret diverso", () => {
    const token = signShareAccess(payload(), SECRET);
    expect(verifyShareAccess(token, "altro-secret")).toBeNull();
  });

  // Sessione e sblocco condivisione viaggiano firmati con lo stesso segreto:
  // nessuno dei due deve mai valere come l'altro.
  it("rifiuta un token di sessione firmato con lo stesso secret", () => {
    const token = signSession({ userId: "u_1", exp: Date.now() + 10_000 }, SECRET);
    expect(verifyShareAccess(token, SECRET)).toBeNull();
  });

  it("non è accettato da verifySession", () => {
    const token = signShareAccess(payload(), SECRET);
    expect(verifySession(token, SECRET)).toBeNull();
  });

  // Il prefisso entra nei dati firmati: una firma calcolata sul solo payload
  // (è così che firma session.ts) non vale, nemmeno anteponendole `s1.`.
  it("rifiuta una firma calcolata senza il prefisso", () => {
    const senzaPrefisso = signSession(
      payload() as unknown as Parameters<typeof signSession>[0],
      SECRET,
    );
    expect(verifyShareAccess(`s1.${senzaPrefisso}`, SECRET)).toBeNull();
  });

  it("rifiuta formati malformati o con prefisso sbagliato", () => {
    const token = signShareAccess(payload(), SECRET);
    const [, data, sig] = token.split(".");
    expect(verifyShareAccess(`${data}.${sig}`, SECRET)).toBeNull();
    expect(verifyShareAccess(`s2.${data}.${sig}`, SECRET)).toBeNull();
    expect(verifyShareAccess("non-un-token", SECRET)).toBeNull();
    expect(verifyShareAccess("", SECRET)).toBeNull();
  });

  it("rifiuta un payload firmato ma con campi del tipo sbagliato", () => {
    const token = signShareAccess(
      { shareId: 1, pw: "x", exp: Date.now() + 10_000 } as unknown as ShareAccessPayload,
      SECRET,
    );
    expect(verifyShareAccess(token, SECRET)).toBeNull();
  });
});
