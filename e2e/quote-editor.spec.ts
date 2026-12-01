import { createHash } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { E2E_CLAUSE_TEMPLATE, E2E_CLIENT, leggiSnapshotVersioni } from "./seed";

/**
 * Flusso di accettazione dell'editor documento: dal preventivo appena creato
 * alla seconda versione immutabile con il suo PDF.
 *
 * È un solo percorso spezzato in test in sequenza (`mode: "serial"`), non sette
 * percorsi indipendenti: rifare ogni volta preventivo, fasi e clausole
 * costerebbe minuti e proverebbe sempre la stessa cosa. Ogni test riapre
 * l'editor da zero, quindi verifica anche che il passo precedente sia davvero
 * finito sul database e non solo nello stato del browser.
 *
 * Il preventivo lo crea il test (numero dal contatore globale: esecuzioni
 * ripetute non collidono); cliente e clausola di libreria arrivano da
 * `auth.setup.ts`.
 */

test.describe.configure({ mode: "serial" });

const TITOLO_CREAZIONE = "Preventivo E2E";
const TITOLO_DOCUMENTO = "Portale clienti E2E";
const SOTTOTITOLO = "Proposta di sviluppo";
const OGGETTO = "Portale self-service per i clienti finali";

const FASE_KICKOFF = "Kickoff e raccolta requisiti";
const FASE_ANALISI = "Analisi e progettazione";
const FASE_SVILUPPO = "Sviluppo e rilascio";
const FASE_SVILUPPO_RIVISTA = "Sviluppo, rilascio e formazione";

/** 500 (creazione) + 2000 + 3500. */
const IMPONIBILE = "6.000,00";

const CLAUSOLA_RISCRITTA =
  "Acconto del 40% alla firma, saldo a 30 giorni dalla consegna.";

/** Preventivo creato dal primo test e usato da tutti i successivi. */
let quoteId = "";
/** Impronta del PDF della versione 1, per provarne l'immutabilità. */
let improntaPdfV1 = "";
/** Link di download della versione 1, letto dalla scheda versioni. */
let pdfV1Href = "";

const urlEditor = () => `/dashboard/preventivi/${quoteId}/editor`;
const urlDettaglio = () => `/dashboard/preventivi/${quoteId}`;

/** Le fasi del documento: le righe che portano i pulsanti di riordino. */
function fasi(page: Page): Locator {
  return page
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: /^Sposta fase \d+ su$/ }) });
}

/** Riga della scheda "Versioni del documento". */
function versione(page: Page, numero: number): Locator {
  return page
    .getByRole("listitem")
    .filter({ has: page.getByText(`v${numero}`, { exact: true }) });
}

async function apriEditor(page: Page): Promise<void> {
  await page.goto(urlEditor());
  // L'anteprima affiancata compare solo dopo l'effetto che misura la finestra
  // (`useSplitView`): finché non c'è, la pagina non è idratata e i click
  // cadrebbero nel vuoto — in sviluppo è una differenza di secondi.
  await expect(page.getByTestId("anteprima-documento")).toBeVisible();
  await expect(page.getByRole("button", { name: "Aggiungi fase" })).toBeVisible();
}

/** Aggiunge una fase vuota in coda e ne attende la card. */
async function aggiungiFase(page: Page): Promise<Locator> {
  const presenti = await fasi(page).count();
  await page.getByRole("button", { name: "Aggiungi fase" }).click();
  await expect(fasi(page)).toHaveCount(presenti + 1);
  return fasi(page).nth(presenti);
}

/** Margine oltre la pausa di digitazione dell'autosalvataggio (800ms). */
const QUIETE_MS = 1_500;

/**
 * Esegue le modifiche e aspetta che l'autosalvataggio le abbia portate sul
 * server — TUTTE, anche l'ultima.
 *
 * Non basta attendere una risposta: mentre si scrive parte un salvataggio ogni
 * pausa di digitazione, e fermarsi al primo lascerebbe fuori le battute
 * successive (la pagina si chiude a fine test e il salvataggio in attesa non
 * parte più). Si aspetta quindi che nessuna nuova richiesta sia partita per
 * più della pausa di digitazione, e che l'indicatore non dica più
 * "Salvataggio…" — a quel punto la risposta è arrivata.
 */
