// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const action = vi.hoisted(() => vi.fn());
vi.mock("./actions", () => ({ requestRegistrationAction: action }));

import { RegistrationForm } from "./form";

afterEach(() => {
  cleanup();
  action.mockReset();
});

async function submit() {
  await act(async () => {
    fireEvent.submit(screen.getByRole("button", { name: /Crea l'account/ }).closest("form")!);
  });
}

describe("RegistrationForm", () => {
  it("dopo un errore i campi gia' scritti restano, la casella dei termini no", async () => {
    action.mockResolvedValue({
      error: "Controlla i campi",
      values: { name: "Mario", email: "mario@rossi.it", organizationName: "Acme", invoicingMode: "azienda" },
    });
    render(<RegistrationForm termsUrl="https://t.example/termini" privacyUrl="https://t.example/privacy" />);
    await submit();
    expect((screen.getByLabelText("Il tuo nome") as HTMLInputElement).value).toBe("Mario");
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("mario@rossi.it");
    expect((screen.getByLabelText("Nome dell'azienda") as HTMLInputElement).value).toBe("Acme");
    expect((screen.getByLabelText("Fatturo come") as HTMLSelectElement).value).toBe("azienda");
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  });

  it("con l'esito closed mostra il messaggio e l'indirizzo di contatto", async () => {
    action.mockResolvedValue({ closed: true });
    render(<RegistrationForm termsUrl="https://t.example/termini" privacyUrl="https://t.example/privacy" contactEmail="info@qursor.it" />);
    await submit();
    expect(screen.getByText("Le registrazioni non sono ancora aperte.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "info@qursor.it" }).getAttribute("href")).toBe("mailto:info@qursor.it");
  });

  it("con l'esito closed e senza contatto non mostra indirizzi ne' mailto", async () => {
    action.mockResolvedValue({ closed: true });
    render(<RegistrationForm termsUrl="https://t.example/termini" privacyUrl="https://t.example/privacy" />);
    await submit();
    expect(screen.getByText(/chi gestisce questa installazione/)).toBeTruthy();
    expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
  });

  it("CAPTCHA spento: nessuno script del provider", async () => {
    render(<RegistrationForm termsUrl="https://t.example/termini" privacyUrl="https://t.example/privacy" captchaSiteKey={null} />);
    expect(document.getElementById("turnstile-api")).toBeNull();
    expect(document.querySelector('script[src*="challenges.cloudflare.com"]')).toBeNull();
    expect((screen.getByRole("button", { name: /Crea l'account/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("CAPTCHA acceso: carica lo script del provider e rende il widget con la chiave del sito", async () => {
    type Options = { callback: () => void; "expired-callback": () => void };
    const turnstile = { render: vi.fn((_el: HTMLElement, _o: Options) => "w1"), reset: vi.fn(), remove: vi.fn() };
    render(<RegistrationForm termsUrl="https://t.example/termini" privacyUrl="https://t.example/privacy" captchaSiteKey="sito-1x0000" />);
    const script = document.getElementById("turnstile-api") as HTMLScriptElement;
    expect(script.src).toContain("https://challenges.cloudflare.com/turnstile/v0/api.js");
    (window as unknown as { turnstile: typeof turnstile }).turnstile = turnstile;
    await act(async () => {
      script.dispatchEvent(new Event("load"));
    });
    expect(turnstile.render).toHaveBeenCalledWith(expect.any(HTMLElement), expect.objectContaining({ sitekey: "sito-1x0000" }));
    const button = () => screen.getByRole("button", { name: /Crea l'account/ }) as HTMLButtonElement;
    expect(button().disabled).toBe(true);
    const options = turnstile.render.mock.calls[0]![1];
    await act(async () => options.callback());
    expect(button().disabled).toBe(false);
    await act(async () => options["expired-callback"]());
    expect(button().disabled).toBe(true);
    await act(async () => options.callback());
    // Dopo una risposta del server il token e' bruciato: il widget si riarma.
    action.mockResolvedValue({ error: "Verifica non riuscita, riprova", captchaFailed: true });
    await submit();
    expect(screen.getByRole("alert").textContent).toBe("Verifica non riuscita, riprova");
    expect(turnstile.reset).toHaveBeenCalledWith("w1");
    // Il token e' bruciato: l'invio torna disattivato finche' il widget non ne da' un altro.
    expect(button().disabled).toBe(true);
    cleanup();
    expect(turnstile.remove).toHaveBeenCalledWith("w1");
    delete (window as unknown as { turnstile?: unknown }).turnstile;
    script.remove();
  });
});
