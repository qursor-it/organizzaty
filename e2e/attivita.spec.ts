import { expect, test } from "@playwright/test";

/**
 * Sezione Attività: inserimento rapido collegato a un task, evento del
 * calendario mescolato nella vista Oggi, attività nel Calendario e
 * completamento. Task ed evento si preparano dalle API.
 */

/** Oggi (Europe/Rome) come "YYYY-MM-DD". */
function romeToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome" }).format(new Date());
}

test("attività con task collegato, evento del giorno, calendario e completamento", async ({ page, request }) => {
  const tag = Date.now().toString(36);

  const task = await request.post("/api/v1/tasks", { data: { title: `Task per attività ${tag}` } });
  expect(task.ok()).toBeTruthy();
  const { code } = ((await task.json()) as { data: { code: string } }).data;

  // Evento creato da me oggi (8-9 UTC: stesso giorno a Roma con ora solare e legale).
  const today = romeToday();
  const event = await request.post("/api/v1/calendar-events", {
    data: { title: `Evento di oggi ${tag}`, startAt: `${today}T08:00:00Z`, endAt: `${today}T09:00:00Z` },
  });
  expect(event.ok()).toBeTruthy();

  await page.goto("/dashboard/attivita");
  const title = `Chiama Rossi ${tag} per ${code}`;
  const input = page.getByLabel("Nuova attività");
  await input.fill(`${title} oggi p1`);
  await input.press("Enter");
  await expect(input).toHaveValue("");

  const row = page.locator("[data-planner-task-id]", { hasText: title });
  await expect(row).toBeVisible();
  await expect(row.getByRole("link", { name: new RegExp(code) })).toBeVisible();
  await expect(page.getByText(`Evento di oggi ${tag}`)).toBeVisible();

  await page.goto(`/dashboard/calendario?view=week&date=${today}`);
  await expect(page.getByRole("link", { name: title })).toBeVisible();

  await page.goto("/dashboard/attivita");
  await page.getByRole("button", { name: `Completa «${title}»`, exact: true }).click();
  await expect(row).toHaveCount(0);

  await page.goto("/dashboard/attivita?view=completed");
  await expect(page.locator("[data-planner-task-id]", { hasText: title })).toBeVisible();
});