async function conSalvataggio(
  page: Page,
  modifiche: () => Promise<void>,
): Promise<void> {
  let salvataggi = 0;
  let ultimoAvvio = 0;
  const conta = (request: { method(): string; url(): string }) => {
    if (request.method() === "POST" && request.url().includes(urlEditor())) {
      salvataggi += 1;
      ultimoAvvio = Date.now();
    }
  };

  page.on("request", conta);
  try {
    await modifiche();
    await expect(() => {
      expect(salvataggi).toBeGreaterThan(0);
      expect(Date.now() - ultimoAvvio).toBeGreaterThan(QUIETE_MS);
    }).toPass({ timeout: 30_000, intervals: [200] });
  } finally {
    page.off("request", conta);
  }

  await expect(page.getByText("Salvataggio…")).toHaveCount(0);
}

/** Compila una card fase: titolo, giornate, importo e descrizione ricca. */
async function compilaFase(
  card: Locator,
  fase: { titolo: string; giornate: string; importo: string; descrizione: string },
): Promise<void> {
  await card.getByLabel("Titolo", { exact: true }).fill(fase.titolo);
  await card.getByLabel("Giornate stimate").fill(fase.giornate);
  await card.getByLabel(/^Importo/).fill(fase.importo);
  const descrizione = card.getByRole("textbox", {
    name: /^Descrizione della fase/,
  });
  await descrizione.click();
  await descrizione.pressSequentially(fase.descrizione);
}

test("crea un preventivo dal dialog e ne apre l'editor", async ({ page }) => {
  await page.goto("/dashboard/preventivi");

  const dialog = page.getByRole("dialog");
  // In sviluppo la pagina è interattiva solo a idratazione avvenuta: il primo
  // click può cadere nel vuoto, quindi si ripete finché il dialog non si apre.
  await expect(async () => {
    await page.getByRole("button", { name: "Nuovo preventivo" }).click();
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });

  await dialog.getByLabel("Cliente").click();
  await page.getByRole("option", { name: E2E_CLIENT.name }).click();
  await dialog.getByLabel("Titolo").fill(TITOLO_CREAZIONE);

  // `createQuoteSchema` pretende almeno una riga: diventa la prima fase del
  // documento. Gli stessi campi esistono due volte (tabella desktop e card
  // mobile), quindi si prende quello visibile.
  await dialog
    .getByLabel("Descrizione riga 1")
    .filter({ visible: true })
    .fill(FASE_KICKOFF);
  await dialog
    .getByLabel("Prezzo unitario riga 1")
    .filter({ visible: true })
    .fill("500");

  await page.getByRole("button", { name: "Crea preventivo" }).click();

  await page.waitForURL(/\/dashboard\/preventivi\/[^/]+$/);
  quoteId = page.url().split("/").pop() ?? "";
  expect(quoteId).not.toBe("");

  await page.getByRole("link", { name: "Apri editor" }).click();
  await page.waitForURL(/\/editor$/);
  await expect(page.getByRole("button", { name: "Aggiungi fase" })).toBeVisible();
});

test("compila i dati generali, con introduzione in grassetto", async ({ page }) => {
  await apriEditor(page);

  // Etichette come "Titolo" si ripetono su ogni fase: nella sezione "Generale"
  // i campi si prendono dall'id, che è anche ciò che lega <Label> e <Input>.
  await page.locator("#quote-title").fill(TITOLO_DOCUMENTO);
  await page.locator("#quote-subject").fill(OGGETTO);

  await page.locator("#quote-client").click();
  await page.getByRole("option", { name: E2E_CLIENT.name }).click();
  await expect(page.locator("#quote-client")).toContainText(E2E_CLIENT.name);

  const introduzione = page.getByRole("textbox", {
    name: "Introduzione del preventivo",
  });
  await conSalvataggio(page, async () => {
    await introduzione.click();
    await page.keyboard.type("Proposta di collaborazione per ");
    await page.keyboard.press("Control+b");
    await page.keyboard.type(E2E_CLIENT.name);
  });

  await expect(introduzione.locator("strong")).toHaveText(E2E_CLIENT.name);
});

