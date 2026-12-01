import { afterEach, describe, expect, it, vi } from "vitest";
import { quoteDocFontSources } from "@/lib/quote-doc/fonts";
import {
  extensionForMimeType,
  readPublicAsset,
  toDataUri,
} from "./quote-version.assets";

/**
 * Asset della stampa: lettura da `public/` e trasformazione in data-URI.
 *
 * Qui il file vero sul disco è il punto: `readPublicAsset` esiste per decidere
 * cosa si può leggere e cosa no, e un mock di `fs` proverebbe solo il mock. Si
 * usa `logo-icon.svg`, che è nel repository.
 */

afterEach(() => {
  vi.doUnmock("node:fs/promises");
  vi.resetModules();
});

describe("extensionForMimeType", () => {
  it.each([
    ["image/png", ".png"],
    ["image/svg+xml", ".svg"],
    ["IMAGE/JPEG", ".jpg"],
    ["application/zip", ".bin"],
  ])("%s → %s", (mimeType, atteso) => {
    expect(extensionForMimeType(mimeType)).toBe(atteso);
  });
});

describe("readPublicAsset", () => {
  it("restituisce byte e MIME di un file servito da public/", async () => {
    const file = await readPublicAsset("/logo-icon.svg");
    expect(file?.mimeType).toBe("image/svg+xml");
    expect(file?.data.length).toBeGreaterThan(0);
  });

  it.each([
    ["risalita di percorso", "/../.env"],
    ["percorso relativo", "immagini/logo.png"],
    ["estensione fuori allowlist", "/archivio.zip"],
    ["indirizzo esterno", "https://cdn.example.com/logo.png"],
    ["file inesistente", "/logo-che-non-esiste.svg"],
  ])("%s: niente logo, nessun errore", async (_caso, percorso) => {
    expect(await readPublicAsset(percorso)).toBeNull();
  });
});

describe("toDataUri", () => {
  it("incorpora i byte in base64 col MIME dichiarato", () => {
    expect(toDataUri(Buffer.from("ciao"), "image/png")).toBe(
      "data:image/png;base64,Y2lhbw==",
    );
  });
});

describe("pdfFontSources", () => {
  it("font leggibili: incorporati nel CSS come data-URI", async () => {
    vi.resetModules();
    vi.doMock("node:fs/promises", () => ({
      readFile: () => Promise.resolve(Buffer.from("woff2")),
    }));
    const { pdfFontSources } = await import("./quote-version.assets");

    const fonts = await pdfFontSources("inter");
    expect(fonts).toHaveLength(quoteDocFontSources("inter").length);
    for (const font of fonts) {
      expect(font.src).toBe("data:font/woff2;base64,d29mZjI=");
    }
  });

  it("font mancanti: resta la sorgente dell'anteprima e la stampa prosegue", async () => {
    vi.resetModules();
    vi.doMock("node:fs/promises", () => ({
      readFile: () => Promise.reject(new Error("ENOENT")),
    }));
    const { pdfFontSources } = await import("./quote-version.assets");

    const fonts = await pdfFontSources("inter");
    expect(fonts.map((font) => font.src)).toEqual(
      quoteDocFontSources("inter").map((font) => font.src),
    );
  });
});
