import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/organization-context", () => ({ withOrganization: vi.fn() }));
vi.mock("@/lib/auth/member", () => ({ findDisabledModules: vi.fn().mockResolvedValue([]) }));
vi.mock("@/lib/rate-limit", () => ({ pruneRateLimit: vi.fn() }));
vi.mock("@/modules/email-accounts/email-account.service", () => ({ syncAllAccounts: vi.fn() }));
vi.mock("@/modules/activities/activity.service", () => ({ sweepActivityReminders: vi.fn() }));
vi.mock("@/modules/exports/export.job", () => ({ cleanupExports: vi.fn() }));
vi.mock("@/modules/imports/import.job", () => ({ expireImports: vi.fn() }));
vi.mock("./subscription.notify", () => ({ announceSubscriptionWarning: vi.fn() }));
vi.mock("./subscription.repository", () => ({}));
vi.mock("@/modules/org-deletion/org-deletion.notices", () => ({ deletionNoticesReady: vi.fn() }));
vi.mock("@/modules/registration/registration.repository", () => ({ deleteExpiredPendingRegistrations: vi.fn() }));

import { expireImports } from "@/modules/imports/import.job";
import { deletionNoticeThreshold, finalNoticeValid, runCronTick, warningThreshold } from "./subscription.cron";

const DAY = 86_400_000;

describe("warningThreshold", () => {
  it("nessuna soglia se mancano piu' di 7 giorni o la prova e' finita", () => {
    expect(warningThreshold(7.01 * DAY)).toBeNull();
    expect(warningThreshold(14 * DAY)).toBeNull();
    expect(warningThreshold(0)).toBeNull();
    expect(warningThreshold(-DAY)).toBeNull();
  });

  it("sceglie la soglia piu' stretta raggiunta", () => {
    expect(warningThreshold(7 * DAY)).toBe(7);
    expect(warningThreshold(6.5 * DAY)).toBe(7);
    expect(warningThreshold(3 * DAY)).toBe(3);
    expect(warningThreshold(2.5 * DAY)).toBe(3);
    expect(warningThreshold(1 * DAY)).toBe(1);
    expect(warningThreshold(60_000)).toBe(1);
  });
});

describe("deletionNoticeThreshold", () => {
  const now = new Date("2026-10-21T12:00:00Z");
  const none = { days: null, warnedAt: null };
  const open = { overdueAllowed: true, since: null, now };

  it("soglie 7, 3, 1 una volta ciascuna", () => {
    expect(deletionNoticeThreshold(6 * DAY, none, open)).toBe(7);
    expect(deletionNoticeThreshold(6 * DAY, { days: 7, warnedAt: now }, open)).toBeNull();
    expect(deletionNoticeThreshold(2 * DAY, { days: 7, warnedAt: now }, open)).toBe(3);
    expect(deletionNoticeThreshold(2 * DAY, { days: 3, warnedAt: now }, open)).toBeNull();
    expect(deletionNoticeThreshold(0.5 * DAY, { days: 3, warnedAt: now }, open)).toBe(1);
    expect(deletionNoticeThreshold(0.5 * DAY, { days: 1, warnedAt: now }, open)).toBeNull();
    expect(deletionNoticeThreshold(10 * DAY, none, open)).toBeNull();
  });

  it("tempo finito: avviso finale, salvo uno recente dopo l'accensione", () => {
    expect(deletionNoticeThreshold(-DAY, none, open)).toBe(1);
    const old = { days: 1, warnedAt: new Date(now.getTime() - 30 * DAY) };
    expect(deletionNoticeThreshold(-DAY, old, open)).toBe(1);
    const recent = { days: 1, warnedAt: new Date(now.getTime() - 3_600_000) };
    expect(deletionNoticeThreshold(-DAY, recent, open)).toBeNull();
    expect(deletionNoticeThreshold(-DAY, recent, { ...open, since: now })).toBe(1);
    expect(deletionNoticeThreshold(-DAY, recent, { ...open, since: new Date(now.getTime() - DAY) })).toBeNull();
  });

  it("una richiesta oltre la data non riceve avvisi di recupero", () => {
    expect(deletionNoticeThreshold(-DAY, none, { ...open, overdueAllowed: false })).toBeNull();
  });
});

describe("finalNoticeValid", () => {
  const now = new Date("2026-10-21T12:00:00Z");
  const at = (ms: number) => ({ days: 1, warnedAt: new Date(now.getTime() - ms) });
  const H = 3_600_000;

  it("vale tra 20 ore e 7 giorni dopo l'accodamento", () => {
    const since = new Date(now.getTime() - 30 * DAY);
    expect(finalNoticeValid(at(19 * H), since, now)).toBe(false);
    expect(finalNoticeValid(at(21 * H), since, now)).toBe(true);
    expect(finalNoticeValid(at(7 * DAY), since, now)).toBe(true);
    expect(finalNoticeValid(at(8 * DAY), since, now)).toBe(false);
  });

  it("non vale senza soglia 1, senza ora, o prima dell'accensione", () => {
    const since = new Date(now.getTime() - 30 * DAY);
    expect(finalNoticeValid({ days: 3, warnedAt: new Date(now.getTime() - 2 * DAY) }, since, now)).toBe(false);
    expect(finalNoticeValid({ days: 1, warnedAt: null }, since, now)).toBe(false);
    // Senza l'ora dell'accensione non e' valido nessun avviso (fallisce chiuso).
    expect(finalNoticeValid(at(2 * DAY), null, now)).toBe(false);
    expect(finalNoticeValid(at(2 * DAY), new Date(now.getTime() - DAY), now)).toBe(false);
    expect(finalNoticeValid(at(2 * DAY), new Date(now.getTime() - 3 * DAY), now)).toBe(true);
  });
});

describe("passo importazioni", () => {
  it("esiste e riporta solo i conteggi", async () => {
    vi.mocked(expireImports).mockResolvedValue({ abortedUploads: 2, expiredArchives: 3 });
    const { steps } = await runCronTick(new Date("2026-10-27T12:00:00Z"));
    const s = steps.find((x) => x.name === "importazioni");
    expect(s).toEqual({ name: "importazioni", ok: true, detail: "2 caricamenti abortiti, 3 archivi scaduti" });
  });
});
