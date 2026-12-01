// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const { createAction } = vi.hoisted(() => ({ createAction: vi.fn() }));
vi.mock("./actions", () => ({ createInvitationAction: createAction }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { InviteByEmailDialog } from "./invite-by-email-dialog";

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.releasePointerCapture = vi.fn();
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

vi.setConfig({ testTimeout: 20_000 });

afterEach(async () => {
  await act(async () => {});
  cleanup();
  vi.clearAllMocks();
});

async function open(props = { canChooseRole: true, canGrantModules: true }) {
  render(<InviteByEmailDialog {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Invita per email" }));
  return (await screen.findByLabelText("Nome")) as HTMLInputElement;
}

async function submit(nome: HTMLInputElement) {
  fireEvent.change(nome, { target: { value: "Luisa" } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "luisa@example.it" } });
  await act(async () => {
    fireEvent.submit(nome.form as HTMLFormElement);
  });
}

describe("InviteByEmailDialog", () => {
  it("l'owner vede ruolo e permessi per modulo", async () => {
    await open();
    expect(screen.getByLabelText("Ruolo")).toBeTruthy();
    expect(screen.getByText("Permessi per modulo")).toBeTruthy();
  });

  it("chi non e' owner non vede ne' ruolo ne' permessi: entra come membro", async () => {
    await open({ canChooseRole: false, canGrantModules: false });
    expect(screen.queryByLabelText("Ruolo")).toBeNull();
    expect(screen.queryByText("Permessi per modulo")).toBeNull();
    expect(document.querySelector<HTMLInputElement>('input[name="role"]')?.value).toBe("member");
  });

  it("invia nome, email e permessi alla server action", async () => {
    createAction.mockResolvedValue({ ok: true, link: null, email: "luisa@example.it", emailError: null });
    await submit(await open());
    await waitFor(() => expect(createAction).toHaveBeenCalledTimes(1));
    const sent = createAction.mock.calls[0]![1] as FormData;
    expect(sent.get("name")).toBe("Luisa");
    expect(sent.get("email")).toBe("luisa@example.it");
    expect(JSON.parse(String(sent.get("grants")))).toBeInstanceOf(Array);
    expect(await screen.findByText(/Abbiamo mandato l'invito a luisa@example.it/)).toBeTruthy();
    expect(screen.queryByLabelText("Link dell'invito")).toBeNull();
  });

  it("senza SMTP mostra il link una volta, con l'avviso, e alla chiusura sparisce", async () => {
    createAction.mockResolvedValue({
      ok: true,
      link: "https://app.example.it/invito/abc123",
      email: "luisa@example.it",
      emailError: null,
    });
    await submit(await open());
    const campo = (await screen.findByLabelText("Link dell'invito")) as HTMLInputElement;
    expect(campo.value).toBe("https://app.example.it/invito/abc123");
    expect(screen.getByRole("button", { name: "Copia link" })).toBeTruthy();
    expect(screen.getByText(/L'invio delle email non è ancora attivo/)).toBeTruthy();
    expect(screen.getByText(/Non sarà più visibile/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Chiudi" }));
    await waitFor(() => expect(screen.queryByLabelText("Link dell'invito")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Invita per email" }));
    expect(await screen.findByLabelText("Nome")).toBeTruthy();
    expect(screen.queryByLabelText("Link dell'invito")).toBeNull();
  });

  it("email non partita: lo dice in parole chiare", async () => {
    createAction.mockResolvedValue({ ok: true, link: null, email: "luisa@example.it", emailError: "ETIMEDOUT" });
    await submit(await open());
    expect(await screen.findByText(/l'email non è partita: il server di posta non ha risposto in tempo/)).toBeTruthy();
  });

  it.each([
    "Hai raggiunto il limite di 5 utenti della tua fascia: disattiva un utente o chiedi più posti.",
    "Questa email ha già un account su Organizzaty.",
    "La prova è finita: scegli un piano o esporta i dati",
    "Troppi inviti in poco tempo: riprova più tardi.",
  ])("mostra l'errore del servizio: %s", async (messaggio) => {
    createAction.mockResolvedValue({ ok: false, error: messaggio });
    await submit(await open());
    expect((await screen.findByRole("alert")).textContent).toBe(messaggio);
    expect(screen.getByLabelText("Nome")).toBeTruthy();
  });
});
