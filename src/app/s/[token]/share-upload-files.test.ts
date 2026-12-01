import { describe, expect, it } from "vitest";
import {
  selectUploadFiles,
  UPLOAD_ACCEPT,
  type PickedFile,
} from "./share-upload-files";

const MB = 1024 * 1024;
const LIMITI = { maxFiles: 3, maxBytes: 50 * MB };

function file(over: Partial<PickedFile> = {}): PickedFile {
  return {
    name: "contratto.pdf",
    size: 120 * 1024,
    type: "application/pdf",
    ...over,
  };
}

describe("selezione dei file da inviare", () => {
  it("accetta i file validi mantenendo l'ordine e non tocca gli scarti", () => {
    const uno = file({ name: "a.pdf" });
    const due = file({ name: "b.png", type: "image/png" });

    const esito = selectUploadFiles([], [uno, due], LIMITI);

    expect(esito.accepted).toEqual([uno, due]);
    expect(esito.rejected).toEqual([]);
  });

  it("scarta un file già selezionato (stesso nome e stessa dimensione)", () => {
    const gia = file({ name: "a.pdf", size: 1000 });

    const esito = selectUploadFiles([gia], [file({ name: "a.pdf", size: 1000 })], LIMITI);

    expect(esito.accepted).toEqual([]);
    expect(esito.rejected).toEqual([{ name: "a.pdf", reason: "Già selezionato" }]);
  });

  it("scarta anche i duplicati dentro la stessa scelta", () => {
    const uno = file({ name: "a.pdf", size: 1000 });
    const copia = file({ name: "a.pdf", size: 1000 });

    const esito = selectUploadFiles([], [uno, copia], LIMITI);

    expect(esito.accepted).toEqual([uno]);
    expect(esito.rejected).toHaveLength(1);
  });

  it("uno stesso nome con dimensione diversa è un altro file", () => {
    const esito = selectUploadFiles(
      [file({ name: "a.pdf", size: 1000 })],
      [file({ name: "a.pdf", size: 2000 })],
      LIMITI,
    );

    expect(esito.accepted).toHaveLength(1);
    expect(esito.rejected).toEqual([]);
  });

  it("scarta il file vuoto e quello oltre il limite, dicendo il limite", () => {
    const esito = selectUploadFiles(
      [],
      [file({ name: "vuoto.pdf", size: 0 }), file({ name: "enorme.pdf", size: 51 * MB })],
      LIMITI,
    );

    expect(esito.accepted).toEqual([]);
    expect(esito.rejected).toEqual([
      { name: "vuoto.pdf", reason: "File vuoto" },
      { name: "enorme.pdf", reason: "Troppo grande (massimo 50.0 MB)" },
    ]);
  });

  it("scarta i tipi fuori whitelist, compreso il file senza tipo", () => {
    const esito = selectUploadFiles(
      [],
      [
        file({ name: "virus.exe", type: "application/x-msdownload" }),
        file({ name: "ignoto.bin", type: "" }),
      ],
      LIMITI,
    );

    expect(esito.accepted).toEqual([]);
    expect(esito.rejected.map((r) => r.reason)).toEqual([
      "Tipo di file non consentito",
      "Tipo di file non consentito",
    ]);
  });

  it("accetta lo zip come lo dichiara Windows (alias normalizzato)", () => {
    const esito = selectUploadFiles(
      [],
      [file({ name: "foto.zip", type: "application/x-zip-compressed" })],
      LIMITI,
    );

    expect(esito.accepted).toHaveLength(1);
    expect(esito.rejected).toEqual([]);
  });

  it("si ferma al tetto di file per invio, contando quelli già scelti", () => {
    const esito = selectUploadFiles(
      [file({ name: "a.pdf" }), file({ name: "b.pdf" })],
      [file({ name: "c.pdf" }), file({ name: "d.pdf" })],
      LIMITI,
    );

    expect(esito.accepted.map((f) => f.name)).toEqual(["c.pdf"]);
    expect(esito.rejected).toEqual([
      { name: "d.pdf", reason: "Massimo 3 file per invio" },
    ]);
  });

  it("un file invalido non consuma un posto: il valido dopo di lui entra", () => {
    const esito = selectUploadFiles(
      [file({ name: "a.pdf" }), file({ name: "b.pdf" })],
      [file({ name: "enorme.pdf", size: 99 * MB }), file({ name: "c.pdf" })],
      LIMITI,
    );

    expect(esito.accepted.map((f) => f.name)).toEqual(["c.pdf"]);
    expect(esito.rejected.map((r) => r.name)).toEqual(["enorme.pdf"]);
  });

  it("non modifica gli array ricevuti", () => {
    const current = [file({ name: "a.pdf" })];
    const incoming = [file({ name: "b.pdf" })];

    selectUploadFiles(current, incoming, LIMITI);

    expect(current).toHaveLength(1);
    expect(incoming).toHaveLength(1);
  });
});

describe("attributo accept del file picker", () => {
  it("elenca sia i MIME della whitelist sia le estensioni corrispondenti", () => {
    const voci = UPLOAD_ACCEPT.split(",");

    expect(voci).toContain("application/pdf");
    expect(voci).toContain("application/zip");
    expect(voci).toContain(".zip");
    expect(voci).toContain(".xlsx");
    // Nessun tipo eseguibile: l'accept non promette ciò che il server rifiuta.
    expect(UPLOAD_ACCEPT).not.toContain(".exe");
  });
});
