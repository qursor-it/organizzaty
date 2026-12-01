import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./prisma", () => ({ prisma: {}, platformDb: {}, transaction: vi.fn() }));

const { onRequest } = await import("./hooks");
const { addPresence, clearPresence } = await import("./presence");

const SECRET = "test-secret-hooks";

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", SECRET);
  clearPresence("note:a");
  clearPresence("note:b");
});

function chiama(url: string, secret = SECRET) {
  let status = 0;
  let body = "";
  const response = {
    writeHead: (s: number) => {
      status = s;
    },
    end: (b: string) => {
      body = b;
    },
  };
  const request = { url, headers: { "x-collab-secret": secret } };
  return onRequest({ request, response } as never)
    .catch(() => undefined)
    .then(() => ({ status, body }));
}

const viewer = (userId: string) => ({ userId, name: userId, color: "#000000", state: "viewing" as const, connectedAt: 1 });

describe("GET /presence del sidecar", () => {
  it("senza l'azienda risponde 400: mai l'elenco di tutte le aziende", async () => {
    addPresence("note:a", "s1", viewer("ua"), "org-a");
    expect((await chiama("/presence")).status).toBe(400);
  });

  it("con l'azienda restituisce solo le sue stanze", async () => {
    addPresence("note:a", "s1", viewer("ua"), "org-a");
    addPresence("note:b", "s2", viewer("ub"), "org-b");

    const res = await chiama("/presence?organization=org-a");

    expect(res.status).toBe(200);
    expect(Object.keys(JSON.parse(res.body))).toEqual(["note:a"]);
  });

  it("senza il segreto interno: 401", async () => {
    expect((await chiama("/presence?organization=org-a", "sbagliato")).status).toBe(401);
  });
});
