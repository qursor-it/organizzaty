import { expect, test, type Page } from "@playwright/test";

/**
 * Moduli aggiuntivi spenti dalle impostazioni: l'owner spegne «Lead», la voce
 * sparisce dalla sidebar e la pagina dice che il modulo non è attivo, con il
 * link per riaccenderlo. Alla fine si riaccende (anche se il test fallisce),
 * per non lasciare la board dell'owner E2E senza lead.
 */

const leadSwitch = (page: Page) => page.getByRole("switch", { name: "Lead", exact: true });

async function setLeads(page: Page, on: boolean) {
  await page.goto("/dashboard/impostazioni#moduli");
  const toggle = leadSwitch(page);
  if ((await toggle.getAttribute("aria-checked")) !== String(on)) await toggle.click();
  await page.locator("#moduli-attivi").getByRole("button", { name: "Salva" }).click();
  await expect(page.getByText("Moduli aggiornati")).toBeVisible();
}

test.afterEach(async ({ page }) => {
  await setLeads(page, true);
});

test("spento dalle impostazioni, il modulo sparisce dal menu e la pagina dice come riattivarlo", async ({ page }) => {
  await setLeads(page, false);

  await page.goto("/dashboard/lead");
  await expect(page.getByText("Modulo non attivo")).toBeVisible();
  const sidebar = page.locator("[data-sidebar='sidebar']");
  await expect(sidebar.locator('a[href="/dashboard/lead"]')).toHaveCount(0);

  await page.getByRole("link", { name: "Vai alle impostazioni" }).click();
  await expect(leadSwitch(page)).toHaveAttribute("aria-checked", "false");

  await setLeads(page, true);
  await page.goto("/dashboard/lead");
  await expect(page.getByText("Modulo non attivo")).toHaveCount(0);
  await expect(sidebar.locator('a[href="/dashboard/lead"]')).toBeVisible();
});
