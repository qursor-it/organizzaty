import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/**
 * Duplicazione di una nota con un'immagine: la copia si apre dalla pagina
 * della nota, ha un allegato SUO (file copiato nello storage, id nuovo nel
 * contenuto) e si modifica senza toccare l'originale.
 *
 * Serve lo storage (lo stub S3 dei webServer) e il sidecar collaborativo: la
 * modifica della copia arriva al database dal write-back del sidecar.
 */

/** PNG 1×1 valido: l'upload controlla i magic bytes, non solo il MIME. */
const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const editor = (page: Page) => page.locator(".ProseMirror").first();

async function noteContent(request: APIRequestContext, id: string): Promise<string> {
  const res = await request.get(`/api/v1/notes/${id}`);
  return ((await res.json()) as { data: { content: string } }).data.content;
}

function attachmentIdIn(content: string): string | undefined {
  return /\/api\/v1\/attachments\/([^/"]+)\/preview/.exec(content)?.[1];
}

test("Duplica dalla pagina della nota: copia indipendente, con la sua immagine", async ({ page, request }) => {
  const title = `Da duplicare ${Date.now().toString(36)}`;
  const created = await request.post("/api/v1/notes", {
    data: { title, content: "<p>Originale</p>" },
  });
  const sourceId = ((await created.json()) as { data: { id: string } }).data.id;

  const upload = await request.post("/api/v1/attachments", {
    multipart: {
      entityType: "note",
      entityId: sourceId,
      file: { name: "pixel.png", mimeType: "image/png", buffer: PNG_1PX },
    },
  });
  expect(upload.status()).toBe(201);
  const sourceAttachmentId = ((await upload.json()) as { data: { id: string } }).data.id;
  const sourceContent = `<p>Originale</p><img src="/api/v1/attachments/${sourceAttachmentId}/preview">`;
  await request.patch(`/api/v1/notes/${sourceId}`, { data: { content: sourceContent } });

  await page.goto(`/dashboard/note/${sourceId}`);
  await expect(page.getByText("Collaborazione attiva")).toBeVisible();
  await page.getByRole("button", { name: "Azioni nota" }).click();
  await page.getByRole("menuitem", { name: "Duplica" }).click();

  await page.waitForURL((url) => /\/dashboard\/note\/[^/]+$/.test(url.pathname) && !url.pathname.endsWith(sourceId));
  const copyId = new URL(page.url()).pathname.split("/").pop()!;
  await expect(page.getByText("Collaborazione attiva")).toBeVisible();

  // La copia punta a un allegato nuovo, e il file si legge davvero.
  const copyAttachmentId = attachmentIdIn(await noteContent(request, copyId));
  expect(copyAttachmentId).toBeTruthy();
  expect(copyAttachmentId).not.toBe(sourceAttachmentId);
  expect((await request.get(`/api/v1/attachments/${copyAttachmentId}/preview`)).status()).toBe(200);

  // Modificare la copia non tocca l'originale.
  await editor(page).getByText("Originale").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" — solo nella copia");
  await expect.poll(() => noteContent(request, copyId)).toContain("solo nella copia");
  // Il confronto non è sull'HTML esatto: aprendo la nota il sidecar può
  // riscriverne la proiezione normalizzata.
  const original = await noteContent(request, sourceId);
  expect(original).not.toContain("solo nella copia");
  expect(attachmentIdIn(original)).toBe(sourceAttachmentId);
});
