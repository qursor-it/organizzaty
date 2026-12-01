// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const m = vi.hoisted(() => ({ confirm: vi.fn(), resend: vi.fn() }));
vi.mock("@/app/dashboard/_components/logout-action", () => ({ logoutAction: vi.fn() }));
vi.mock("./actions", () => ({ confirmRegistrationAction: m.confirm, resendRegistrationAction: m.resend }));

import { ConfirmNotice, ConfirmRegistrationForm } from "./form";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function submit() {
  const f = document.querySelector("form")!;
  await act(async () => {
    fireEvent.submit(f);
  });
}

const props = { token: "tok", name: "Mario", email: "mario@rossi.it", organizationName: "Acme" };

describe("ConfirmRegistrationForm", () => {
  it("password debole: l'errore compare e il modulo resta", async () => {
    m.confirm.mockResolvedValue({ error: "La password deve avere almeno 8 caratteri." });
    render(<ConfirmRegistrationForm {...props} />);
    await submit();
    expect(screen.getByText("La password deve avere almeno 8 caratteri.")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
  });

  it("cap: il modulo lascia il posto al messaggio del giorno dopo", async () => {
    m.confirm.mockResolvedValue({ failure: "cap" });
    render(<ConfirmRegistrationForm {...props} />);
    await submit();
    expect(
      screen.getByText("Oggi abbiamo raggiunto il numero massimo di nuove aziende, riprova domani con lo stesso link."),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Password")).toBeNull();
  });

  it("email_taken: manda al login e al recupero password", async () => {
    m.confirm.mockResolvedValue({ failure: "email_taken" });
    render(<ConfirmRegistrationForm {...props} />);
    await submit();
    expect(screen.getByText(/ha già un account/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Vai all'accesso" }).getAttribute("href")).toBe("/login");
    expect(screen.getByRole("link", { name: "Recupera la password" }).getAttribute("href")).toBe("/password-dimenticata");
  });
});

describe("ConfirmNotice", () => {
  it("logged_in: c'e' un pulsante Esci", () => {
    render(<ConfirmNotice state="logged_in" token="tok" />);
    expect(screen.getByRole("button", { name: "Esci" })).toBeTruthy();
  });

  it("scaduto: 'Ricevi un nuovo link' manda il token e poi conferma senza dire altro", async () => {
    m.resend.mockResolvedValue({ resent: true });
    render(<ConfirmNotice state="expired" token="tok" />);
    expect(document.querySelector<HTMLInputElement>('input[name="token"]')?.value).toBe("tok");
    await submit();
    expect(m.resend).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/ti abbiamo mandato un nuovo link/)).toBeTruthy();
  });

  it("i collegamenti verso il login e il recupero sono quelli attesi e senza token", () => {
    render(<ConfirmNotice state="invalid" token="tok-segreto" />);
    const hrefs = Array.from(document.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["/login"]);
  });
});
