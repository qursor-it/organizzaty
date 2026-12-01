// @vitest-environment jsdom
import { cleanup, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));

import { AuditEntrySheet } from "./audit-entry-sheet";
import { AuditLogTable, type AuditEntryView } from "./audit-log-table";

const base: AuditEntryView = {
  id: "e1",
  userId: null,
  userName: null,
  channel: null,
  action: "support.session_started",
  entityType: "Organization",
  entityId: "org1",
  before: null,
  after: { operatorName: "Amministratore E2E", reason: "Ticket 1" },
  ipAddress: null,
  userAgent: null,
  createdAt: "2026-10-12T10:00:00.000Z",
};

function cellaChi(entry: AuditEntryView) {
  const view = render(<AuditLogTable entries={[entry]} todayKey="2026-10-12" yesterdayKey="2026-10-11" />);
  const riga = view.getByRole("button", { name: /Dettaglio/ });
  return within(riga).getAllByRole("cell")[1];
}

afterEach(cleanup);

describe("colonna Chi dell'Audit", () => {
  it("senza utente e senza nome: Sistema", () => {
    expect(cellaChi(base).textContent).toBe("Sistema");
  });

  it("senza utente ma con il nome dell'operatore: nome e via supporto", () => {
    const cella = cellaChi({ ...base, userName: "Amministratore E2E", channel: "support" });
    expect(cella.textContent).toContain("Amministratore E2E");
    expect(cella.textContent).toContain("via supporto");
    expect(cella.textContent).not.toContain("Sistema");
    expect(cella.textContent).toContain("AE");
  });

  it("utente normale: nome senza via supporto", () => {
    const cella = cellaChi({ ...base, userId: "u1", userName: "Mario Rossi", action: "create" });
    expect(cella.textContent).toContain("Mario Rossi");
    expect(cella.textContent).not.toContain("via supporto");
  });
});

describe("dettaglio dell'Audit", () => {
  it("l'operatore del supporto compare come autore, non Sistema", () => {
    render(<AuditEntrySheet entry={{ ...base, userName: "Amministratore E2E", channel: "support" }} onClose={() => {}} />);
    const testo = document.body.textContent ?? "";
    expect(testo).toContain("Amministratore E2E");
    expect(testo).toContain("via supporto");
    expect(testo).not.toContain("Sistema");
    expect(testo).toContain("Operatore");
  });

  it("senza nome: Sistema", () => {
    render(<AuditEntrySheet entry={base} onClose={() => {}} />);
    expect(document.body.textContent).toContain("Sistema");
  });
});
