import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/modules/platform/platform.actions", () => {
  const noop = vi.fn();
  return {
    activateOrganizationAction: noop,
    cancelOrganizationDeletionAction: noop,
    changePlanAction: noop,
    extendTrialAction: noop,
    reactivateOrganizationAction: noop,
    setOrganizationLimitsAction: noop,
    setSubscriptionNoteAction: noop,
    setSupportAccessAction: noop,
    startOrganizationDeletionAction: noop,
    suspendOrganizationAction: noop,
  };
});

import { OrganizationActions, type OrganizationActionsProps } from "./organization-actions";
import type { DeletionPanelData } from "@/modules/platform/platform.deletion-panel";

const base: OrganizationActionsProps = {
  organizationId: "org1",
  organizationName: "Azienda Prova",
  status: "active",
  planKey: "team",
  plans: [],
  note: null,
  storageLimitBytesOverride: null,
  userLimitOverride: null,
  modulesOverride: [],
};
const idle: DeletionPanelData = { canStart: true, graceDays: 30, request: null, paused: false };
const html = (p: Partial<OrganizationActionsProps>) => renderToStaticMarkup(<OrganizationActions {...base} {...p} />);
const request = (over: Partial<NonNullable<DeletionPanelData["request"]>> = {}) => ({
  scheduledFor: new Date("2026-11-20T10:00:00Z"),
  phase: null,
  started: false,
  lastError: null,
  rows: { Task: 5 },
  files: 2,
  ...over,
});

describe("scheda azienda: cancellazione", () => {
  it("offre l'avvio con nome da riscrivere, motivo e le due attese", () => {
    const out = html({ deletion: idle });
    expect(out).toContain("Avvia la cancellazione");
    expect(out).toContain('name="confirmName"');
    expect(out).toContain('name="reason"');
    expect(out).toContain("Attesa abbreviata");
    expect(out).not.toContain("Accendi l&#x27;esecuzione");
  });

  it("con l'esecuzione o la posta spente il modulo e' spento e dice cosa fare", () => {
    const out = html({ deletion: { ...idle, canStart: false } });
    expect(out).toContain("Accendi l&#x27;esecuzione delle cancellazioni nelle impostazioni prima di avviarne una");
    expect(out).toContain("<fieldset disabled");
    const form = out.slice(out.indexOf("Avvia la cancellazione"));
    expect(form).toMatch(/<input[^>]*disabled=""[^>]*name="reason"/);
    expect(form).toMatch(/<button[^>]*disabled[^>]*>Avvia la cancellazione/);
  });

  it("deleting: niente Sospendi, data, fase, avanzamento senza id, ultimo errore e Annulla", () => {
    const out = html({ status: "deleting", deletion: { ...idle, request: request({ phase: "rows", lastError: "timeout" }) } });
    expect(out).not.toContain("Sospendi");
    expect(out).toContain("Fase: righe");
    expect(out).toContain("5 righe e 2 file");
    expect(out).toContain("Ultimo errore: timeout");
    expect(out).toContain("Annulla la cancellazione");
  });

  it("dopo il punto di non ritorno non si annulla", () => {
    const out = html({ status: "deleting", deletion: { ...idle, request: request({ started: true }) } });
    expect(out).toContain("In corso: non si può annullare");
    expect(out).not.toContain("Annulla la cancellazione");
  });

  it("in pausa con l'esecuzione spenta", () => {
    const out = html({ status: "deleting", deletion: { ...idle, canStart: false, paused: true, request: request() } });
    expect(out).toContain("Cancellazione in pausa, data da confermare");
  });

  it("azienda senza owner", () => {
    expect(html({ deletion: idle, withoutOwner: true })).toContain("Azienda senza owner");
    expect(html({ deletion: idle, withoutOwner: false })).not.toContain("Azienda senza owner");
  });

  it("un'azienda sospesa offre l'avvio (solo la piattaforma puo') e segnala l'assenza di owner", () => {
    const out = html({ status: "suspended", deletion: idle, withoutOwner: true });
    expect(out).toContain("Avvia la cancellazione");
    expect(out).toContain("l&#x27;owner non può chiedere la cancellazione");
    expect(out).toContain("Azienda senza owner");
  });
});
