// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const peek = vi.fn();
vi.mock("@/modules/account-erasure/account-erasure.service", () => ({ peekAccountErasure: (t: string) => peek(t) }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("./actions", () => ({ confirmAccountErasureAction: vi.fn() }));
vi.mock("next/image", () => ({ default: () => null }));

import ConfirmErasurePage from "./page";

beforeEach(() => {
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const show = async (token: string) => render(await ConfirmErasurePage({ params: Promise.resolve({ token }) }));

describe("pagina /cancella-account/[token]", () => {
  it("token valido: campo password e token solo nel campo nascosto", async () => {
    peek.mockResolvedValue("valid");
    await show("tok-123");
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(document.querySelector<HTMLInputElement>('input[name="token"]')?.value).toBe("tok-123");
    const links = Array.from(document.querySelectorAll("a")).map((a) => a.getAttribute("href") ?? "");
    expect(links.some((h) => h.includes("tok-123"))).toBe(false);
  });

  it("scaduto e non valido: messaggi diversi ma nessun modulo", async () => {
    peek.mockResolvedValue("expired");
    await show("t");
    expect(screen.getByText("Il link è scaduto.")).toBeTruthy();
    cleanup();
    peek.mockResolvedValue("invalid");
    await show("t");
    expect(screen.getByText(/non è valido/)).toBeTruthy();
    expect(document.querySelector("form")).toBeNull();
  });

});
