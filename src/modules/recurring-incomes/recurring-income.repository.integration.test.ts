import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { FixedCostFrequency } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import * as repo from "./recurring-income.repository";

/**
 * Filtro per cliente della lista incassi ricorrenti su PostgreSQL reale: è ciò
 * che alimenta la card della scheda cliente. `clientId` non è una FK, quindi
 * gli id di prova sono stringhe libere e univoche per run: il database di
 * sviluppo contiene incassi reali che non vanno né toccati né contati.
 */

let ids: string[] = [];

afterEach(async () => {
  await prisma.recurringIncome.deleteMany({ where: { id: { in: ids } } });
  ids = [];
});

async function creaIncasso(name: string, clientId: string | null, deleted = false) {
  const row = await prisma.recurringIncome.create({
    data: {
      name,
      amount: 100,
      frequency: FixedCostFrequency.monthly,
      clientId,
      deletedAt: deleted ? new Date() : null,
    },
  });
  ids.push(row.id);
  return row;
}

describe("recurring-income repository · list per cliente", () => {
  it("restituisce solo gli incassi non archiviati del cliente indicato", async () => {
    const cliente = `cli-${Date.now()}`;
    const altro = `${cliente}-altro`;
    const mio = await creaIncasso("Canone A", cliente);
    await creaIncasso("Canone archiviato", cliente, true);
    await creaIncasso("Canone di un altro", altro);
    await creaIncasso("Senza cliente", null);

    const res = await repo.list({ page: 1, pageSize: 20, clientId: cliente });

    expect(res.items.map((i) => i.id)).toEqual([mio.id]);
    expect(res.total).toBe(1);
  });
});
