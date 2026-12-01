// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("./actions", () => ({ requestAccountErasureAction: vi.fn() }));
vi.mock("next/image", () => ({ default: () => null }));

import RequestErasurePage from "./page";

beforeEach(() => {
});
afterEach(cleanup);

describe("pagina /cancella-account", () => {
  it("mostra il campo email", () => {
    render(RequestErasurePage());
    expect(screen.getByLabelText("Email")).toBeTruthy();
  });

});
