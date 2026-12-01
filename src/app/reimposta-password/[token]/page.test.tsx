// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const peek = vi.fn();
vi.mock("@/modules/password-reset/password-reset.service", () => ({ peekPasswordReset: (t: string) => peek(t) }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("./actions", () => ({ resetPasswordAction: vi.fn() }));
vi.mock("next/image", () => ({ default: () => null }));

vi.mock("@/modules/support/support.stale", () => ({ dropDeadSupportCookie: vi.fn() }));

import ResetPasswordPage from "./page";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function show(token: string) {
  render(await ResetPasswordPage({ params: Promise.resolve({ token }) }));
}

describe("pagina /reimposta-password/[token]", () => {
  it("token valido: due campi password e il token solo nel campo nascosto", async () => {
    peek.mockResolvedValue("valid");
    await show("tok-123");
    expect(screen.getByLabelText("Nuova password")).toBeTruthy();
    expect(screen.getByLabelText("Conferma la password")).toBeTruthy();
    const links = Array.from(document.querySelectorAll("a")).map((a) => a.getAttribute("href") ?? "");
    expect(links.some((h) => h.includes("tok-123"))).toBe(false);
    expect(document.querySelector<HTMLInputElement>('input[name="token"]')?.value).toBe("tok-123");
  });

  it("token scaduto o usato: messaggio chiaro con il link per chiederne un altro", async () => {
    peek.mockResolvedValue("invalid");
    await show("vecchio");
    expect(screen.getByText("Il link non è valido o è scaduto.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Richiedi un nuovo link" }).getAttribute("href")).toBe(
      "/password-dimenticata",
    );
    expect(screen.queryByLabelText("Nuova password")).toBeNull();
  });
});
