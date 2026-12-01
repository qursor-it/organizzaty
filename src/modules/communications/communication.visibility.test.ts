import { describe, expect, it, vi } from "vitest";
import { isCommunicationHiddenFrom, visibilityWhere, type VisibilityDb } from "./communication.visibility";

function db(addresses: string[], found: boolean) {
  return {
    emailAccount: { findMany: vi.fn().mockResolvedValue(addresses.map((emailAddress) => ({ emailAddress }))) },
    communication: { findFirst: vi.fn().mockResolvedValue(found ? { id: "k1" } : null) },
  } satisfies Record<string, unknown> as unknown as VisibilityDb & {
    emailAccount: { findMany: ReturnType<typeof vi.fn> };
    communication: { findFirst: ReturnType<typeof vi.fn> };
  };
}

describe("isCommunicationHiddenFrom", () => {
  it("nascosta se il database non la trova con la regola di visibilita'", async () => {
    expect(await isCommunicationHiddenFrom(db(["a@x.it"], false), { id: "u1" }, "k1")).toBe(true);
  });
  it("visibile se la trova", async () => {
    expect(await isCommunicationHiddenFrom(db(["a@x.it"], true), { id: "u1" }, "k1")).toBe(false);
  });
  it("l'account macchina non ha caselle: non le carica nemmeno", async () => {
    const d = db(["a@x.it"], false);
    await isCommunicationHiddenFrom(d, { id: "bot", isServiceAccount: true }, "k1");
    expect(d.emailAccount.findMany).not.toHaveBeenCalled();
    expect(d.communication.findFirst.mock.calls[0][0].where.AND).toEqual([visibilityWhere([])]);
  });
});

describe("visibilityWhere", () => {
  it("senza indirizzi lascia passare solo abbinate e non email", () => {
    expect((visibilityWhere([]).OR as unknown[]).length).toBe(3);
  });
  it("con indirizzi aggiunge la corrispondenza su mittente e destinatari", () => {
    expect((visibilityWhere(["a@x.it"]).OR as unknown[]).length).toBe(4);
  });
});
