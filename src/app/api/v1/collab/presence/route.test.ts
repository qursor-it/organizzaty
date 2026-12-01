import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@/generated/prisma/client";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { task: { findMany: vi.fn() } } }));

import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { currentOrganizationIdOrNull } from "@/lib/organization-context";
import { GET } from "./route";

const decoder = new TextDecoder();
const owner = {
  id: "o1",
  name: "Owner",
  email: "o@test.it",
  role: Role.owner,
  isActive: true,
  isServiceAccount: false, organizationId: "default-organization",
  moduleAccess: {},
};

function hangUntilAborted(init?: RequestInit): Promise<Response> {
  return new Promise((_, reject) => {
    init?.signal?.addEventListener("abort", () =>
      reject(new DOMException("aborted", "AbortError")),
    );
  });
}

/** Raccoglie tutti i chunk che arrivano sullo stream, senza bloccare il test. */
function collect(reader: ReadableStreamDefaultReader<Uint8Array>): string[] {
  const chunks: string[] = [];
  const pump = (): void => {
    void reader.read().then((r) => {
      if (r.done) return;
      chunks.push(decoder.decode(r.value));
      pump();
    });
  };
  pump();
  return chunks;
}

/** Lascia finire i passaggi asincroni di un tick (fetch, import dinamico) senza far scattare i timer. */
async function flush(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("COLLAB_INTERNAL_URL", "http://collab.test");
  vi.stubEnv("AUTH_SECRET", "secret");
  vi.mocked(requireUser).mockResolvedValue(owner);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /api/v1/collab/presence", () => {
  it("chiede al sidecar solo la presenza dell'azienda dell'utente", async () => {
    const fetchMock = vi.fn((_url: string, _init?: RequestInit) => Promise.resolve(new Response("{}")));
    vi.stubGlobal("fetch", fetchMock);
    const reader = (await GET()).body!.getReader();

    await flush();
    expect(fetchMock.mock.calls[0][0]).toContain("?organization=default-organization");

    await reader.cancel();
  });

  it("non manda un nuovo poll al sidecar finché il precedente non ha risposto", async () => {
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => hangUntilAborted(init));
    vi.stubGlobal("fetch", fetchMock);
    const reader = (await GET()).body!.getReader();

    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await reader.cancel();
  });

  it("scrive un keepalive prima del timeout di inattività del proxy (60s) se la presenza non cambia", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("{}"))),
    );
    const reader = (await GET()).body!.getReader();
    const chunks = collect(reader);
    await vi.advanceTimersByTimeAsync(0);
    expect(chunks).toEqual(["data: {}\n\n"]);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(chunks).toContain(": ping\n\n");

    await reader.cancel();
  });

  // I tick girano dopo che la richiesta è tornata (il primo subito, gli altri
  // da setInterval): fuori dal contesto Next l'azienda c'è solo se la route la
  // riapre a ogni tick. Senza, la query sulla privacy dell'item non saprebbe
  // di quale azienda è.
  it("ogni tick, il primo e quelli a intervallo, interroga il DB nell'azienda dell'utente", async () => {
    const organizzazioni: (string | null)[] = [];
    vi.mocked(prisma.task.findMany as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      organizzazioni.push(await currentOrganizationIdOrNull());
      return [];
    });
    vi.mocked(requireUser).mockResolvedValue({ ...owner, organizationId: "org-x" });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(JSON.stringify({ "task:ckabcdefghij0123456789:description": [] })))),
    );
    const reader = (await GET()).body!.getReader();

    await flush();
    expect(organizzazioni).toEqual(["org-x"]);

    await vi.advanceTimersByTimeAsync(2_000);
    await flush();
    expect(organizzazioni).toEqual(["org-x", "org-x"]);

    await reader.cancel();
  });
});
