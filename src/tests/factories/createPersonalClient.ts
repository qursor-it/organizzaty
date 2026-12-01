import type { PersonalClientData } from "@/modules/personal-finance/personal-finance.types";

const FIXED_DATE = new Date("2026-01-15T12:00:00.000Z");

let counter = 0;

export function createPersonalClient(
  overrides: Partial<PersonalClientData> = {},
): PersonalClientData {
  counter++;
  return {
    id: `personal-client-${counter}`,
    userId: "u1",
    name: `Cliente personale ${counter}`,
    vatOrTaxCode: null,
    email: null,
    notes: null,
    createdAt: FIXED_DATE,
    updatedAt: FIXED_DATE,
    deletedAt: null,
    ...overrides,
  };
}
