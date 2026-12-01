// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TaskBreadcrumb, nextProjectId } from "./task-breadcrumb";

// Stub jsdom per Radix Popover (ResizeObserver) e cmdk (scrollIntoView).
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(() => cleanup());

const WORKSPACES = [
  { id: "w1", name: "Alpha" },
  { id: "w2", name: "Beta" },
];
const CLIENTS = [
  { id: "c1", name: "ACME" },
  { id: "c2", name: "Globex" },
];
const PROJECTS = [
  { id: "p1", name: "Sito ACME", clientId: "c1" },
  { id: "p2", name: "App Globex", clientId: "c2" },
];

function renderCrumb(over: Partial<Parameters<typeof TaskBreadcrumb>[0]> = {}) {
  const onChange = vi.fn();
  render(
    <TaskBreadcrumb
      workspace={WORKSPACES[0]}
      client={CLIENTS[0]}
      project={PROJECTS[0]}
      code="ALP-3"
      taskHref="/dashboard/task/ALP-3"
      workspaces={WORKSPACES}
      clients={CLIENTS}
      projects={PROJECTS}
      hrefs={{
        workspace: "/dashboard/kanban?workspace=w1",
        client: "/dashboard/clienti/c1",
        project: "/dashboard/progetti/p1",
      }}
      onChange={onChange}
      {...over}
    />,
  );
  return onChange;
}

describe("nextProjectId", () => {
  it("mantiene il progetto se appartiene al nuovo cliente", () => {
    expect(nextProjectId("p1", "c1", PROJECTS)).toBe("p1");
  });
  it("azzera il progetto se non appartiene al nuovo cliente", () => {
    expect(nextProjectId("p1", "c2", PROJECTS)).toBe("");
  });
  it("azzera quando il cliente viene rimosso", () => {
    expect(nextProjectId("p1", "", PROJECTS)).toBe("");
  });
});

describe("TaskBreadcrumb", () => {
  it("mostra i segmenti con i nomi correnti e il codice", () => {
    // Cliente e progetto (ACME, Sito ACME) restano comunque coperti: sono il
    // bersaglio del click con cui partono i test dei rispettivi popover più
    // sotto, che quindi ne ripresuppongono già la presenza in pagina.
    renderCrumb();
    expect(screen.getByText("Alpha")).toBeDefined();
    expect(screen.getByText("ALP-3")).toBeDefined();
  });

  it("mostra i placeholder quando cliente e progetto mancano", () => {
    renderCrumb({ client: null, project: null });
    expect(screen.getByText("cliente")).toBeDefined();
    expect(screen.getByText("progetto")).toBeDefined();
  });

  it("i segmenti espongono aria-label descrittivi dell'affordance di edit", () => {
    renderCrumb();
    expect(
      screen.getByRole("button", { name: "Cambia workspace: Alpha" }),
    ).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Cambia cliente: ACME" }),
    ).toBeDefined();
  });

  it("il segmento senza valore ha aria-label 'Assegna …'", () => {
    renderCrumb({ client: null });
    expect(
      screen.getByRole("button", { name: "Assegna cliente" }),
    ).toBeDefined();
  });

  it("selezionare un cliente dal popover chiama onChange(clientId, id)", () => {
    const onChange = renderCrumb();
    fireEvent.click(screen.getByText("ACME"));
    fireEvent.click(screen.getByText("Globex"));
    expect(onChange).toHaveBeenCalledWith("clientId", "c2");
  });

  it("l'opzione Nessuno azzera il valore", () => {
    const onChange = renderCrumb();
    fireEvent.click(screen.getByText("ACME"));
    fireEvent.click(screen.getByText("Nessuno"));
    expect(onChange).toHaveBeenCalledWith("clientId", "");
  });

  it("il popover progetto elenca solo i progetti del cliente corrente", () => {
    renderCrumb();
    fireEvent.click(screen.getByText("Sito ACME"));
    // "Sito ACME" appare come segmento e come voce del popover; "App Globex" (c2) no.
    expect(screen.getAllByText("Sito ACME").length).toBeGreaterThan(1);
    expect(screen.queryByText("App Globex")).toBeNull();
  });

  it("senza onCreateProject non offre la creazione al volo", () => {
    renderCrumb();
    fireEvent.click(screen.getByText("Sito ACME"));
    fireEvent.change(screen.getByPlaceholderText("Cerca progetto…"), {
      target: { value: "Nuovo sito" },
    });
    expect(screen.queryByText("Crea «Nuovo sito»")).toBeNull();
  });

  it("con onCreateProject offre 'Crea «…»' per un nome non esistente", async () => {
    const onCreateProject = vi.fn().mockResolvedValue(true);
    renderCrumb({ onCreateProject });
    fireEvent.click(screen.getByText("Sito ACME"));
    fireEvent.change(screen.getByPlaceholderText("Cerca progetto…"), {
      target: { value: "Nuovo sito" },
    });
    fireEvent.click(await screen.findByText("Crea «Nuovo sito»"));
    expect(onCreateProject).toHaveBeenCalledWith("Nuovo sito");
  });

  it("non offre la creazione se il nome digitato esiste già", () => {
    const onCreateProject = vi.fn();
    renderCrumb({ onCreateProject });
    fireEvent.click(screen.getByText("Sito ACME"));
    fireEvent.change(screen.getByPlaceholderText("Cerca progetto…"), {
      target: { value: "sito acme" },
    });
    expect(screen.queryByText("Crea «sito acme»")).toBeNull();
  });

  it("senza cliente selezionato la creazione del progetto non è offerta", () => {
    const onCreateProject = vi.fn();
    renderCrumb({ client: null, project: null, onCreateProject });
    fireEvent.click(screen.getByText("progetto"));
    fireEvent.change(screen.getByPlaceholderText("Cerca progetto…"), {
      target: { value: "Nuovo sito" },
    });
    expect(screen.queryByText("Crea «Nuovo sito»")).toBeNull();
  });

  it("il chip finale copia il link del task negli appunti", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    renderCrumb();
    fireEvent.click(screen.getByText("ALP-3"));
    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}/dashboard/task/ALP-3`,
    );
  });

  it("senza codice il chip mostra 'Link' ma copia comunque l'URL del task", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    renderCrumb({ code: null, taskHref: "/dashboard/task/t1" });
    fireEvent.click(screen.getByText("Link"));
    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}/dashboard/task/t1`,
    );
  });

  it("il chip usa il fallback execCommand quando navigator.clipboard è undefined (http non-secure)", () => {
    // Contesto LAN in http: navigator.clipboard è undefined. Il click non deve
    // lanciare e deve ricorrere al fallback document.execCommand("copy").
    Object.defineProperty(navigator, "clipboard", {
      value: undefined,
      configurable: true,
    });
    const execCommand = vi.fn().mockReturnValue(true);
    document.execCommand = execCommand as typeof document.execCommand;
    renderCrumb();
    expect(() => fireEvent.click(screen.getByText("ALP-3"))).not.toThrow();
    expect(execCommand).toHaveBeenCalledWith("copy");
  });

  it("nel popover c'è il link Apri con l'href della superficie", () => {
    renderCrumb();
    fireEvent.click(screen.getByText("Alpha"));
    const link = screen.getByRole("link", { name: /apri/i });
    expect(link.getAttribute("href")).toBe("/dashboard/kanban?workspace=w1");
  });
});
