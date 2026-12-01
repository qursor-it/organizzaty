import { describe, expect, it, vi } from "vitest";
import { uploadArchive } from "./import-upload";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(status < 400 ? { data: body } : body), { status, headers: { "Content-Type": "application/json" } });

function makeFile(size: number) {
  return new File([new Uint8Array(size)], "a.zip");
}

interface Opts {
  s3?: boolean;
  failPart?: { n: number; times: number };
  startError?: unknown;
}

function server(o: Opts = {}) {
  const calls: string[] = [];
  const failures = new Map<number, number>();
  function put(n: number, ok: () => Response) {
    if (o.failPart?.n === n) {
      const c = (failures.get(n) ?? 0) + 1;
      failures.set(n, c);
      if (c <= o.failPart.times) return json({ error: { message: "boom", importCode: "x" } }, 500);
    }
    return ok();
  }
  const impl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push(`${init?.method ?? "GET"} ${u}`);
    if (u === "/api/v1/import") {
      if (o.startError) return json(o.startError, 409);
      return json({ jobId: "j1", partSize: 10, parts: 3 });
    }
    if (u.endsWith("/parts")) {
      const { partNumber } = JSON.parse(String(init?.body));
      return o.s3
        ? json({ url: `https://s3.example/p${partNumber}` })
        : json({ url: `/api/v1/import/j1/parts/${partNumber}`, method: "PUT" });
    }
    if (u.startsWith("https://s3.example/")) {
      const n = Number(u.slice(-1));
      return put(n, () => new Response(null, { headers: { ETag: `"e${n}"` } }));
    }
    if (/\/parts\/\d+$/.test(u)) {
      const n = Number(u.slice(-1));
      return put(n, () => json({ etag: `d${n}` }));
    }
    if (u.endsWith("/complete") || u.endsWith("/abort")) return json({ ok: true });
    return json({}, 404);
  });
  return { impl: impl as unknown as typeof fetch, calls, spy: impl };
}

const base = { sleep: async () => {} };

describe("uploadArchive", () => {
  it("disco: carica tutte le parti, completa e il progresso arriva a 1", async () => {
    const s = server();
    const progress: number[] = [];
    const r = await uploadArchive(makeFile(25), {
      ...base,
      fetchImpl: s.impl,
      onProgress: (p) => progress.push(p),
    });
    expect(r).toEqual({ jobId: "j1" });
    const complete = s.spy.mock.calls.find((c) => String(c[0]).endsWith("/complete"))!;
    expect(JSON.parse(String(complete[1]?.body)).parts).toEqual([
      { partNumber: 1, etag: "d1" },
      { partNumber: 2, etag: "d2" },
      { partNumber: 3, etag: "d3" },
    ]);
    expect(progress[progress.length - 1]).toBe(1);
    expect([...progress].sort((a, b) => a - b)).toEqual(progress);
  });

  it("S3: legge l'ETag dall'header, senza credenziali", async () => {
    const s = server({ s3: true });
    await uploadArchive(makeFile(25), { ...base, fetchImpl: s.impl, onProgress: () => {} });
    const put = s.spy.mock.calls.find((c) => String(c[0]).startsWith("https://s3"))!;
    expect(put[1]?.credentials).toBe("omit");
    const complete = s.spy.mock.calls.find((c) => String(c[0]).endsWith("/complete"))!;
    expect(JSON.parse(String(complete[1]?.body)).parts[0].etag).toBe('"e1"');
  });

  it("una parte che fallisce due volte poi riesce", async () => {
    const s = server({ failPart: { n: 2, times: 2 } });
    const sleep = vi.fn(async (_ms: number) => {});
    await uploadArchive(makeFile(25), { sleep, fetchImpl: s.impl, onProgress: () => {} });
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([1000, 3000]);
    expect(s.calls.some((c) => c.endsWith("/abort"))).toBe(false);
  });

  it("una parte che fallisce 4 volte: abort e errore", async () => {
    const s = server({ failPart: { n: 2, times: 99 } });
    await expect(
      uploadArchive(makeFile(25), { ...base, fetchImpl: s.impl, onProgress: () => {} }),
    ).rejects.toMatchObject({ message: "boom", importCode: "x" });
    expect(s.calls.some((c) => c.endsWith("/abort"))).toBe(true);
  });

  it("segnale di annullamento: chiama abort", async () => {
    const s = server();
    const ac = new AbortController();
    const p = uploadArchive(makeFile(25), {
      ...base,
      fetchImpl: s.impl,
      signal: ac.signal,
      onProgress: () => ac.abort(),
    });
    await expect(p).rejects.toThrow();
    expect(s.calls.some((c) => c.endsWith("/abort"))).toBe(true);
  });

  it("completamento fallito: nessun abort, errore dedicato", async () => {
    const s = server();
    const inner = s.spy.getMockImplementation()!;
    s.spy.mockImplementation(async (url: unknown, init?: RequestInit) => {
      if (String(url).endsWith("/complete")) {
        s.calls.push(`POST ${String(url)}`);
        return new Response("gateway", { status: 504 });
      }
      return inner(url as never, init);
    });
    const completing = vi.fn();
    await expect(
      uploadArchive(makeFile(25), { ...base, fetchImpl: s.impl, onProgress: () => {}, onCompleting: completing }),
    ).rejects.toMatchObject({ name: "ImportCompleteError" });
    expect(completing).toHaveBeenCalledTimes(1);
    expect(s.calls.some((c) => c.endsWith("/complete"))).toBe(true);
    expect(s.calls.some((c) => c.endsWith("/abort"))).toBe(false);
  });

  it("l'errore dello start viene riportato", async () => {
    const s = server({
      startError: {
        error: { code: "CONFLICT", importCode: "organization-not-empty", message: "Azienda non vuota" },
      },
    });
    await expect(
      uploadArchive(makeFile(5), { ...base, fetchImpl: s.impl, onProgress: () => {} }),
    ).rejects.toMatchObject({ importCode: "organization-not-empty", message: "Azienda non vuota" });
  });
});
