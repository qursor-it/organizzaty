// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { InvitationView } from "@/modules/invitations/invitation.service";

const { resend, revoke, refresh, toast } = vi.hoisted(() => ({
  resend: vi.fn(),
  revoke: vi.fn(),
  refresh: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock("./actions", () => ({ resendInvitationAction: resend, revokeInvitationAction: revoke }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("sonner", () => ({ toast }));

import { InvitationsPanel } from "./invitations-panel";

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(async () => {
  await act(async () => {});
  cleanup();
  vi.clearAllMocks();
});

function inv(over: Partial<InvitationView>): InvitationView {
  return {
    id: "i1",
    email: "luisa@example.it",
    name: "Luisa",
    role: "member",
    moduleAccess: [],
    status: "pending",
    expiresAt: new Date("2030-01-10T10:00:00Z"),
    emailSentAt: new Date("2030-01-03T10:00:00Z"),
    emailError: null,
    invitedByName: "Anna",
    ...over,
  };
}

describe("InvitationsPanel", () => {
  it("senza inviti lo dice", () => {
    render(<InvitationsPanel invitations={[]} />);
    expect(screen.getByText("Nessun invito per ora.")).toBeTruthy();
  });

  it("elenca email, stato e azioni solo per gli inviti ancora aperti", () => {
    render(
      <InvitationsPanel
        invitations={[
          inv({ id: "a", email: "a@example.it" }),
          inv({ id: "b", email: "b@example.it", status: "expired" }),
          inv({ id: "c", email: "c@example.it", status: "accepted" }),
          inv({ id: "d", email: "d@example.it", status: "revoked" }),
        ]}
      />,
    );
    expect(screen.getByText("In attesa")).toBeTruthy();
    expect(screen.getByText("Scaduto")).toBeTruthy();
    expect(screen.getByText("Accettato")).toBeTruthy();
    expect(screen.getByText("Revocato")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Rinvia" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Revoca" })).toHaveLength(2);
  });

  it("email non inviata in parole chiare", () => {
    render(<InvitationsPanel invitations={[inv({ emailSentAt: null, emailError: "EAUTH" })]} />);
    expect(screen.getByText("Email non inviata: il server di posta ha rifiutato l'accesso")).toBeTruthy();
  });

  it("Rinvia chiama l'azione e conferma con un messaggio", async () => {
    resend.mockResolvedValue({ ok: true, message: "Invito rinviato a luisa@example.it", link: null, emailError: null });
    render(<InvitationsPanel invitations={[inv({})]} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Rinvia" }));
    });
    await waitFor(() => expect(resend).toHaveBeenCalledWith("i1"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Invito rinviato a luisa@example.it"));
    expect(screen.queryByLabelText("Link dell'invito")).toBeNull();
  });

  it("Rinvia senza SMTP: la finestra mostra il link con l'avviso e poi lo perde", async () => {
    resend.mockResolvedValue({ ok: true, link: "https://app.example.it/invito/nuovo", emailError: null });
    render(<InvitationsPanel invitations={[inv({})]} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Rinvia" }));
    });
    const campo = (await screen.findByLabelText("Link dell'invito")) as HTMLInputElement;
    expect(campo.value).toBe("https://app.example.it/invito/nuovo");
    expect(screen.getByText(/Non sarà più visibile/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Chiudi" }));
    await waitFor(() => expect(screen.queryByLabelText("Link dell'invito")).toBeNull());
  });

  it("un errore del servizio e' mostrato, non ingoiato", async () => {
    resend.mockResolvedValue({ ok: false, error: "Hai raggiunto il limite di 5 utenti della tua fascia" });
    render(<InvitationsPanel invitations={[inv({})]} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Rinvia" }));
    });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Hai raggiunto il limite di 5 utenti della tua fascia"));
  });

  it("Revoca chiede conferma e non revoca prima", async () => {
    revoke.mockResolvedValue({ ok: true, message: "Invito revocato" });
    render(<InvitationsPanel invitations={[inv({})]} />);
    fireEvent.click(screen.getByRole("button", { name: "Revoca" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Revocare l'invito?")).toBeTruthy();
    expect(revoke).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Revoca invito" }));
    });
    await waitFor(() => expect(revoke).toHaveBeenCalledWith("i1"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Invito revocato"));
    expect(refresh).toHaveBeenCalled();
  });

  it("annullando la conferma non revoca", async () => {
    render(<InvitationsPanel invitations={[inv({})]} />);
    fireEvent.click(screen.getByRole("button", { name: "Revoca" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Annulla" }));
    expect(revoke).not.toHaveBeenCalled();
  });
});
