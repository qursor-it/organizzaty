// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("./actions", () => ({ requestPasswordResetAction: vi.fn() }));
vi.mock("next/image", () => ({ default: () => null }));

import ForgotPasswordPage from "./page";

afterEach(() => {
  cleanup();
});

describe("pagina /password-dimenticata", () => {
  it("mostra il modulo con la sola email", () => {
    render(<ForgotPasswordPage />);
    expect(screen.getByLabelText("Email")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Invia il link" })).toBeTruthy();
    expect(document.querySelectorAll("input[type=password]")).toHaveLength(0);
  });
});
