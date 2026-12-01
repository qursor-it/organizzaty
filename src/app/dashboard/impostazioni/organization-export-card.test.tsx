// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { EXPORT_POLL_MS, OrganizationExportCard, type ExportJobState } from "./organization-export-card";

const fetchMock = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const job = (patch: Partial<ExportJobState> = {}): ExportJobState => ({
  id: "job1",
  status: "ready",
  phase: null,
  archiveSize: 5 * 1024 ** 2,
  fileCount: 3,
  warnings: [],
  expiresAt: "2026-10-12T10:00:00.000Z",
  error: null,
  exclusions: null,
  ...patch,
});

const reply = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => (status < 400 ? { data } : data) });

describe("OrganizationExportCard", () => {
  it("senza archivi: invita a prepararlo e spiega cosa non e' incluso", () => {
    render(<OrganizationExportCard initialJob={null} />);

    expect(screen.getByRole("button", { name: /Prepara l'archivio/ })).toBeTruthy();
    expect(screen.getByText(/Non hai ancora preparato nessun archivio/)).toBeTruthy();
    expect(screen.getByText(/contenuti privati degli altri membri/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Scarica/ })).toBeNull();
  });

  it("pronto: scadenza, link Scarica verso la rotta e avvisi sui file mancanti", () => {
    render(
      <OrganizationExportCard
        initialJob={job({ warnings: [{ kind: "missing_file", message: "Il file «contratto.pdf» non c'era più." }] })}
      />,
    );

    expect(screen.getByTestId("export-status").textContent).toMatch(/valido fino al 12\/10\/2026/);
    expect(screen.getByTestId("export-warnings").textContent).toContain("contratto.pdf");
    expect(screen.getByRole("link", { name: /Scarica/ }).getAttribute("href")).toBe("/api/v1/export/job1/download");
  });

  it("mostra quanti elementi privati sono esclusi, e niente riga se sono zero", () => {
    const { unmount } = render(
      <OrganizationExportCard initialJob={job({ exclusions: { total: 7, byClass: { A: 4, B: 3 } } })} />,
    );
    expect(screen.getByTestId("export-exclusions").textContent).toBe(
      "Non sono inclusi 7 elementi privati di altri membri (note, task, finanza personale).",
    );
    unmount();
    render(<OrganizationExportCard initialJob={job({ exclusions: { total: 0, byClass: { A: 0, B: 0 } } })} />);
    expect(screen.queryByTestId("export-exclusions")).toBeNull();
  });

  it("in lavorazione: dice la fase, blocca il bottone e rilegge lo stato ogni 3 secondi fino alla fine", async () => {
    fetchMock
      .mockResolvedValueOnce(reply({ job: job({ status: "running", phase: "files" }) }))
      .mockResolvedValueOnce(reply({ job: job() }));
    render(<OrganizationExportCard initialJob={job({ status: "running", phase: "dump" })} />);

    expect(screen.getByText("Sto lavorando: creazione del database.")).toBeTruthy();
    expect((screen.getByRole("button", { name: /Prepara l'archivio/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(EXPORT_POLL_MS);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Sto lavorando: raccolta dei file.")).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(EXPORT_POLL_MS);
    });
    expect(screen.getByRole("link", { name: /Scarica/ })).toBeTruthy();

    // Finito: il sondaggio si ferma.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(EXPORT_POLL_MS * 3);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("pronto o fallito: nessun sondaggio", async () => {
    render(<OrganizationExportCard initialJob={job()} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(EXPORT_POLL_MS * 3);
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("Prepara l'archivio: POST, poi rilegge lo stato", async () => {
    fetchMock
      .mockResolvedValueOnce(reply({ id: "job2", status: "queued" }, 202))
      .mockResolvedValueOnce(reply({ job: job({ id: "job2", status: "queued" }) }));
    render(<OrganizationExportCard initialJob={null} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Prepara l'archivio/ }));
    });

    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/export");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "POST" });
    expect(screen.getByText("In attesa di partire.")).toBeTruthy();
  });

  it("rifiuto dell'API: mostra il messaggio e non cambia lo stato", async () => {
    fetchMock.mockResolvedValueOnce(reply({ error: { message: "Esportazione non configurata." } }, 400));
    render(<OrganizationExportCard initialJob={null} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Prepara l'archivio/ }));
    });

    expect(screen.getByRole("alert").textContent).toContain("Esportazione non configurata.");
  });

  it("fallito: dice perche' e permette di riprovare", () => {
    render(<OrganizationExportCard initialJob={job({ status: "failed", error: "Spazio esaurito." })} />);

    expect(screen.getByTestId("export-status").textContent).toContain("Spazio esaurito.");
    expect((screen.getByRole("button", { name: /Prepara l'archivio/ }) as HTMLButtonElement).disabled).toBe(false);
  });
});
