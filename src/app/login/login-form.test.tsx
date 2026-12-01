// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("./actions", () => ({ loginAction: vi.fn() }));

import { LoginForm } from "./login-form";

afterEach(cleanup);

describe("LoginForm", () => {
  it("ha il link Password dimenticata?", () => {
    render(<LoginForm />);
    expect(screen.getByRole("link", { name: "Password dimenticata?" }).getAttribute("href")).toBe(
      "/password-dimenticata",
    );
    expect(screen.queryByText(/Password aggiornata/)).toBeNull();
  });

  it("il link Crea un account c'e' solo se la registrazione e' aperta", () => {
    const { unmount } = render(<LoginForm />);
    expect(screen.queryByRole("link", { name: "Crea un account" })).toBeNull();
    unmount();
    render(<LoginForm signupOpen />);
    expect(screen.getByRole("link", { name: "Crea un account" }).getAttribute("href")).toBe("/registrati");
  });

  it("dopo il recupero mostra il messaggio", () => {
    render(<LoginForm passwordChanged />);
    expect(screen.getByText("Password aggiornata, accedi di nuovo.")).toBeTruthy();
  });

  it("dopo la disattivazione del codice a due passaggi dice di entrare con la password", () => {
    render(<LoginForm totpDisabled />);
    expect(screen.getByRole("status").textContent).toBe("Codice a due passaggi disattivato. Entra con la password.");
  });

  it("senza il parametro il messaggio non c'e'", () => {
    render(<LoginForm />);
    expect(screen.queryByText(/Codice a due passaggi disattivato/)).toBeNull();
  });

  it("dopo l'accettazione di un invito mostra Account creato, accedi", () => {
    render(<LoginForm accountCreated />);
    expect(screen.getByRole("status").textContent).toBe("Account creato, accedi.");
  });

  it("dopo l'uscita dall'azienda dice che l'account e' stato cancellato", () => {
    render(<LoginForm leftOrganization />);
    expect(screen.getByRole("status").textContent).toBe("Hai lasciato l'azienda: il tuo account è stato cancellato.");
  });

  it("dopo l'uscita da un'azienda con altre aziende dice che l'account resta", () => {
    render(<LoginForm leftOrganization accountKept />);
    expect(screen.getByRole("status").textContent).toBe("Hai lasciato l'azienda: il tuo account resta per le altre aziende.");
  });

  it("un rifiuto qualunque: messaggio generico, senza dire il perche'", () => {
    render(<LoginForm oauthError="AccessDenied" />);
    expect(screen.getByRole("alert").textContent).toBe("Accesso non riuscito. Controlla email e password.");
  });

  it("secondo passo non superato: invita a ricominciare", () => {
    render(<LoginForm oauthError="secondo-passo" />);
    expect(screen.getByRole("alert").textContent).toBe("Codice non valido o troppi tentativi. Ricomincia dall'accesso.");
  });
});