test("aggiunge due fasi, le riordina e somma l'imponibile", async ({ page }) => {
  await apriEditor(page);
  await expect(fasi(page)).toHaveCount(1);

  await compilaFase(await aggiungiFase(page), {
    titolo: FASE_ANALISI,
    giornate: "5",
    importo: "2000",
    descrizione: "Interviste, flussi utente e architettura dell'applicazione.",
  });

  const sviluppo = await aggiungiFase(page);
  await conSalvataggio(page, () =>
    compilaFase(sviluppo, {
      titolo: FASE_SVILUPPO,
      giornate: "10",
      importo: "3500",
      descrizione: "Implementazione, test e messa in produzione.",
    }),
  );

  await expect(page.getByText(/giornate · Imponibile/)).toContainText(IMPONIBILE);

  // Riordino da tastiera: la terza fase sale in seconda posizione e il fuoco
  // resta sul pulsante appena premuto.
  await conSalvataggio(page, () =>
    fasi(page).nth(2).getByRole("button", { name: "Sposta fase 3 su" }).click(),
  );
  await expect(fasi(page).nth(1).getByLabel("Titolo", { exact: true })).toHaveValue(
    FASE_SVILUPPO,
  );
  await expect(
    fasi(page).nth(1).getByRole("button", { name: "Sposta fase 2 su" }),
  ).toBeFocused();
  await expect(fasi(page).nth(2).getByLabel("Titolo", { exact: true })).toHaveValue(
    FASE_ANALISI,
  );
});

test("aggiunge tempistiche, una sezione opzionale e una clausola di libreria", async ({
  page,
}) => {
  await apriEditor(page);

  await page.getByRole("button", { name: "Tempistiche" }).click();
  const tappe = page.getByLabel("Tappa", { exact: true });
  const periodi = page.getByLabel("Periodo", { exact: true });

  await page.getByRole("button", { name: "Aggiungi tappa" }).click();
  await expect(tappe).toHaveCount(1);
  await tappe.nth(0).fill("Avvio");
  await periodi.nth(0).fill("Settimana 1");

  await page.getByRole("button", { name: "Aggiungi tappa" }).click();
  await expect(tappe).toHaveCount(2);
  await tappe.nth(1).fill("Consegna");
  await conSalvataggio(page, () => periodi.nth(1).fill("Settimana 8"));

  await page.getByRole("button", { name: "Sezioni opzionali" }).click();
  await page.getByRole("switch", { name: "Includi la sezione Garanzia" }).click();
  const garanzia = page.getByRole("textbox", {
    name: "Contenuto della sezione Garanzia",
  });
  await conSalvataggio(page, async () => {
    await garanzia.click();
    await garanzia.pressSequentially(
      "Dodici mesi di garanzia sui difetti del software consegnato.",
    );
  });

  await page.getByRole("button", { name: "Clausole" }).click();
  await page.getByRole("button", { name: "Aggiungi clausola" }).click();
  await page.getByRole("option", { name: E2E_CLAUSE_TEMPLATE.title }).click();
  await expect(page.getByLabel("Titolo della clausola 1")).toHaveValue(
    E2E_CLAUSE_TEMPLATE.title,
  );

  // La clausola inserita è una COPIA: riscriverne il testo qui non tocca la
  // libreria.
  const testoClausola = page.getByRole("textbox", {
    name: "Testo della clausola 1",
  });
  await conSalvataggio(page, async () => {
    await testoClausola.click();
    await page.keyboard.press("Control+a");
    await testoClausola.pressSequentially(CLAUSOLA_RISCRITTA);
  });
  await expect(testoClausola).toContainText(CLAUSOLA_RISCRITTA);
});

