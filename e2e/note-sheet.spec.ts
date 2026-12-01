import { expect, test, type Page } from "@playwright/test";

/**
 * Note di tipo foglio (BOARD-46) sul sidecar collaborativo vero: senza, la
 * pagina resta in sola lettura e questi test non proverebbero né la modifica
 * né il tempo reale.
 *
 * Un solo percorso in sequenza sullo stesso foglio. La persistenza si verifica
 * dal database (API delle note): è il write-back del sidecar a provare che il
 * foglio sopravvive, non lo stato del browser.
 */

test.describe.configure({ mode: "serial" });

let noteId = "";

const grid = (page: Page) => page.getByRole("grid", { name: "Foglio" });

/** Cella in notazione A1 (colonne A–Z). */
function cell(page: Page, ref: string) {
  const col = ref.charCodeAt(0) - 65;
  const row = ref.slice(1);
  return grid(page)
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: row, exact: true }) })
    .getByRole("gridcell")
    .nth(col);
}

async function typeAt(page: Page, ref: string, text: string) {
  await cell(page, ref).click();
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}

async function openSheet(page: Page) {
  await page.goto(`/dashboard/note/${noteId}`);
  await expect(page.getByText("· salvato")).toBeVisible();
  await expect(grid(page)).toBeVisible();
}

async function paste(page: Page, text: string) {
  await grid(page).evaluate((el, value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

async function savedSheet(page: Page): Promise<{ rows: string[]; cells: Record<string, { input?: string }> }> {
  const res = await page.request.get(`/api/v1/notes/${noteId}`);
  return JSON.parse(((await res.json()) as { data: { content: string } }).data.content);
}

test.beforeAll(async ({ request }) => {
  const res = await request.post("/api/v1/notes", {
    data: { title: `Foglio E2E ${Date.now().toString(36)}`, type: "SHEET", content: "{}" },
  });
  noteId = ((await res.json()) as { data: { id: string } }).data.id;
});

test("il dialog Nuova nota crea il foglio e lo apre nell'editor", async ({ page }) => {
  const title = `Foglio dal dialog ${Date.now().toString(36)}`;
  await page.goto("/dashboard/note");
  await page.getByRole("button", { name: "Nuova nota" }).first().click();
  await page.getByRole("tab", { name: "Foglio" }).click();
  await page.getByPlaceholder("Aggiungi titolo…").fill(title);
  await page.getByRole("button", { name: "Crea nota" }).click();

  await expect(page).toHaveURL(/\/dashboard\/note\/[a-z0-9]+$/);
  await expect(page.getByRole("button", { name: title })).toBeVisible();
  await expect(grid(page)).toBeVisible();
});

test("formule all'italiana, in tempo reale per un secondo collaboratore", async ({ page, context }) => {
  await openSheet(page);
  await typeAt(page, "A1", "Affitto");
  await typeAt(page, "A2", "Luce");
  await typeAt(page, "B1", "1.200");
  await typeAt(page, "B2", "80,5");
  await typeAt(page, "B3", "=SOMMA(B1:B2)");
  await expect(cell(page, "B3")).toHaveText("1280,5");

  const other = await context.newPage();
  await openSheet(other);
  await expect(cell(other, "B3")).toHaveText("1280,5");
  await typeAt(other, "B1", "1500");
  await expect(cell(page, "B3")).toHaveText("1580,5");
});

test("scrivendo una formula, le celle selezionate col mouse si vedono colorate", async ({ page }) => {
  await openSheet(page);
  await cell(page, "F6").click();
  await page.keyboard.type("=SOMMA(");
  const from = (await cell(page, "B1").boundingBox())!;
  const to = (await cell(page, "B2").boundingBox())!;
  await page.mouse.move(from.x + 10, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(to.x + 10, to.y + 10, { steps: 5 });
  await page.mouse.up();

  await expect(page.getByLabel("Modifica F6")).toHaveValue("=SOMMA(B1:B2");
  await expect(cell(page, "B1").locator("[data-reference-color]")).toHaveCount(1);
  await expect(cell(page, "B2").locator("[data-reference-color]")).toHaveCount(1);
  await expect(cell(page, "B3").locator("[data-reference-color]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(grid(page).locator("[data-reference-color]")).toHaveCount(0);
  // Esc annulla: la formula a metà non viene scritta.
  await expect(cell(page, "F6")).toHaveText("");
});

test("una riga inserita sopra non rompe la formula", async ({ page }) => {
  await openSheet(page);
  await page.getByRole("rowheader", { name: "1", exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Inserisci riga sopra" }).click();

  await expect(cell(page, "B4")).toHaveText("1580,5");
  await cell(page, "B4").click();
  await expect(page.getByLabel("Contenuto della cella")).toHaveValue("=SOMMA(B2:B3)");
});

test("incolla da Excel, formula sui dati incollati e annulla di un passo solo", async ({ page }) => {
  await openSheet(page);
  await cell(page, "D1").click();
  await paste(page, "Q\tPrezzo\n2\t10,5\n3\t4");
  await expect(cell(page, "E3")).toHaveText("4");

  await typeAt(page, "F2", "=D2*E2");
  await expect(cell(page, "F2")).toHaveText("21");

  await cell(page, "D4").click();
  await paste(page, "99");
  await expect(cell(page, "D4")).toHaveText("99");
  await page.keyboard.press("Control+z");
  await expect(cell(page, "D4")).toHaveText("");
  await expect(cell(page, "F2")).toHaveText("21");
});

test("il foglio arriva nel database (write-back del sidecar)", async ({ page }) => {
  await openSheet(page);
  await expect
    .poll(async () => {
      const sheet = await savedSheet(page);
      return Object.values(sheet.cells).map((c) => c.input);
    }, { timeout: 20_000 })
    .toEqual(expect.arrayContaining(["Affitto", "1500", "Q", "10,5"]));
});
