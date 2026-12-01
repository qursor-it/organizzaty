// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createQuote } from "@/tests/factories";
import type { QuoteDocumentSaveResult } from "../../actions";
import type { PayloadLine } from "./editor-state";
import type { QuoteWithLines } from "@/modules/quotes/quote.types";
import { QuoteEditorShell } from "./quote-editor-shell";

// L'azione di salvataggio è il confine sotto osservazione: il test guarda
// COSA arriva al server, non come è fatto il modulo.
const save = vi.fn<(id: string, payload: unknown) => Promise<QuoteDocumentSaveResult>>();
vi.mock("../../actions", () => ({
  updateQuoteDocumentAction: (id: string, payload: unknown) => save(id, payload),
  createQuoteVersionAction: async () => ({ versionNumber: 1 }),
}));
// TipTap non serve a queste interazioni e in jsdom costa un'eternità.
vi.mock("@/components/editor/rich-text-input", () => ({ RichTextInput: () => null }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(() => {
  cleanup();
  save.mockReset();
  refresh.mockReset();
});

/** Payload dell'ultimo salvataggio arrivato al server. */
function lastPayload(): { lines: PayloadLine[] } {
  const call = save.mock.calls.at(-1);
  if (!call) throw new Error("Nessun salvataggio inviato");
  return call[1] as { lines: PayloadLine[] };
}

function shell(quote: QuoteWithLines) {
  return (
    <QuoteEditorShell
      quote={quote}
      client={null}
      brand={{ name: "qursor", logoUrl: null, website: null }}
      fontKey="geist"
      issuer={null}
      clients={[{ id: "client-1", name: "ACME" }]}
      clauseTemplates={[]}
      canManage
    />
  );
}

function renderEditor() {
  const quote = createQuote({ clientId: "client-1" });
  return render(shell({ ...quote, lines: [] }));
}

/** Aggiunge una fase e le dà un titolo, poi forza il salvataggio. */
async function addPhase(title: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Aggiungi fase" }));
  });
  const titles = screen.getAllByPlaceholderText("Es. Analisi e progettazione");
  fireEvent.change(titles[titles.length - 1], { target: { value: title } });
  // La data salva subito e porta con sé tutto lo stato in attesa.
  await act(async () => {
    fireEvent.change(screen.getByLabelText("Data"), {
      target: { value: "2026-03-01" },
    });
  });
}

describe("QuoteEditorShell", () => {
  it("manda al salvataggio le fasi aggiunte, con quantità 1", async () => {
    save.mockResolvedValue({ success: true, updatedAt: "2026-02-01T00:00:00.000Z" });
    renderEditor();

    await addPhase("Analisi");

    expect(lastPayload().lines).toEqual([
      { title: "Analisi", quantity: 1, unitPrice: 0, taxRate: 0, discountAmount: 0 },
    ]);
  });

  it("riaggancia l'id assegnato dal database, così la fase non viene ricreata", async () => {
    save.mockResolvedValue({
      success: true,
      updatedAt: "2026-02-01T00:00:00.000Z",
      lines: [{ id: "db-1", position: 0 }],
      clauses: [],
    });
    renderEditor();

    await addPhase("Analisi");
    // Secondo salvataggio: la stessa fase deve viaggiare con il suo id.
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Valido fino al"), {
        target: { value: "2026-04-01" },
      });
    });

    expect(lastPayload().lines[0]).toMatchObject({ id: "db-1", title: "Analisi" });
  });

  it("una sezione aggiunta viaggia col suo titolo e una chiave personalizzata", async () => {
    save.mockResolvedValue({ success: true, updatedAt: "2026-02-01T00:00:00.000Z" });
    renderEditor();

    fireEvent.click(screen.getByRole("button", { name: /Sezioni opzionali/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Aggiungi sezione" }));
    });
    fireEvent.change(screen.getByPlaceholderText("Titolo della sezione"), {
      target: { value: "Tecnologie" },
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Data"), { target: { value: "2026-03-01" } });
    });

    const { sectionsConfig } = save.mock.calls.at(-1)![1] as {
      sectionsConfig: { key: string; title?: string; enabled: boolean }[];
    };
    expect(sectionsConfig.at(-1)).toMatchObject({
      key: expect.stringMatching(/^custom-/),
      title: "Tecnologie",
      enabled: true,
    });
  });

  it("un salvataggio chiesto mentre «Genera versione» sta salvando aspetta e usa il token aggiornato", async () => {
    let resolveFlush!: (result: QuoteDocumentSaveResult) => void;
    save
      .mockImplementationOnce(
        () =>
          new Promise<QuoteDocumentSaveResult>((resolve) => {
            resolveFlush = resolve;
          }),
      )
      .mockResolvedValue({ success: true, updatedAt: "2026-02-02T00:00:00.000Z" });
    renderEditor();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Genera versione" }));
    });
    expect(save).toHaveBeenCalledTimes(1);

    // Una scelta discreta salva subito: non deve partire in parallelo col token vecchio.
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Data"), { target: { value: "2026-03-01" } });
    });
    expect(save).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFlush({ success: true, updatedAt: "2026-02-01T00:00:00.000Z" });
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1][1]).toMatchObject({ expectedUpdatedAt: "2026-02-01T00:00:00.000Z" });
  });
});
