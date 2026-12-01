// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const getCurrentUser = vi.fn();
const getEntitlements = vi.fn();
const getLatestExport = vi.fn();
const redirect = vi.fn((to: string) => {
  throw new Error(`REDIRECT:${to}`);
});

vi.mock("next/navigation", () => ({ redirect: (to: string) => redirect(to) }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: () => getCurrentUser() }));
vi.mock("@/modules/subscriptions/subscription.entitlements", () => ({
  getEntitlements: (id: string) => getEntitlements(id),
}));
vi.mock("@/modules/exports/export.service", () => ({ getLatestExport: (a: unknown) => getLatestExport(a) }));
const getDeletion = vi.fn();
const getDeletionRunEnabled = vi.fn();
vi.mock("@/modules/org-deletion/org-deletion.repository", () => ({
  getDeletion: (id: string) => getDeletion(id),
  getDeletionRunEnabled: () => getDeletionRunEnabled(),
}));
const cardProps = vi.fn();
vi.mock("@/app/dashboard/impostazioni/delete-organization-props", () => ({
  deleteOrganizationCardProps: (...a: unknown[]) => cardProps(...a),
}));
vi.mock("@/app/dashboard/impostazioni/delete-organization-card", () => ({
  DeleteOrganizationCard: () => <div data-testid="delete-card">Cancella l&apos;azienda</div>,
}));
const leaveProps = vi.fn();
vi.mock("@/app/dashboard/profilo/leave-organization-props", () => ({
  leaveOrganizationCardProps: (...a: unknown[]) => leaveProps(...a),
}));
vi.mock("@/app/dashboard/profilo/leave-organization-card", () => ({
  LeaveOrganizationCard: () => <div>Scarica i tuoi dati e lascia l&apos;azienda</div>,
}));
vi.mock("./actions", () => ({ cancelDeletionAction: vi.fn() }));
vi.mock("@/app/dashboard/_components/logout-action", () => ({ logoutAction: vi.fn() }));
vi.mock("@/app/dashboard/impostazioni/organization-export-card", () => ({
  OrganizationExportCard: () => <div data-testid="export-card">Esporta i dati dell&apos;azienda</div>,
}));

import BloccatoPage from "./page";

const owner = { id: "u1", organizationId: "org1", role: "owner" };
const member = { id: "u2", organizationId: "org1", role: "member" };

function entitlements(state: string, extra: Record<string, unknown> = {}) {
  return {
    state,
    writable: state === "trial" || state === "active",
    lockedSince: new Date("2026-09-01T10:00:00Z"),
    currentPeriodEndsAt: null,
    ...extra,
  };
}

async function show() {
  render(await BloccatoPage({}));
}

