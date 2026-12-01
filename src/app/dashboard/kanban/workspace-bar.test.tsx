// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { WorkspaceBar, WorkspaceControls } from "./workspace-bar";

const updateMock = vi.fn<
  (state: unknown, formData: FormData) => Promise<{ success?: string; error?: string }>
>(async () => ({ success: "ok" }));
const deleteMock = vi.fn<
  (state: unknown, formData: FormData) => Promise<{ success?: string; error?: string }>
>(async () => ({ success: "ok" }));
vi.mock("./workspace-actions", () => ({
  createWorkspaceAction: vi.fn(),
  deleteWorkspaceAction: (...args: unknown[]) =>
    deleteMock(...(args as [unknown, FormData])),
  updateWorkspaceAction: (...args: unknown[]) =>
    updateMock(...(args as [unknown, FormData])),
}));
const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, refresh: vi.fn() }),
}));

function openMenu() {
  const trigger = screen.getByRole("button", { name: "Gestisci workspace" });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
  fireEvent.click(trigger);
}

afterEach(() => cleanup());
beforeEach(() => {
  updateMock.mockClear();
  deleteMock.mockClear();
  pushMock.mockClear();
});

describe("WorkspaceControls — menu «...» → rinomina/elimina", () => {
  it("«...» → Rinomina apre il dialog con nome e codice precompilati", () => {
    render(
      <WorkspaceControls
        key="w1"
        workspaceId="w1"
        workspaceName="Sito web"
        workspaceKey="SITO"
        basePath="/dashboard/kanban"
      />,
    );
    openMenu();
    fireEvent.click(screen.getByText("Rinomina"));

    expect(
      (screen.getByLabelText("Nome workspace") as HTMLInputElement).value,
    ).toBe("Sito web");
    expect(
      (screen.getByLabelText("Codice workspace") as HTMLInputElement).value,
    ).toBe("SITO");
  });

  it("il cambio workspace chiude il dialog e azzera i campi (bug: edit della board precedente)", () => {
    const { rerender } = render(
      <WorkspaceControls
        key="w1"
        workspaceId="w1"
        workspaceName="Sito web"
        workspaceKey="SITO"
        basePath="/dashboard/kanban"
      />,
    );
    openMenu();
    fireEvent.click(screen.getByText("Rinomina"));
    expect(screen.getByLabelText("Nome workspace")).toBeTruthy();

    // Cambio board: il call site monta il controllo con key={workspaceId}.
    rerender(
      <WorkspaceControls
        key="w2"
        workspaceId="w2"
        workspaceName="Altra board"
        workspaceKey="ALT"
        basePath="/dashboard/kanban"
      />,
    );

    // L'editor non deve sopravvivere al cambio…
    expect(screen.queryByLabelText("Nome workspace")).toBeNull();

    // …e riaperto mostra i dati della NUOVA board, non della precedente.
    openMenu();
    fireEvent.click(screen.getByText("Rinomina"));
    expect(
      (screen.getByLabelText("Nome workspace") as HTMLInputElement).value,
    ).toBe("Altra board");
    expect(
      (screen.getByLabelText("Codice workspace") as HTMLInputElement).value,
    ).toBe("ALT");
  });

  it("salva invia id, nome e codice del workspace corrente", async () => {
    render(
      <WorkspaceControls
        key="w1"
        workspaceId="w1"
        workspaceName="Sito web"
        workspaceKey="SITO"
        basePath="/dashboard/kanban"
      />,
    );
    openMenu();
    fireEvent.click(screen.getByText("Rinomina"));
    fireEvent.change(screen.getByLabelText("Nome workspace"), {
      target: { value: "Sito web v2" },
    });
    fireEvent.change(screen.getByLabelText("Codice workspace"), {
      target: { value: "SW2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salva" }));

    await waitFor(() => expect(updateMock).toHaveBeenCalled());
    const fd = updateMock.mock.calls[0]![1] as FormData;
    expect(fd.get("id")).toBe("w1");
    expect(fd.get("name")).toBe("Sito web v2");
    expect(fd.get("key")).toBe("SW2");
  });

  it("«...» → Elimina spazio chiede conferma e poi elimina il workspace", async () => {
    render(
      <WorkspaceControls
        key="w1"
        workspaceId="w1"
        workspaceName="Sito web"
        workspaceKey="SITO"
        basePath="/dashboard/kanban"
      />,
    );
    openMenu();
    fireEvent.click(screen.getByText("Elimina spazio"));

    expect(screen.getByText("Eliminare «Sito web»?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Elimina" }));

    await waitFor(() => expect(deleteMock).toHaveBeenCalled());
    const fd = deleteMock.mock.calls[0]![1] as FormData;
    expect(fd.get("id")).toBe("w1");
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/dashboard/kanban"));
  });

  it("con canEdit false non renderizza nulla", () => {
    render(
      <WorkspaceControls
        key="w1"
        workspaceId="w1"
        workspaceName="Sito web"
        workspaceKey={null}
        basePath="/dashboard/kanban"
        canEdit={false}
      />,
    );
    expect(screen.queryByRole("button", { name: "Gestisci workspace" })).toBeNull();
  });
});

describe("WorkspaceBar — cambio workspace", () => {
  const WORKSPACES = [
    { id: "w1", name: "Prodotto", key: "PRD" },
    { id: "w2", name: "Marketing", key: "MKT" },
  ];

  function renderBar(selectedId: string | null = "w1") {
    render(
      <WorkspaceBar
        workspaces={WORKSPACES}
        selectedId={selectedId}
        personal={false}
        basePath="/dashboard/kanban"
      />,
    );
  }

  it("ogni workspace è un link alla propria board (prefetch, nuova scheda, copia link)", () => {
    renderBar();
    expect(
      screen.getByRole("link", { name: "Prodotto" }).getAttribute("href"),
    ).toBe("/dashboard/kanban?workspace=w1");
    expect(
      screen.getByRole("link", { name: "Marketing" }).getAttribute("href"),
    ).toBe("/dashboard/kanban?workspace=w2");
  });

  it("marca il workspace corrente con aria-current", () => {
    renderBar("w2");
    expect(
      screen.getByRole("link", { name: "Marketing" }).getAttribute("aria-current"),
    ).toBe("page");
    expect(
      screen.getByRole("link", { name: "Prodotto" }).getAttribute("aria-current"),
    ).toBeNull();
  });

  it("memorizza in un cookie la board che si sta guardando", () => {
    // Cookie e non localStorage: lo legge il server, che così rende subito la
    // board giusta invece di farne rendere una e poi navigare altrove.
    renderBar("w2");
    expect(document.cookie).toContain("kanban_last_board=w2");
  });

  it("al click memorizza il workspace scelto", () => {
    renderBar();
    fireEvent.click(screen.getByRole("link", { name: "Marketing" }));
    expect(document.cookie).toContain("kanban_last_board=w2");
  });

  it("la board personale ha un ricordo suo, indipendente da quella di team", () => {
    render(
      <WorkspaceBar
        workspaces={WORKSPACES}
        selectedId="w1"
        personal
        basePath="/dashboard/kanban-personale"
      />,
    );
    expect(document.cookie).toContain("kanban_last_personal=w1");
  });
});
