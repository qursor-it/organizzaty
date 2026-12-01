// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SOFT_TONE_CLASS, statusTone } from "@/lib/status-badge";
import { TaskList, TaskListRow, type TaskRowData } from "./task-list-row";

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

afterEach(() => cleanup());
beforeEach(() => pushMock.mockClear());

function makeTask(over: Partial<TaskRowData> = {}): TaskRowData {
  return {
    id: "t1",
    code: "HUB-12",
    title: "Rifare la pagina profilo",
    status: "todo",
    priority: "medium",
    isPrivate: false,
    assignedToId: null,
    assigneeName: null,
    clientName: null,
    projectName: null,
    ...over,
  };
}

const USERS = [{ id: "u1", name: "Gianni Ferrari" }];

describe("TaskListRow", () => {
  it("mostra code, titolo come link e lucchetto se privato", () => {
    render(
      <TaskList>
        <TaskListRow task={makeTask({ isPrivate: true })} href="/dashboard/task/HUB-12" />
      </TaskList>,
    );
    expect(screen.getByText("HUB-12")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Rifare la pagina profilo/ })).toBeTruthy();
    expect(screen.getByLabelText("Privato")).toBeTruthy();
  });

  it("barra il code quando il task è chiuso (done/cancelled)", () => {
    render(
      <TaskList>
        <TaskListRow task={makeTask({ status: "done" })} />
      </TaskList>,
    );
    expect(screen.getByText("HUB-12").className).toContain("line-through");
  });

  it("non barra il code per gli stati aperti", () => {
    render(
      <TaskList>
        <TaskListRow task={makeTask({ status: "in_progress" })} />
      </TaskList>,
    );
    expect(screen.getByText("HUB-12").className).not.toContain("line-through");
  });

  it("mostra i chip cliente/progetto solo se presenti", () => {
    const { rerender } = render(
      <TaskList>
        <TaskListRow task={makeTask({ clientName: "ACME", projectName: "Sito web" })} />
      </TaskList>,
    );
    expect(screen.getByText("ACME")).toBeTruthy();
    expect(screen.getByText("Sito web")).toBeTruthy();
    rerender(
      <TaskList>
        <TaskListRow task={makeTask()} />
      </TaskList>,
    );
    expect(screen.queryByText("ACME")).toBeNull();
  });

  it("senza onPatch è read-only: nessun bottone di modifica", () => {
    render(
      <TaskList>
        <TaskListRow task={makeTask()} />
      </TaskList>,
    );
    expect(screen.queryByRole("button", { name: /Cambia stato/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Priorità/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Assegna/ })).toBeNull();
  });

  it("in sola lettura il chip porta il nome della colonna, non l'etichetta generica", () => {
    render(
      <TaskList>
        <TaskListRow task={makeTask({ status: "in_progress", columnName: "In test" })} />
      </TaskList>,
    );
    // getByText prende il testo interno; la pastiglia con i colori è il padre.
    const pastiglia = screen.getByText("In test").parentElement;
    expect(screen.queryByText("In corso")).toBeNull();
    // Il colore continua a venire dallo stato: la colonna cambia le parole,
    // non il codice cromatico con cui si legge la board da sempre.
    expect(pastiglia?.className).toContain(SOFT_TONE_CLASS[statusTone("task", "in_progress")]);
    expect(pastiglia?.className).not.toContain(SOFT_TONE_CLASS.neutral);
  });

  it("senza colonna resta l'etichetta generica dello stato", () => {
    render(
      <TaskList>
        <TaskListRow task={makeTask({ status: "in_progress" })} />
      </TaskList>,
    );
    expect(screen.getByText("In corso")).toBeTruthy();
  });

  it("se la riga è modificabile il chip torna generico: è il controllo che cambia stato", () => {
    render(
      <TaskList>
        <TaskListRow
          task={makeTask({ status: "in_progress", columnName: "In test" })}
          onPatch={vi.fn()}
        />
      </TaskList>,
    );
    // Il menu propone stati, non colonne: l'etichetta deve dire la stessa lingua.
    expect(screen.getByText("In corso")).toBeTruthy();
    expect(screen.queryByText("In test")).toBeNull();
  });

  it("con showStatus false il chip stato non compare", () => {
    render(
      <TaskList>
        <TaskListRow task={makeTask()} showStatus={false} />
      </TaskList>,
    );
    expect(screen.queryByText("Da fare")).toBeNull();
  });

  it("cambio stato dal popover chiama onPatch", () => {
    const onPatch = vi.fn();
    render(
      <TaskList>
        <TaskListRow task={makeTask()} users={USERS} onPatch={onPatch} />
      </TaskList>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Cambia stato/ }));
    fireEvent.click(screen.getByRole("button", { name: "In corso" }));
    expect(onPatch).toHaveBeenCalledWith("t1", { status: "in_progress" });
  });

  it("cambio priorità dal popover chiama onPatch", () => {
    const onPatch = vi.fn();
    render(
      <TaskList>
        <TaskListRow task={makeTask()} users={USERS} onPatch={onPatch} />
      </TaskList>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Priorità: Media" }));
    fireEvent.click(screen.getByRole("button", { name: "Urgente" }));
    expect(onPatch).toHaveBeenCalledWith("t1", { priority: "urgent" });
  });

  it("assegnazione dal popover chiama onPatch (utente e Nessuno)", () => {
    const onPatch = vi.fn();
    render(
      <TaskList>
        <TaskListRow task={makeTask({ assignedToId: "u1", assigneeName: "Gianni Ferrari" })} users={USERS} onPatch={onPatch} />
      </TaskList>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Assegnato a Gianni Ferrari/ }));
    fireEvent.click(screen.getByRole("button", { name: /Nessuno/ }));
    expect(onPatch).toHaveBeenCalledWith("t1", { assignedToId: null });
  });

  it("il click sulla riga (zona non interattiva) apre il task via onOpen", () => {
    const onOpen = vi.fn();
    render(
      <TaskList>
        <TaskListRow task={makeTask()} onOpen={onOpen} />
      </TaskList>,
    );
    fireEvent.click(document.querySelector('[data-task-id="t1"]')!);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("il click sulla riga naviga all'href", () => {
    render(
      <TaskList>
        <TaskListRow task={makeTask()} href="/dashboard/task/HUB-12" />
      </TaskList>,
    );
    fireEvent.click(document.querySelector('[data-task-id="t1"]')!);
    expect(pushMock).toHaveBeenCalledWith("/dashboard/task/HUB-12");
  });

  it("il click sul titolo apre una sola volta (niente doppio onOpen)", () => {
    const onOpen = vi.fn();
    render(
      <TaskList>
        <TaskListRow task={makeTask()} onOpen={onOpen} />
      </TaskList>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Rifare la pagina profilo/ }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("il click sui controlli (stato/priorità/avatar) non apre il task", () => {
    const onOpen = vi.fn();
    const onPatch = vi.fn();
    render(
      <TaskList>
        <TaskListRow task={makeTask()} onOpen={onOpen} users={USERS} onPatch={onPatch} />
      </TaskList>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Cambia stato/ }));
    fireEvent.click(screen.getByRole("button", { name: /Priorità: Media/ }));
    fireEvent.click(screen.getByRole("button", { name: "Assegna task" }));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("il click sulle azioni nello slot actions non apre il task", () => {
    const onOpen = vi.fn();
    render(
      <TaskList>
        <TaskListRow
          task={makeTask()}
          onOpen={onOpen}
          actions={<button type="button">Riapri</button>}
        />
      </TaskList>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Riapri" }));
    expect(onOpen).not.toHaveBeenCalled();
  });
});