beforeEach(() => {
  cardProps.mockResolvedValue({ organizationName: "Acme", graceDays: 30, hasPassword: true, needsCode: false, returnTo: "/bloccato" });
  leaveProps.mockResolvedValue({ counts: {}, lastOwner: false, keepsAccount: false, attachmentsOverCap: false, hasPassword: true, needsCode: false, returnTo: "/bloccato" });
  getLatestExport.mockResolvedValue(null);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("pagina di blocco", () => {
  it("prova finita, owner: titolo, data, piano spento, esporta ed esci", async () => {
    getCurrentUser.mockResolvedValue(owner);
    getEntitlements.mockResolvedValue(entitlements("locked"));
    await show();
    expect(screen.getByText("La tua prova è finita")).toBeTruthy();
    expect(screen.getByText(/1 settembre 2026/)).toBeTruthy();
    const plan = screen.getByRole("button", { name: "Scegli un piano" }) as HTMLButtonElement;
    expect(plan.disabled).toBe(true);
    expect(screen.getByText("Disponibile a breve")).toBeTruthy();
    expect(screen.getByTestId("export-card")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Esci" })).toBeTruthy();
  });

  it("prova finita, owner, esecuzione accesa: c'e' la scheda di cancellazione", async () => {
    getCurrentUser.mockResolvedValue(owner);
    getEntitlements.mockResolvedValue(entitlements("locked"));
    getDeletionRunEnabled.mockResolvedValue(true);
    await show();
    expect(screen.getByTestId("delete-card")).toBeTruthy();
  });

  it("prova finita: senza props (non owner, esecuzione spenta) niente scheda", async () => {
    getEntitlements.mockResolvedValue(entitlements("locked"));
    getCurrentUser.mockResolvedValue(member);
    cardProps.mockResolvedValue(null);
    await show();
    expect(screen.queryByTestId("delete-card")).toBeNull();
    expect(cardProps).toHaveBeenCalledWith(member, "/bloccato");
  });

  it("sospesa, owner: rimando all'assistenza, niente scheda", async () => {
    getCurrentUser.mockResolvedValue(owner);
    getEntitlements.mockResolvedValue(entitlements("suspended"));
    getDeletionRunEnabled.mockResolvedValue(true);
    await show();
    expect(screen.queryByTestId("delete-card")).toBeNull();
    expect(screen.getByText(/solo tramite l'assistenza/)).toBeTruthy();
  });

  it("abbonamento scaduto: titolo adatto", async () => {
    getCurrentUser.mockResolvedValue(owner);
    getEntitlements.mockResolvedValue(entitlements("locked", { currentPeriodEndsAt: new Date("2026-09-01T10:00:00Z") }));
    await show();
    expect(screen.getByText("Il tuo abbonamento è scaduto")).toBeTruthy();
  });

  it("sospesa: niente Scegli un piano, l'export resta", async () => {
    getCurrentUser.mockResolvedValue(owner);
    getEntitlements.mockResolvedValue(entitlements("suspended"));
    await show();
    expect(screen.getByText("Account sospeso")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Scegli un piano" })).toBeNull();
    expect(screen.getByTestId("export-card")).toBeTruthy();
  });

  it("in cancellazione, owner: data, annulla ed esporta", async () => {
    getCurrentUser.mockResolvedValue(owner);
    getEntitlements.mockResolvedValue(entitlements("deleting"));
    getDeletion.mockResolvedValue({ startedAt: null, scheduledFor: new Date("2026-11-20T10:00:00Z") });
    getDeletionRunEnabled.mockResolvedValue(true);
    await show();
    expect(screen.getByText("In cancellazione")).toBeTruthy();
    expect(screen.getByText(/verrà cancellata il 20 novembre 2026/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Annulla la cancellazione" })).toBeTruthy();
    expect(screen.getByTestId("export-card")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Scegli un piano" })).toBeNull();
  });

  it("in cancellazione, membro: data e scheda dei dati, niente annullo", async () => {
    getCurrentUser.mockResolvedValue(member);
    getEntitlements.mockResolvedValue(entitlements("deleting"));
    getDeletion.mockResolvedValue({ startedAt: null, scheduledFor: new Date("2026-11-20T10:00:00Z") });
    getDeletionRunEnabled.mockResolvedValue(true);
    await show();
    expect(screen.getByText(/20 novembre 2026/)).toBeTruthy();
    expect(screen.getByText("Scarica i tuoi dati e lascia l'azienda")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Annulla la cancellazione" })).toBeNull();
    expect(screen.queryByTestId("export-card")).toBeNull();
  });

  it("cancellazione in corso: solo lo stato", async () => {
    getCurrentUser.mockResolvedValue(owner);
    getEntitlements.mockResolvedValue(entitlements("deleting"));
    getDeletion.mockResolvedValue({ startedAt: new Date(), scheduledFor: new Date("2026-11-20T10:00:00Z") });
    getDeletionRunEnabled.mockResolvedValue(true);
    await show();
    expect(screen.getByText(/La cancellazione è in corso/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Annulla la cancellazione" })).toBeNull();
    expect(screen.queryByTestId("export-card")).toBeNull();
  });

  it.each(["locked", "suspended"])("membro, azienda %s: la scheda per lasciare l'azienda c'e', con il ritorno a /bloccato", async (state) => {
    getCurrentUser.mockResolvedValue(member);
    getEntitlements.mockResolvedValue(entitlements(state));
    await show();
    expect(screen.getByText("Scarica i tuoi dati e lascia l'azienda")).toBeTruthy();
    expect(leaveProps).toHaveBeenCalledWith(member, "/bloccato#lascia-azienda");
  });

  it("membro, cancellazione in corso: niente scheda dei dati", async () => {
    getCurrentUser.mockResolvedValue(member);
    getEntitlements.mockResolvedValue(entitlements("deleting"));
    getDeletion.mockResolvedValue({ startedAt: new Date(), scheduledFor: new Date("2026-11-20T10:00:00Z") });
    getDeletionRunEnabled.mockResolvedValue(true);
    leaveProps.mockResolvedValue(null);
    await show();
    expect(screen.getByText(/La cancellazione è in corso/)).toBeTruthy();
    expect(screen.queryByText("Scarica i tuoi dati e lascia l'azienda")).toBeNull();
  });

  it("membro, esecuzione spenta: in pausa senza data, con la scheda dei dati", async () => {
    getCurrentUser.mockResolvedValue(member);
    getEntitlements.mockResolvedValue(entitlements("deleting"));
    getDeletion.mockResolvedValue({ startedAt: null, scheduledFor: new Date("2026-11-20T10:00:00Z") });
    getDeletionRunEnabled.mockResolvedValue(false);
    await show();
    expect(screen.getByText(/Cancellazione in pausa, data da confermare/)).toBeTruthy();
    expect(screen.queryByText(/2026/)).toBeNull();
    expect(screen.getByText("Scarica i tuoi dati e lascia l'azienda")).toBeTruthy();
  });

  it("annullo fallito: l'owner vede il messaggio", async () => {
    getCurrentUser.mockResolvedValue(owner);
    getEntitlements.mockResolvedValue(entitlements("deleting"));
    getDeletion.mockResolvedValue({ startedAt: null, scheduledFor: new Date("2026-11-20T10:00:00Z") });
    getDeletionRunEnabled.mockResolvedValue(true);
    render(await BloccatoPage({ searchParams: Promise.resolve({ annullo: "errore" }) }));
    expect(screen.getByRole("alert").textContent).toContain("Non siamo riusciti ad annullare");
  });

  it("owner, cancellazione riapplicata dopo un ripristino: niente annullo", async () => {
    getCurrentUser.mockResolvedValue(owner);
    getEntitlements.mockResolvedValue(entitlements("deleting"));
    getDeletion.mockResolvedValue({ startedAt: null, scheduledFor: new Date("2026-11-20T10:00:00Z"), origin: "restore" });
    getDeletionRunEnabled.mockResolvedValue(true);
    await show();
    expect(screen.queryByRole("button", { name: "Annulla la cancellazione" })).toBeNull();
    expect(screen.getByTestId("export-card")).toBeTruthy();
  });

  it("owner, riga della cancellazione mancante: niente annullo", async () => {
    getCurrentUser.mockResolvedValue(owner);
    getEntitlements.mockResolvedValue(entitlements("deleting"));
    getDeletion.mockResolvedValue(null);
    getDeletionRunEnabled.mockResolvedValue(true);
    await show();
    expect(screen.queryByRole("button", { name: "Annulla la cancellazione" })).toBeNull();
  });

  it("esecuzione spenta: in pausa, senza data", async () => {
    getCurrentUser.mockResolvedValue(owner);
    getEntitlements.mockResolvedValue(entitlements("deleting"));
    getDeletion.mockResolvedValue({ startedAt: null, scheduledFor: new Date("2026-11-20T10:00:00Z") });
    getDeletionRunEnabled.mockResolvedValue(false);
    await show();
    expect(screen.getByText(/Cancellazione in pausa, data da confermare/)).toBeTruthy();
    expect(screen.queryByText(/2026/)).toBeNull();
  });

  it("un member: rivolgersi al titolare e solo Esci", async () => {
    getCurrentUser.mockResolvedValue(member);
    getEntitlements.mockResolvedValue(entitlements("locked"));
    await show();
    expect(screen.getByText(/Rivolgiti al titolare dell'azienda/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Scegli un piano" })).toBeNull();
    expect(screen.queryByTestId("export-card")).toBeNull();
    expect(getLatestExport).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Esci" })).toBeTruthy();
  });

  it("azienda attiva: rimanda alla dashboard", async () => {
    getCurrentUser.mockResolvedValue(owner);
    getEntitlements.mockResolvedValue(entitlements("active"));
    await expect(BloccatoPage({})).rejects.toThrow("REDIRECT:/dashboard");
  });

  it("senza sessione: rimanda al login", async () => {
    getCurrentUser.mockResolvedValue(null);
    await expect(BloccatoPage({})).rejects.toThrow("REDIRECT:/login");
  });
});
