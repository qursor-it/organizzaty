import { describe, expect, it } from "vitest";
import { computeAccessState } from "./subscription.state";

const now = new Date("2026-10-07T12:00:00Z");
const day = 24 * 60 * 60 * 1000;
const domani = new Date(now.getTime() + day);
const ieri = new Date(now.getTime() - day);

describe("computeAccessState", () => {
  it("prova con scadenza nel futuro: trial", () => {
    expect(computeAccessState({ status: "trial", trialEndsAt: domani, currentPeriodEndsAt: null }, now)).toEqual({
      state: "trial",
      lockedSince: null,
    });
  });

  it("prova scaduta ieri: locked dal giorno della scadenza", () => {
    expect(computeAccessState({ status: "trial", trialEndsAt: ieri, currentPeriodEndsAt: null }, now)).toEqual({
      state: "locked",
      lockedSince: ieri,
    });
  });

  it("prova che scade esattamente adesso: locked (il confine e' scaduto)", () => {
    expect(computeAccessState({ status: "trial", trialEndsAt: now, currentPeriodEndsAt: null }, now)).toEqual({
      state: "locked",
      lockedSince: now,
    });
  });

  it("prova senza data: locked da adesso", () => {
    expect(computeAccessState({ status: "trial", trialEndsAt: null, currentPeriodEndsAt: null }, now)).toEqual({
      state: "locked",
      lockedSince: now,
    });
  });

  it("attivo senza date: active", () => {
    expect(computeAccessState({ status: "active", trialEndsAt: null, currentPeriodEndsAt: null }, now)).toEqual({
      state: "active",
      lockedSince: null,
    });
  });

  it("attivo con periodo nel futuro: active", () => {
    expect(computeAccessState({ status: "active", trialEndsAt: null, currentPeriodEndsAt: domani }, now).state).toBe("active");
  });

  it("attivo con periodo scaduto: locked dalla fine del periodo", () => {
    expect(computeAccessState({ status: "active", trialEndsAt: null, currentPeriodEndsAt: ieri }, now)).toEqual({
      state: "locked",
      lockedSince: ieri,
    });
  });

  it("sospeso e in cancellazione restano tali, qualunque data", () => {
    for (const status of ["suspended", "deleting"] as const) {
      expect(computeAccessState({ status, trialEndsAt: ieri, currentPeriodEndsAt: ieri }, now)).toEqual({
        state: status,
        lockedSince: null,
      });
    }
  });
});
