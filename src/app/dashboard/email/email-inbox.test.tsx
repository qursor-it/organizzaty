// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/dashboard/email",
  useSearchParams: () => new URLSearchParams(),
}));
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: { error: (...args: unknown[]) => toastError(...args), success: vi.fn() },
}));
vi.mock("@/components/editor/rich-field", () => ({
  RichField: ({ defaultValue }: { defaultValue?: string }) => (
    <div data-testid="editor">{defaultValue}</div>
  ),
}));
vi.mock("./actions", () => ({
  createEmailAccountAction: vi.fn(),
  updateEmailAccountAction: vi.fn(),
  deleteEmailAccountAction: vi.fn(),
  testConnectionAction: vi.fn(),
  syncEmailAccountAction: vi.fn(),
  forceResyncAction: vi.fn(),
  setEmailSyncAction: vi.fn(),
  sendEmailAction: vi.fn(),
  syncAllEmailAction: vi.fn(),
  retryEmailMatchAction: vi.fn(),
  createLeadFromEmailAction: vi.fn(),
  linkEmailAction: vi.fn(async () => ({ success: "Email collegata" })),
  getEmailAction: vi.fn(async (id: string) => ({
    email: { id, body: "Testo originale" },
  })),
}));

import { linkEmailAction, syncEmailAccountAction, testConnectionAction } from "./actions";
import { EmailAccountsSheet } from "./email-accounts-sheet";
import { EmailInbox } from "./email-inbox";
import type {
  EmailAccountOverview,
  EmailInbox as EmailInboxData,
  EmailListItem,
} from "@/modules/email-accounts/email-account.types";

const account: EmailAccountOverview = {
  id: "a1",
  userId: "u1",
  label: "Info",
  emailAddress: "info@studio.it",
  imapHost: "imap.studio.it",
  imapPort: 993,
  smtpHost: "smtp.studio.it",
  smtpPort: 465,
  syncEnabled: true,
  lastSyncAt: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  emailCount: 3,
  syncStatus: "never",
};

function item(id: string, over: Partial<EmailListItem> = {}): EmailListItem {
  return {
    id,
    direction: "inbound",
    subject: `Oggetto ${id}`,
    fromAddress: `${id}@cliente.it`,
    fromName: null,
    toAddresses: "info@studio.it",
    occurredAt: new Date("2026-09-24T08:00:00Z"),
    clientId: null,
    clientName: null,
    leadId: null,
    leadName: null,
    snippet: "anteprima",
    accountId: "a1",
    counterpart: `${id}@cliente.it`,
    linkCandidate: `${id}@cliente.it`,
    ...over,
  };
}

function inbox(items: EmailListItem[], over: Partial<EmailInboxData> = {}): EmailInboxData {
  return {
    items,
    total: items.length,
    page: 1,
    pageSize: 30,
    unmatchedTotal: items.length,
    suggestions: {},
    ...over,
  };
}

function renderInbox(data: EmailInboxData) {
  const props = {
    accounts: [account],
    filters: {},
    targets: { clients: [], leads: [] },
    canCreateLead: false,
    now: new Date("2026-09-24T10:00:00Z"),
  };
  const view = render(<EmailInbox {...props} inbox={data} />);
  return {
    ...view,
    rerenderInbox: (next: EmailInboxData) => view.rerender(<EmailInbox {...props} inbox={next} />),
  };
}

/** Oggetto dell'email aperta nel pannello di lettura. */
const openEmail = () => screen.getByRole("article").getAttribute("aria-label");

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("EmailInbox", () => {
  it("se l'email aperta sparisce dalla lista apre quella che ne prende il posto", () => {
    const { rerenderInbox } = renderInbox(inbox([item("a"), item("b"), item("c")]));

    fireEvent.click(screen.getByRole("button", { name: /Oggetto b/ }));
    expect(openEmail()).toBe("Oggetto b");

    // Collegata mentre si guardano le "Da collegare": al refresh non c'è più.
    rerenderInbox(inbox([item("a"), item("c")]));
    expect(openEmail()).toBe("Oggetto c");
  });

  it("R apre la risposta precompilata, ma non mentre si scrive", async () => {
    renderInbox(inbox([item("a", { subject: "Re: Preventivo" })]));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Rispondi" })).not.toHaveProperty("disabled", true),
    );

    fireEvent.keyDown(screen.getByRole("textbox", { name: "Cerca email" }), { key: "r" });
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.keyDown(window, { key: "r" });
    const dialog = await screen.findByRole("dialog");
    expect(dialog.querySelector<HTMLInputElement>("input[name=to]")?.value).toBe("a@cliente.it");
    expect(dialog.querySelector<HTMLInputElement>("input[name=subject]")?.value).toBe(
      "Re: Preventivo",
    );
  });

  it("la proposta per dominio collega l'email al cliente proposto", async () => {
    renderInbox(
      inbox([item("a")], {
        suggestions: { a: { kind: "client", id: "c1", name: "Dolce Vita" } },
      }),
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Collega a Dolce Vita" }));
    });

    expect(linkEmailAction).toHaveBeenCalledWith("a", { clientId: "c1" });
    expect(refresh).toHaveBeenCalled();
  });
});

describe("EmailAccountsSheet: richiesta fallita", () => {
  it.each([
    ["Sincronizza ora", syncEmailAccountAction],
    ["Prova connessione", testConnectionAction],
  ] as const)("%s: mostra un errore e torna cliccabile", async (name, action) => {
    vi.mocked(action).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<EmailAccountsSheet accounts={[account]} open onOpenChange={() => {}} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name }));
    });

    expect(toastError).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name })).not.toHaveProperty("disabled", true);
  });
});
