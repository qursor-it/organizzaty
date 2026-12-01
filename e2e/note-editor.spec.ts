import { expect, test, type Page } from "@playwright/test";

/**
 * Editor delle note in stile Notion, sull'editor collaborativo vero (serve il
 * sidecar Yjs: senza, la pagina ripiega sull'editor offline e questi test non
 * proverebbero la collaborazione).
 *
 * Un solo percorso in sequenza sulla stessa nota. Dove conta, la verifica
 * passa dal database (API delle note): è il write-back del sidecar a provare
 * che il blocco sopravvive al salvataggio, non lo stato del browser.
 */

test.describe.configure({ mode: "serial" });

let noteId = "";
let targetId = "";
const TARGET_TITLE = `Guida E2E ${Date.now().toString(36)}`;

const editor = (page: Page) => page.locator(".ProseMirror").first();
const taskItems = (page: Page) => editor(page).locator('ul[data-type="taskList"] > li');

async function savedContent(page: Page): Promise<string> {
  const res = await page.request.get(`/api/v1/notes/${noteId}`);
  return ((await res.json()) as { data: { content: string } }).data.content;
}

async function openNote(page: Page) {
  await page.goto(`/dashboard/note/${noteId}`);
  await expect(page.getByText("Collaborazione attiva")).toBeVisible();
  await expect(editor(page)).toBeVisible();
}

/** Cursore in fondo al primo paragrafo, poi una riga nuova. */
async function newLineAfterIntro(page: Page) {
  await editor(page).getByText("Introduzione").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
}

test.beforeAll(async ({ request }) => {
  const create = async (data: Record<string, unknown>) =>
    ((await (await request.post("/api/v1/notes", { data })).json()) as { data: { id: string } }).data.id;
  noteId = await create({ title: "Note E2E", content: "<p>Introduzione</p><p>Blocco A</p><p>Blocco B</p>" });
  targetId = await create({ title: TARGET_TITLE, content: "<p>Passi</p>", kind: "KNOWLEDGE" });
});

test("/ → Checklist: la spunta si salva e la vede anche un secondo collaboratore", async ({ page, context }) => {
  await openNote(page);
  await newLineAfterIntro(page);
  await page.keyboard.type("/check");
  await expect(page.getByRole("listbox", { name: "Comandi" }).getByRole("option").first()).toContainText("Checklist");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Primo passo");

  const other = await context.newPage();
  await openNote(other);
  await expect(taskItems(other)).toHaveCount(1);

  await taskItems(page).first().locator('input[type="checkbox"]').click();
  await expect(taskItems(other).first()).toHaveAttribute("data-checked", "true");

  await expect.poll(() => savedContent(page)).toMatch(/data-checked="true"[^>]*>[\s\S]*Primo passo/);
  await other.close();

  await page.reload();
  await expect(taskItems(page).first()).toHaveAttribute("data-checked", "true");
});

test("menu sulla selezione: grassetto", async ({ page }) => {
  await openNote(page);
  await editor(page).getByText("Blocco A").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Home");

  const bubble = page.getByRole("toolbar", { name: "Formattazione selezione" });
  await expect(bubble).toBeVisible();
  await bubble.getByRole("button", { name: "Grassetto (Ctrl+B)" }).click();

  await expect(editor(page).locator("strong")).toHaveText("Blocco A");
  await expect.poll(() => savedContent(page)).toContain("<strong>Blocco A</strong>");
});

test("maniglia: trascinare un blocco lo sposta", async ({ page }) => {
  await openNote(page);
  const blockB = editor(page).getByText("Blocco B", { exact: true });
  await blockB.hover();
  const grip = page.getByRole("button", { name: "Menu del blocco" });
  await expect(grip).toBeVisible();

  const from = (await grip.boundingBox())!;
  const to = (await editor(page).getByText("Introduzione").boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 20, to.y + 2, { steps: 12 });
  await page.mouse.up();

  // "Blocco B" ora sta prima di "Blocco A".
  await expect
    .poll(async () => {
      const html = await savedContent(page);
      return html.indexOf("Blocco B") < html.indexOf("Blocco A");
    })
    .toBe(true);
});

test("[[ inserisce un link a un'altra nota, anche della Knowledge Base", async ({ page }) => {
  await openNote(page);
  await newLineAfterIntro(page);
  await page.keyboard.type(`Vedi [[${TARGET_TITLE.slice(0, 12)}`);

  const picker = page.getByRole("listbox", { name: "Collega una nota" });
  await expect(picker.getByRole("option", { name: new RegExp(TARGET_TITLE) })).toBeVisible();
  await page.keyboard.press("Enter");

  await expect(editor(page).getByRole("link", { name: TARGET_TITLE })).toHaveAttribute(
    "href",
    `/dashboard/note/${targetId}`,
  );
  await expect.poll(() => savedContent(page)).toContain(`<a href="/dashboard/note/${targetId}">${TARGET_TITLE}</a>`);
});
