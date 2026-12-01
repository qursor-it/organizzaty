import { expect, test as setup } from "@playwright/test";
import { E2E_OWNER, seedE2EData, STORAGE_STATE } from "./seed";

/**
 * Preparazione della suite: semina i dati e fa UN solo accesso, salvando la
 * sessione in `e2e/.auth/`.
 *
 * Un login per test non sarebbe solo più lento: il modulo di accesso ha un
 * rate limit per email (10 tentativi ogni 15 minuti, vedi login/actions.ts) e
 * una suite che cresce finirebbe per sbatterci contro.
 */
setup("semina i dati e autentica l'owner", async ({ page }) => {
  await seedE2EData();

  await page.goto("/login");
  await page.getByLabel("Email").fill(E2E_OWNER.email);
  await page.getByLabel("Password").fill(E2E_OWNER.password);
  // `exact`: senza, "Accedi" prenderebbe anche il bottone di Google.
  await page.getByRole("button", { name: "Accedi", exact: true }).click();

  await page.waitForURL(/\/dashboard/);
  await expect(page.getByRole("link", { name: "Preventivi" }).first()).toBeVisible();

  await page.context().storageState({ path: STORAGE_STATE });
});
