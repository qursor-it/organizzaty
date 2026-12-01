import { expect, test, type APIRequestContext } from "@playwright/test";

/**
 * Immagine nel canvas collaborativo: trascinata sul canvas, il binario va
 * nello storage allegati (lo stub S3 dei webServer) e nel doc Yjs solo il
 * riferimento, che il write-back del sidecar porta in Note.content.
 *
 * Il dataURL che Excalidraw dà dell'immagine si converte senza `fetch`: la
 * CSP (`connect-src 'self'`) non ammette gli URL data:, e con `fetch` il
 * caricamento falliva sempre.
 */

/** PNG 1×1 valido: l'upload controlla i magic bytes, non solo il MIME. */
const PNG_1PX =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function sceneFiles(request: APIRequestContext, id: string): Promise<Record<string, unknown>> {
  const res = await request.get(`/api/v1/notes/${id}`);
  const parsed: unknown = JSON.parse(((await res.json()) as { data: { content: string } }).data.content);
  return Array.isArray(parsed) ? {} : ((parsed as { files?: Record<string, unknown> }).files ?? {});
}

test("un'immagine trascinata sul canvas finisce tra gli allegati della nota", async ({ page, request }) => {
  const created = await request.post("/api/v1/notes", {
    data: { title: `Canvas ${Date.now().toString(36)}`, type: "CANVAS", content: "[]" },
  });
  expect(created.status()).toBe(201);
  const id = ((await created.json()) as { data: { id: string } }).data.id;
  const canvasErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && msg.text().includes("[canvas]")) canvasErrors.push(msg.text());
  });

  await page.goto(`/dashboard/note/${id}`);
  const board = page.locator("canvas.excalidraw__canvas.interactive");
  await expect(board).toBeVisible();
  // Lo strumento immagine c'è solo col canvas collaborativo e lo storage pronto:
  // senza, Excalidraw ignora anche il trascinamento.
  await expect(page.getByTestId("toolbar-image")).toBeAttached();

  const box = (await board.boundingBox())!;
  const dataTransfer = await page.evaluateHandle((base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], "pixel.png", { type: "image/png" }));
    return transfer;
  }, PNG_1PX);
  const uploaded = page.waitForResponse(
    (res) => res.request().method() === "POST" && new URL(res.url()).pathname === "/api/v1/attachments",
    { timeout: 15_000 },
  );
  await board.dispatchEvent("drop", { dataTransfer, clientX: box.x + 650, clientY: box.y + 400 });

  expect((await uploaded).status()).toBe(201);
  await expect.poll(async () => Object.keys(await sceneFiles(request, id)), { timeout: 30_000 }).toHaveLength(1);
  expect(canvasErrors).toEqual([]);
});
