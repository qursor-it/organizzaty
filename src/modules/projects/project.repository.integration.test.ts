import { afterEach, beforeEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { ProjectStatus } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import * as projectRepo from "./project.repository";

/**
 * Integration test dell'ordinamento della lista progetti su PostgreSQL reale.
 * L'ordinamento per stato non è verificabile con Prisma mockato: dipende da
 * come Postgres ordina una colonna enum (per ordine di dichiarazione del tipo,
 * non alfabetico) e dal criterio di spareggio che tiene stabile la paginazione.
 *
 * Cleanup mirato per id e query sempre filtrate con un marker nel nome: il DB
 * di sviluppo contiene altri progetti che non vanno toccati né contati.
 */

let clientIds: string[] = [];
let projectIds: string[] = [];

beforeEach(() => {
  clientIds = [];
  projectIds = [];
});

afterEach(async () => {
  await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
});

async function createClient(name: string) {
  const client = await prisma.client.create({ data: { name } });
  clientIds.push(client.id);
  return client;
}

async function createProject(
  clientId: string,
  name: string,
  status: ProjectStatus = ProjectStatus.draft,
) {
  const project = await prisma.project.create({ data: { clientId, name, status } });
  projectIds.push(project.id);
  return project;
}

const MARKER = "ZIntegTestProj";

function listaOrdinata(sort: "name" | "client" | "status", dir?: "asc" | "desc") {
  return projectRepo.list({ page: 1, pageSize: 50, search: MARKER, sort, dir });
}

describe("project.repository list() — ordinamento per stato", () => {
  it("asc segue il ciclo di vita dichiarato nell'enum, non l'alfabeto", async () => {
    // Inseriti in ordine sparso: l'ordine di creazione non deve influenzare
    // il risultato. In alfabetico italiano sarebbe Annullato → Archiviato →
    // Attivo → Bozza → Completato → In pausa: tutt'altra sequenza.
    const client = await createClient(`${MARKER} Ciclo SRL`);
    await createProject(client.id, `${MARKER} completato`, ProjectStatus.completed);
    await createProject(client.id, `${MARKER} bozza`, ProjectStatus.draft);
    await createProject(client.id, `${MARKER} archiviato`, ProjectStatus.archived);
    await createProject(client.id, `${MARKER} attivo`, ProjectStatus.active);
    await createProject(client.id, `${MARKER} annullato`, ProjectStatus.cancelled);
    await createProject(client.id, `${MARKER} in pausa`, ProjectStatus.paused);

    const res = await listaOrdinata("status", "asc");
    expect(res.items.map((p) => p.status)).toEqual([
      ProjectStatus.draft,
      ProjectStatus.active,
      ProjectStatus.paused,
      ProjectStatus.completed,
      ProjectStatus.cancelled,
      ProjectStatus.archived,
    ]);
  });

  it("desc inverte la sequenza (i progetti chiusi in cima)", async () => {
    const client = await createClient(`${MARKER} Inverso SRL`);
    await createProject(client.id, `${MARKER} b`, ProjectStatus.draft);
    await createProject(client.id, `${MARKER} a`, ProjectStatus.active);
    await createProject(client.id, `${MARKER} c`, ProjectStatus.archived);

    const res = await listaOrdinata("status", "desc");
    expect(res.items.map((p) => p.status)).toEqual([
      ProjectStatus.archived,
      ProjectStatus.active,
      ProjectStatus.draft,
    ]);
  });

  it("senza dir esplicito parte da ascendente", async () => {
    const client = await createClient(`${MARKER} Default SRL`);
    await createProject(client.id, `${MARKER} archiviato`, ProjectStatus.archived);
    await createProject(client.id, `${MARKER} bozza`, ProjectStatus.draft);

    const res = await listaOrdinata("status");
    expect(res.items.map((p) => p.status)).toEqual([
      ProjectStatus.draft,
      ProjectStatus.archived,
    ]);
  });

  it("l'ordinamento convive con i filtri di stato e di ricerca", async () => {
    const client = await createClient(`${MARKER} Filtro SRL`);
    await createProject(client.id, `${MARKER} attivo 1`, ProjectStatus.active);
    await createProject(client.id, `${MARKER} attivo 2`, ProjectStatus.active);
    await createProject(client.id, `${MARKER} bozza`, ProjectStatus.draft);

    const res = await projectRepo.list({
      page: 1,
      pageSize: 50,
      search: MARKER,
      status: ProjectStatus.active,
      sort: "status",
      dir: "asc",
    });
    expect(res.total).toBe(2);
    expect(res.items.every((p) => p.status === ProjectStatus.active)).toBe(true);
  });
});

describe("project.repository list() — stabilità della paginazione", () => {
  it("a parità di stato le pagine non ripetono né saltano righe", async () => {
    // Sei progetti con lo stesso identico stato: senza criterio di spareggio
    // Postgres è libero di restituirli in ordine diverso a ogni query, e la
    // seconda pagina potrebbe ripetere righe già viste nella prima.
    const client = await createClient(`${MARKER} Pari SRL`);
    for (let i = 1; i <= 6; i++) {
      await createProject(client.id, `${MARKER} pari ${i}`, ProjectStatus.active);
    }

    const pagina = (page: number) =>
      projectRepo.list({ page, pageSize: 2, search: MARKER, sort: "status", dir: "asc" });

    const [p1, p2, p3] = await Promise.all([pagina(1), pagina(2), pagina(3)]);
    const visti = [...p1.items, ...p2.items, ...p3.items].map((p) => p.id);

    expect(p1.total).toBe(6);
    expect(new Set(visti).size).toBe(6);
    expect(new Set(visti)).toEqual(new Set(projectIds));

    // E l'ordine è riproducibile: rileggere la stessa pagina dà la stessa riga.
    expect((await pagina(2)).items.map((p) => p.id)).toEqual(
      p2.items.map((p) => p.id),
    );
  });

  it("con createdAt identico l'ordine è riproducibile e segue l'id", async () => {
    // Caso dei dati importati, che portano con sé la data di origine: a parità
    // di stato *e* di createdAt l'unico criterio rimasto è l'id. Postgres non
    // è obbligato a restituire un ordine stabile senza un ORDER BY totale;
    // qui si verifica il risultato osservabile (letture ripetute uguali fra
    // loro e ordinate per id).
    const client = await createClient(`${MARKER} Contemporanei SRL`);
    const stessoIstante = new Date("2026-05-01T12:00:00.000Z");
    const creati = [];
    for (const nome of ["tx uno", "tx due", "tx tre"]) {
      creati.push(
        await prisma.project.create({
          data: {
            clientId: client.id,
            name: `${MARKER} ${nome}`,
            status: ProjectStatus.active,
            createdAt: stessoIstante,
          },
        }),
      );
    }
    projectIds.push(...creati.map((p) => p.id));

    const atteso = [...creati].sort((a, b) => a.id.localeCompare(b.id)).map((p) => p.id);
    for (let giro = 0; giro < 3; giro++) {
      const res = await listaOrdinata("status", "asc");
      expect(res.items.map((p) => p.id)).toEqual(atteso);
    }
  });

  it("a parità di stato i più recenti vengono prima", async () => {
    const client = await createClient(`${MARKER} Recenti SRL`);
    const primo = await createProject(client.id, `${MARKER} r1`, ProjectStatus.active);
    const secondo = await createProject(client.id, `${MARKER} r2`, ProjectStatus.active);

    const res = await listaOrdinata("status", "asc");
    expect(res.items.map((p) => p.id)).toEqual([secondo.id, primo.id]);
  });
});

describe("project.repository list() — ordinamenti preesistenti", () => {
  it("senza sort resta l'ordine cronologico inverso", async () => {
    const client = await createClient(`${MARKER} Cronologia SRL`);
    const primo = await createProject(client.id, `${MARKER} c1`);
    const secondo = await createProject(client.id, `${MARKER} c2`);

    const res = await projectRepo.list({ page: 1, pageSize: 50, search: MARKER });
    expect(res.items.map((p) => p.id)).toEqual([secondo.id, primo.id]);
  });

  it("sort=name e sort=client continuano a funzionare", async () => {
    const alpha = await createClient(`${MARKER} Alpha SRL`);
    const zeta = await createClient(`${MARKER} Zeta SRL`);
    const zulu = await createProject(zeta.id, `${MARKER} zulu`);
    const alfa = await createProject(alpha.id, `${MARKER} alfa`);

    expect((await listaOrdinata("name", "asc")).items.map((p) => p.id)).toEqual([
      alfa.id,
      zulu.id,
    ]);
    expect((await listaOrdinata("client", "asc")).items.map((p) => p.id)).toEqual([
      alfa.id,
      zulu.id,
    ]);
  });
});