test("salva e rispecchia il documento nell'anteprima", async ({ page }) => {
  await apriEditor(page);

  // L'indicatore conferma il salvataggio e torna a riposo da solo dopo pochi
  // secondi: si guarda subito dopo la modifica, non a fine test.
  await page.locator("#quote-subtitle").fill(SOTTOTITOLO);
  await expect(page.getByText("Salvato")).toBeVisible();

  // L'anteprima è `aria-hidden` (è l'immagine del risultato, non una seconda
  // copia navigabile): si verifica il contenuto del contenitore.
  const anteprima = page.getByTestId("anteprima-documento");
  await expect(anteprima).toContainText(TITOLO_DOCUMENTO);
  await expect(anteprima).toContainText(SOTTOTITOLO);
  await expect(anteprima).toContainText(FASE_SVILUPPO);
  await expect(anteprima).toContainText(FASE_ANALISI);
  await expect(anteprima).toContainText(E2E_CLAUSE_TEMPLATE.title);
  await expect(anteprima).toContainText(CLAUSOLA_RISCRITTA);
  await expect(anteprima).toContainText(E2E_CLIENT.name);
});

test("genera la versione 1 e ne scarica il PDF", async ({ page }) => {
  await apriEditor(page);

  await page.getByRole("button", { name: "Genera versione" }).click();
  await expect(page.getByText("Versione v1 creata")).toBeVisible({
    timeout: 90_000,
  });

  await page.goto(urlDettaglio());
  const riga = versione(page, 1);
  await expect(riga).toBeVisible();

  pdfV1Href = (await riga.getByRole("link", { name: "Scarica PDF" }).getAttribute("href")) ?? "";
  expect(pdfV1Href).not.toBe("");

  // `page.request` porta con sé i cookie di sessione: il download è protetto.
  const risposta = await page.request.get(pdfV1Href);
  expect(risposta.status()).toBe(200);
  const byte = await risposta.body();
  expect(byte.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  improntaPdfV1 = createHash("sha256").update(byte).digest("hex");
});

test("la versione 2 congela le modifiche e lascia intatta la 1", async ({
  page,
}) => {
  await apriEditor(page);

  await conSalvataggio(page, () =>
    fasi(page)
      .nth(1)
      .getByLabel("Titolo", { exact: true })
      .fill(FASE_SVILUPPO_RIVISTA),
  );

  await page.getByRole("button", { name: "Genera versione" }).click();
  await expect(page.getByText("Versione v2 creata")).toBeVisible({
    timeout: 90_000,
  });

  await page.goto(urlDettaglio());
  await expect(versione(page, 1)).toBeVisible();
  await expect(versione(page, 2)).toBeVisible();

  // Il PDF della versione 1 è ancora quello di prima, byte per byte.
  const rispostaV1 = await page.request.get(pdfV1Href);
  expect(rispostaV1.status()).toBe(200);
  expect(createHash("sha256").update(await rispostaV1.body()).digest("hex")).toBe(
    improntaPdfV1,
  );

  const hrefV2 = await versione(page, 2)
    .getByRole("link", { name: "Scarica PDF" })
    .getAttribute("href");
  const rispostaV2 = await page.request.get(hrefV2 ?? "");
  expect(rispostaV2.status()).toBe(200);
  const byteV2 = await rispostaV2.body();
  expect(byteV2.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  expect(createHash("sha256").update(byteV2).digest("hex")).not.toBe(improntaPdfV1);

  // Lo snapshot è la fonte di quei PDF: la 1 conserva il testo di prima, la 2
  // porta la modifica. Non c'è una porta HTTP che li restituisca, quindi si
  // leggono dal database.
  const snapshot = await leggiSnapshotVersioni(quoteId);
  expect(snapshot).toHaveLength(2);
  const titoli = (indice: number) =>
    snapshot[indice].lines.map((riga) => riga.title);
  expect(titoli(0)).toContain(FASE_SVILUPPO);
  expect(titoli(0)).not.toContain(FASE_SVILUPPO_RIVISTA);
  expect(titoli(1)).toContain(FASE_SVILUPPO_RIVISTA);
});
