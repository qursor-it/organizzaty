import { currentOrganizationIdOrNull } from "@/lib/organization-context";
import {
  beforeEach,
  describe,
  expect,
  it,
  TEST_ORGANIZATION_ID,
} from "./vitest-organization";

/**
 * Prova che il wrapper apre davvero l'azienda: fuori da una richiesta Next, senza
 * contesto esplicito, currentOrganizationIdOrNull() sarebbe null.
 */
describe("vitest-organization", () => {
  let inBeforeEach: string | null = null;

  beforeEach(async () => {
    inBeforeEach = await currentOrganizationIdOrNull();
  });

  it("apre l'azienda di prova dentro it", async () => {
    expect(await currentOrganizationIdOrNull()).toBe(TEST_ORGANIZATION_ID);
  });

  it("apre l'azienda di prova dentro beforeEach", () => {
    expect(inBeforeEach).toBe(TEST_ORGANIZATION_ID);
  });

  it.each([1, 2])(
    "apre l'azienda di prova dentro it.each (caso %i)",
    async () => {
      expect(await currentOrganizationIdOrNull()).toBe(TEST_ORGANIZATION_ID);
    },
  );
});
