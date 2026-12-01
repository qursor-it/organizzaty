import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHtmlToPdf } from "./html-to-pdf";

/**
 * Il rendering vero vive nel sidecar Chromium (services/pdf): qui si verifica
 * solo il contratto del client HTTP — byte restituiti in caso di successo,
 * errore lanciato (mai silenziato) se il sidecar risponde male.
 */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function stubFetch(response: Partial<Response>): ReturnType<typeof vi.fn> {
  const mock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch", mock);
  return mock;
}

describe("renderHtmlToPdf", () => {
  it("restituisce i byte del PDF e autentica la chiamata al sidecar", async () => {
    vi.stubEnv("PDF_INTERNAL_SECRET", "secret-di-test");
    vi.stubEnv("PDF_INTERNAL_URL", "http://pdf:4367");
    const bytes = Uint8Array.from([0x25, 0x50, 0x44, 0x46]); // "%PDF"
    const fetchMock = stubFetch({
      ok: true,
      arrayBuffer: async () => bytes.buffer as ArrayBuffer,
    });

    const result = await renderHtmlToPdf("<html><body>ciao</body></html>");

    expect(result).toEqual(bytes);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://pdf:4367/render");
    expect((init.headers as Record<string, string>)["x-pdf-secret"]).toBe("secret-di-test");
  });

  it("lancia se il sidecar risponde con un errore", async () => {
    vi.stubEnv("PDF_INTERNAL_SECRET", "secret-di-test");
    stubFetch({ ok: false, status: 504 });

    await expect(renderHtmlToPdf("<html></html>")).rejects.toThrow("504");
  });

  it("senza il segreto dedicato non chiama il sidecar, nemmeno con AUTH_SECRET a disposizione", async () => {
    // Il canale app → sidecar ha un segreto suo: se manca la generazione
    // fallisce, non ripiega sulla chiave di firma delle sessioni.
    vi.stubEnv("PDF_INTERNAL_SECRET", "");
    vi.stubEnv("AUTH_SECRET", "secret-di-sessione");
    const fetchMock = stubFetch({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) });

    await expect(renderHtmlToPdf("<html></html>")).rejects.toThrow(
      "PDF_INTERNAL_SECRET",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
