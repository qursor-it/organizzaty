// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: refreshMock }) }));
const uploadMock = vi.fn();
vi.mock("./import-upload", () => {
  class ImportUploadError extends Error {
    importCode?: string;
    constructor(message: string, importCode?: string) {
      super(message);
      this.importCode = importCode;
    }
  }
  class ImportCompleteError extends ImportUploadError {}
  return { ImportUploadError, ImportCompleteError, uploadArchive: (...a: unknown[]) => uploadMock(...a) };
});

import { OrganizationImportCard, type ImportJobState } from "./organization-import-card";
import { ImportCompleteError, ImportUploadError } from "./import-upload";

const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
  uploadMock.mockReset();
  refreshMock.mockReset();
});

const job = (patch: Partial<ImportJobState> = {}): ImportJobState => ({
  id: "j1",
  status: "failed",
  phase: null,
  archiveSize: 1000,
  error: null,
  ...patch,
});

const pick = (size: number) => {
  const input = screen.getByLabelText(/Archivio/) as HTMLInputElement;
  const file = new File(["x"], "a.zip", { type: "application/zip" });
  Object.defineProperty(file, "size", { value: size });
  fireEvent.change(input, { target: { files: [file] } });
};

describe("OrganizationImportCard", () => {
  it("idle: spiega e accetta solo zip", () => {
    render(<OrganizationImportCard initialJob={null} maxBytes={1000} />);
    expect(screen.getByText(/Carica un archivio di Organizzaty creato con «Esporta i dati»/)).toBeTruthy();
    expect((screen.getByLabelText(/Archivio/) as HTMLInputElement).accept).toContain(".zip");
  });

  it("file troppo grande: rifiutato senza partire", () => {
    render(<OrganizationImportCard initialJob={null} maxBytes={1000} />);
    pick(5000);
    expect(screen.getByRole("alert").textContent).toMatch(/troppo grande/);
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("l'avanzamento sale e Annulla interrompe", async () => {
    let onProgress: (f: number) => void = () => {};
    let signal: AbortSignal | undefined;
    uploadMock.mockImplementation((_f: File, o: { onProgress: (f: number) => void; signal: AbortSignal }) => {
      onProgress = o.onProgress;
      signal = o.signal;
      return new Promise((_res, rej) => o.signal.addEventListener("abort", () => rej(new Error("x"))));
    });
    render(<OrganizationImportCard initialJob={null} maxBytes={1000} />);
    pick(500);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("0");
    act(() => onProgress(0.4));
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("40");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Annulla" }));
    });
    expect(signal?.aborted).toBe(true);
    expect(screen.getByRole("alert").textContent).toMatch(/annullato/);
  });

  it("durante il completamento Annulla sparisce", async () => {
    let onProgress: (f: number) => void = () => {};
    let onCompleting: () => void = () => {};
    uploadMock.mockImplementation((_f: File, o: { onProgress: (f: number) => void; onCompleting: () => void }) => {
      onProgress = o.onProgress;
      onCompleting = o.onCompleting;
      return new Promise(() => {});
    });
    render(<OrganizationImportCard initialJob={null} maxBytes={1000} />);
    pick(500);
    act(() => onProgress(1));
    expect(screen.getByRole("button", { name: "Annulla" })).toBeTruthy();
    act(() => onCompleting());
    expect(screen.queryByRole("button", { name: "Annulla" })).toBeNull();
  });

  it("errore dopo l'invio del completamento: rilegge lo stato, niente abort", async () => {
    uploadMock.mockRejectedValue(new ImportCompleteError("Non ho avuto conferma"));
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: { job: job({ status: "running" }) } }) });
    render(<OrganizationImportCard initialJob={null} maxBytes={1000} />);
    await act(async () => pick(500));
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/import", { cache: "no-store" });
    expect(fetchMock.mock.calls.some((c) => String(c[0]).endsWith("/abort"))).toBe(false);
  });

  it("l'avviso a voce avanza a scatti del 10%", () => {
    let onProgress: (f: number) => void = () => {};
    uploadMock.mockImplementation((_f: File, o: { onProgress: (f: number) => void }) => {
      onProgress = o.onProgress;
      return new Promise(() => {});
    });
    render(<OrganizationImportCard initialJob={null} maxBytes={1000} />);
    pick(500);
    act(() => onProgress(0.47));
    expect(screen.getByText("Caricamento al 40%")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByTestId("import-progress"));
  });

  it("errore del server nel caricamento: testo del codice", async () => {
    uploadMock.mockRejectedValue(new ImportUploadError("raw", "organization-not-empty"));
    render(<OrganizationImportCard initialJob={null} maxBytes={1000} />);
    await act(async () => pick(500));
    expect(screen.getByRole("alert").textContent).toMatch(/richiede un'azienda vuota/);
  });

  it("job fallito: mostra il testo del codice", () => {
    render(<OrganizationImportCard initialJob={job({ error: "corrupt" })} maxBytes={1000} />);
    expect(screen.getByTestId("import-status").textContent).toMatch(/danneggiato/);
  });

  it("caricamento interrotto: bottone che chiama abort", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
    render(<OrganizationImportCard initialJob={job({ status: "uploading" })} maxBytes={1000} />);
    expect(screen.getByText("Caricamento interrotto.")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Annulla e riprova/ }));
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/import/j1/abort", { method: "POST" });
  });

  it("annulla con 409: rilegge il job invece di mostrare un errore", async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { job: job({ status: "queued" }) } }) });
    render(<OrganizationImportCard initialJob={job({ status: "uploading" })} maxBytes={1000} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Annulla e riprova/ }));
    });
    expect(fetchMock).toHaveBeenLastCalledWith("/api/v1/import", { cache: "no-store" });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("In attesa di partire.")).toBeTruthy();
  });

  it("job fallito: il testo non ripete \"Puoi riprovare\"", () => {
    render(<OrganizationImportCard initialJob={job({ error: null })} maxBytes={1000} />);
    const text = screen.getByTestId("import-status").textContent ?? "";
    expect(text.match(/Puoi riprovare/g)?.length).toBe(1);
  });

  it("in corso: mostra la fase in italiano", () => {
    render(<OrganizationImportCard initialJob={job({ status: "running", phase: "copia" })} maxBytes={1000} />);
    expect(screen.getByTestId("import-status").textContent).toMatch(/Copia dei dati/);
  });

  it("completata: link al cruscotto e refresh al passaggio a done", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: { job: job({ status: "done" }) } }) });
    render(<OrganizationImportCard initialJob={job({ status: "running", phase: "chiusura" })} maxBytes={1000} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3100);
    });
    expect(screen.getByText("Importazione completata.")).toBeTruthy();
    expect(screen.getByRole("link", { name: /cruscotto/ }).getAttribute("href")).toBe("/dashboard");
    expect(refreshMock).toHaveBeenCalled();
  });
});
