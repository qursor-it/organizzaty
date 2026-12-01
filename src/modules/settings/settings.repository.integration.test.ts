import { afterEach, beforeEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { getOrCreate, updateDisabledModules } from "./settings.repository";

/**
 * Prima lettura delle impostazioni su un database nuovo, su PostgreSQL reale:
 * la gara fra richieste parallele sulla riga che non c'è ancora non si vede
 * con Prisma mockato. Sul database di sviluppo la riga vera c'è già: si mette
 * da parte e si rimette com'era.
 */

let saved: Prisma.OrganizationSettingsGetPayload<true> | null = null;
const where = { organizationId: DEFAULT_ORGANIZATION_ID };

beforeEach(async () => {
  saved = await prisma.organizationSettings.findUnique({ where });
  await prisma.organizationSettings.deleteMany({ where });
});

afterEach(async () => {
  await prisma.organizationSettings.deleteMany({ where });
  if (saved) await prisma.organizationSettings.create({ data: saved });
});

describe("getOrCreate su un database nuovo", () => {
  it("richieste parallele senza la riga: tutte ricevono le impostazioni, e la riga è una", async () => {
    // Un riscaldamento al primo avvio chiama 8 pagine insieme,
    // e ogni layout legge le impostazioni. Prima 8 connessioni già aperte: a
    // pool vuoto le aperture sfalsano le chiamate e la gara non si vede.
    await Promise.all(Array.from({ length: 8 }, () => prisma.$queryRaw`SELECT pg_sleep(0.05)::text`));
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => getOrCreate()));

    expect(results.filter((r) => r.status === "rejected")).toEqual([]);
    expect(await prisma.organizationSettings.count({ where })).toBe(1);
  });
});

describe("updateDisabledModules", () => {
  it("sostituisce l'elenco, anche senza la riga", async () => {
    await updateDisabledModules(["leads", "candidates"], "u1");
    expect((await getOrCreate()).disabledModules).toEqual(["leads", "candidates"]);
    await updateDisabledModules([], "u1");
    expect((await getOrCreate()).disabledModules).toEqual([]);
  });
});
