// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

/**
 * `useLinkStatus` vive dentro il Link di Next e fuori da una navigazione
 * ritorna sempre `pending: false`: qui è pilotato a mano per verificare
 * entrambi gli stati della tab.
 */
const pending = { value: false };
vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: { children: React.ReactNode; href: string } & Record<string, unknown>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  useLinkStatus: () => ({ pending: pending.value }),
}));

import { KanbanViewTabs } from "./view-tabs";

afterEach(() => {
  cleanup();
  pending.value = false;
});

function tabs(view: "board" | "archive" = "board") {
  return render(
    <KanbanViewTabs basePath="/dashboard/kanban" workspaceId="w1" view={view} />,
  );
}

describe("KanbanViewTabs", () => {
  it("porta il workspace in entrambi i link, così il cambio vista non lo perde", () => {
    tabs();

    expect(screen.getByRole("link", { name: /Board/ }).getAttribute("href")).toBe(
      "/dashboard/kanban?workspace=w1",
    );
    expect(screen.getByRole("link", { name: /Archivio/ }).getAttribute("href")).toBe(
      "/dashboard/kanban?workspace=w1&view=archive",
    );
  });

  it("evidenzia la vista corrente", () => {
    const { container } = tabs("archive");
    const archivio = screen.getByRole("link", { name: /Archivio/ });
    const board = screen.getByRole("link", { name: /Board/ });

    expect(archivio.className).toContain("bg-background");
    expect(board.className).not.toContain("bg-background");
    expect(container).toBeTruthy();
  });

  it("mentre la navigazione è in corso l'icona diventa una rotella", () => {
    // È l'unico riscontro quando la pagina arriva dalla cache del router: non
    // c'è attesa del server da coprire con lo scheletro, ma disegnare una
    // board piena costa comunque, e senza questo il click sembra inerte.
    pending.value = true;
    tabs();

    expect(screen.getAllByLabelText("Caricamento").length).toBeGreaterThan(0);
  });
});
