import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { text } from "node:stream/consumers";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createS3Stub } from "../../../e2e/s3-stub";
import { NotFoundError, StorageUnavailableError } from "@/lib/errors";
import {
  brandLogoKey,
  generateStorageKey,
  organizationKeyPrefix,
  quoteVersionAssetKey,
  userSignatureKey,
} from "./index";
import { LocalFileStorageProvider } from "./local";
import { S3StorageProvider } from "./s3";
import type { StorageProvider } from "./types";

// `Upload` di lib-storage fa il multipart: nei test di S3 col client mockato si osserva cosa riceve.
const upload = vi.hoisted(() => ({ calls: [] as unknown[], done: undefined as undefined | (() => Promise<unknown>) }));
vi.mock("@aws-sdk/lib-storage", () => ({
  Upload: class {
    constructor(args: unknown) {
      upload.calls.push(args);
    }
    done() {
      return upload.done ? upload.done() : Promise.resolve({});
    }
  },
}));

const ORG = "org-prova";

describe("organizationKeyPrefix", () => {
  it("è org/<id>/", () => {
    expect(organizationKeyPrefix("default-organization")).toBe("org/default-organization/");
    expect(organizationKeyPrefix("clx0abc123")).toBe("org/clx0abc123/");
  });

  it("rifiuta un id con caratteri fuori da [A-Za-z0-9_-]: sanificarlo farebbe collidere due aziende", () => {
    expect(() => organizationKeyPrefix("../altra")).toThrow();
    expect(() => organizationKeyPrefix("a/b")).toThrow();
    expect(() => organizationKeyPrefix("")).toThrow();
  });
});

describe("generateStorageKey", () => {
  it("raggruppa per cliente quando clientId è presente, sotto il prefisso dell'azienda", () => {
    const key = generateStorageKey(ORG, "client", "Contratto Finale.PDF", "abc123");
    expect(key).toMatch(/^org\/org-prova\/clients\/abc123\/[0-9a-f-]+\.pdf$/);
  });

  it("raggruppa per tipo quando non c'è clientId", () => {
    const key = generateStorageKey(ORG, "invoice", "doc.png");
    expect(key).toMatch(/^org\/org-prova\/invoice\/[0-9a-f-]+\.png$/);
  });

  it("sanifica i segmenti per bloccare il path traversal", () => {
    const key = generateStorageKey(ORG, "../etc", "x.pdf", "../../escape");
    expect(key).toMatch(/^org\/org-prova\/clients\/escape\/[0-9a-f-]+\.pdf$/);
  });

  it("caricamento diretto (nessuna entità): files/ sotto il prefisso", () => {
    const key = generateStorageKey(ORG, null, "manuale.PDF");
    expect(key).toMatch(/^org\/org-prova\/files\/[0-9a-f-]+\.pdf$/);
  });

  it("senza estensione non aggiunge suffisso", () => {
    const key = generateStorageKey(ORG, "client", "noext", "c1");
    expect(key).toMatch(/^org\/org-prova\/clients\/c1\/[0-9a-f-]+$/);
  });

  it("due aziende non condividono mai il prefisso", () => {
    expect(generateStorageKey("org-a", null, "f.pdf").startsWith("org/org-a/")).toBe(true);
    expect(generateStorageKey("org-b", null, "f.pdf").startsWith("org/org-b/")).toBe(true);
  });
});

describe("logo, firma e asset di versione", () => {
  it("il logo di brand sta sotto l'azienda e il marcatore di versione si legge ancora", () => {
    const key = brandLogoKey(ORG, "image/png");
    expect(key).toMatch(/^org\/org-prova\/settings\/brand-logo-[0-9a-f-]+\.png$/);
    // Stessa regex di brandLogoVersionToken in settings.service.ts.
    expect(/brand-logo-([A-Za-z0-9-]+)\./.exec(key)?.[1]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("la firma sta sotto l'azienda e il marcatore di versione si legge ancora", () => {
    const key = userSignatureKey(ORG, "u1", "image/png");
    expect(key).toMatch(/^org\/org-prova\/users\/u1\/signature-[0-9a-f-]+\.png$/);
    expect(/signature-([A-Za-z0-9-]+)\./.exec(key)?.[1]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("l'asset di una versione è derivabile: stessa azienda, stessa chiave", () => {
    const a = quoteVersionAssetKey(ORG, "q1", 2, "document.pdf");
    expect(a).toBe("org/org-prova/quotes/q1/versions/2/document.pdf");
    expect(quoteVersionAssetKey(ORG, "q1", 2, "document.pdf")).toBe(a);
  });

  it("senza scope (versioni nate prima della multi-azienda) la chiave non ha prefisso", () => {
    expect(quoteVersionAssetKey(null, "q1", 2, "document.pdf")).toBe("quotes/q1/versions/2/document.pdf");
  });
});

/**
 * La stessa specifica per i due provider: il locale deve comportarsi come S3
 * per tutto ciò che l'app usa. S3 parla col doppio in memoria degli E2E.
 */
let root: string;
let s3Stub: ReturnType<typeof createS3Stub>;
let s3Endpoint: string;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "hub-storage-"));
  s3Stub = createS3Stub();
  await new Promise<void>((resolve) => s3Stub.listen(0, "127.0.0.1", resolve));
  s3Endpoint = `http://127.0.0.1:${(s3Stub.address() as AddressInfo).port}`;
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await new Promise((resolve) => s3Stub.close(resolve));
  await rm(root, { recursive: true, force: true });
});

/** Per ciascun backend: un provider che funziona e uno con l'archivio giù. */
const providers: [string, () => StorageProvider, () => Promise<StorageProvider>][] = [
  [
    "local",
    () => new LocalFileStorageProvider(path.join(root, "files")),
    // Al posto della cartella dei file c'è un file: ogni scrittura fallisce.
    async () => {
      const blocked = path.join(root, "bloccato");
      await writeFile(blocked, "");
      return new LocalFileStorageProvider(blocked);
    },
  ],
  [
    "s3",
    () => s3Provider(s3Endpoint),
    // Una porta chiusa: la connessione viene rifiutata subito.
    async () => {
      const closed = createS3Stub();
      await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
      const { port } = closed.address() as AddressInfo;
      await new Promise((resolve) => closed.close(resolve));
      return s3Provider(`http://127.0.0.1:${port}`);
    },
  ],
];

function s3Provider(endpoint: string): S3StorageProvider {
  return new S3StorageProvider({
    endpoint,
    region: "eu-central-1",
    bucket: "hub-test",
    accessKeyId: "test",
    secretAccessKey: "test-secret",
    forcePathStyle: true,
  });
}

describe.each(providers)("StorageProvider %s", (backend, create, createBroken) => {
  it("dichiara il suo backend", () => {
    expect(create().backend).toBe(backend);
  });

  it("rilegge i byte scritti, anche sotto cartelle annidate", async () => {
    const provider = create();
    const key = quoteVersionAssetKey(ORG, "q1", 2, "preventivo.pdf");
    const data = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]);

    await provider.put(key, data, "application/pdf");

    expect(await provider.get(key)).toEqual(data);
  });

  it("la stessa chiave sovrascrive", async () => {
    const provider = create();
    const key = generateStorageKey(ORG, null, "nota.txt");

    await provider.put(key, Buffer.from("prima"), "text/plain");
    await provider.put(key, Buffer.from("dopo"), "text/plain");

    expect((await provider.get(key)).toString()).toBe("dopo");
  });

  it("una chiave che non c'è è NotFoundError", async () => {
    await expect(create().get(generateStorageKey(ORG, null, "mai.txt"))).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("delete toglie il file, e ripeterla non è un errore", async () => {
    const provider = create();
    const key = generateStorageKey(ORG, "client", "logo.png", "c1");
    await provider.put(key, Buffer.from("x"), "image/png");

    await provider.delete(key);
    await provider.delete(key);

    await expect(provider.get(key)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("archivio giù: StorageUnavailableError (503), non un errore qualunque", async () => {
    const provider = await createBroken();
    vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(
      provider.put(generateStorageKey(ORG, null, "a.txt"), Buffer.from("a"), "text/plain"),
    ).rejects.toBeInstanceOf(StorageUnavailableError);
  });
});

describe("LocalFileStorageProvider", () => {
  it.each([
    "../fuori.txt",
    "files/../../fuori.txt",
    "/etc/passwd",
    "C:/Windows/win.ini",
    "C:fuori.txt",
    "files\\..\\..\\fuori.txt",
    "files/documento.pdf:nascosto",
    "files//doppia.txt",
    "./files/punto.txt",
    "files/\0.txt",
    "",
  ])("rifiuta la chiave %j, che uscirebbe dalla radice", async (key) => {
    const provider = new LocalFileStorageProvider(path.join(root, "chiuso"));

    await expect(provider.put(key, Buffer.from("x"))).rejects.toThrow(
      /Chiave di storage non valida/,
    );
    await expect(provider.get(key)).rejects.toThrow(/Chiave di storage non valida/);
    await expect(provider.delete(key)).rejects.toThrow(/Chiave di storage non valida/);
    expect(await readdir(root)).not.toContain("fuori.txt");
  });

  it("scrive passando da un file temporaneo, che poi non resta", async () => {
    const files = path.join(root, "atomico");
    const provider = new LocalFileStorageProvider(files);

    await provider.put("files/a.txt", Buffer.from("a"));

    expect(await readdir(path.join(files, "files"))).toEqual(["a.txt"]);
  });

  it("vuole una radice assoluta", () => {
    expect(() => new LocalFileStorageProvider("dati/files")).toThrow(/percorso assoluto/);
  });
});

describe("LocalFileStorageProvider, flussi", () => {
  it("putStream scrive da un flusso e getStream lo rilegge, con la stessa atomicita' di put", async () => {
    const files = path.join(root, "flusso");
    const provider = new LocalFileStorageProvider(files);
    const chunks = [Buffer.from("uno-"), Buffer.from("due-"), Buffer.from("tre")];

    await provider.putStream("a/b/c.txt", Readable.from(chunks));

    expect(await text(await provider.getStream("a/b/c.txt"))).toBe("uno-due-tre");
    expect(await readdir(path.join(files, "a", "b"))).toEqual(["c.txt"]);
  });

  it("un flusso che si rompe non lascia ne' il file ne' il temporaneo", async () => {
    const files = path.join(root, "flusso-rotto");
    const provider = new LocalFileStorageProvider(files);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const rotto = new Readable({
      read() {
        this.push(Buffer.from("meta"));
        this.destroy(new Error("caduta"));
      },
    });

    await expect(provider.putStream("x/y.txt", rotto)).rejects.toBeInstanceOf(
      StorageUnavailableError,
    );

    expect(await readdir(path.join(files, "x"))).toEqual([]);
  });

  it("getStream di una chiave che non c'e' e' NotFoundError, non un flusso che poi fallisce", async () => {
    const provider = new LocalFileStorageProvider(path.join(root, "flusso-vuoto"));
    await mkdir(path.join(root, "flusso-vuoto"), { recursive: true });

    await expect(provider.getStream("manca.txt")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("le stesse regole sulle chiavi di put e get", async () => {
    const provider = new LocalFileStorageProvider(path.join(root, "flusso-chiuso"));

    await expect(provider.getStream("../fuori.txt")).rejects.toThrow(/Chiave di storage non valida/);
    await expect(provider.putStream("a:b", Readable.from([]))).rejects.toThrow(
      /Chiave di storage non valida/,
    );
  });
});

describe("S3StorageProvider, flussi (client mockato)", () => {
  function provider() {
    const p = s3Provider("http://127.0.0.1:1");
    const send = vi.fn();
    (p as unknown as { client: { send: typeof send } }).client = { send };
    return { p, send };
  }

  it("getStream da' il Body come flusso, senza leggerlo", async () => {
    const { p, send } = provider();
    send.mockResolvedValue({ Body: Readable.from([Buffer.from("pdf")]) });

    const stream = await p.getStream("org/o/files/a.pdf");

    expect(send.mock.calls[0][0].input).toEqual({ Bucket: "hub-test", Key: "org/o/files/a.pdf" });
    expect(await text(stream)).toBe("pdf");
  });

  it.each([["NoSuchKey", "Code"], ["NotFound", "name"]])(
    "getStream: %s e' NotFoundError",
    async (code, field) => {
      const { p, send } = provider();
      send.mockRejectedValue(Object.assign(new Error("x"), { [field]: code }));

      await expect(p.getStream("manca")).rejects.toBeInstanceOf(NotFoundError);
    },
  );

  it("getStream senza Body e' NotFoundError, un altro errore e' StorageUnavailableError", async () => {
    const { p, send } = provider();
    vi.spyOn(console, "error").mockImplementation(() => {});
    send.mockResolvedValueOnce({});
    await expect(p.getStream("k")).rejects.toBeInstanceOf(NotFoundError);

    send.mockRejectedValueOnce(new Error("rete giu'"));
    await expect(p.getStream("k")).rejects.toBeInstanceOf(StorageUnavailableError);
  });

  it("putStream carica in multipart con bucket, chiave, tipo e il flusso cosi' com'e'", async () => {
    const { p, send } = provider();
    upload.calls.length = 0;
    upload.done = undefined;
    const body = Readable.from([Buffer.from("x")]);

    await p.putStream("org/o/files/a.pdf", body, "application/pdf");

    expect(upload.calls).toHaveLength(1);
    const args = upload.calls[0] as { client: unknown; params: Record<string, unknown> };
    expect(args.params).toEqual({
      Bucket: "hub-test",
      Key: "org/o/files/a.pdf",
      Body: body,
      ContentType: "application/pdf",
    });
    expect(args.client).toBe((p as unknown as { client: unknown }).client);
    expect(send).not.toHaveBeenCalled();
  });

  it("putStream: un errore dell'upload e' StorageUnavailableError", async () => {
    const { p } = provider();
    vi.spyOn(console, "error").mockImplementation(() => {});
    upload.done = () => Promise.reject(new Error("bucket giu'"));

    await expect(p.putStream("k", Readable.from([]), "text/plain")).rejects.toBeInstanceOf(
      StorageUnavailableError,
    );
    upload.done = undefined;
  });
});

describe("createStorageProvider", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  /** Ricarico i moduli con l'env voluta. */
  async function providerFor(unset: string[] = []) {
    const env: Record<string, string> = {
      S3_ENDPOINT: s3Endpoint,
      S3_BUCKET: "hub-test",
      S3_ACCESS_KEY_ID: "test",
      S3_SECRET_ACCESS_KEY: "test-secret",
    };
    for (const [name, value] of Object.entries(env)) {
      vi.stubEnv(name, unset.includes(name) ? "" : value);
    }
    vi.resetModules();
    const storage = await import("./index");
    return storage.createStorageProvider();
  }

  it("storage S3", async () => {
    expect((await providerFor()).backend).toBe("s3");
  });

  it("la regione di default e' us-east-1, S3_REGION la cambia", async () => {
    vi.stubEnv("S3_REGION", "");
    const s3 = (await providerFor()) as unknown as { client: { config: { region: () => Promise<string> } } };
    expect(await s3.client.config.region()).toBe("us-east-1");
    vi.stubEnv("S3_REGION", "fsn1");
    vi.resetModules();
    const storage = await import("./index");
    const other = storage.createStorageProvider() as unknown as { client: { config: { region: () => Promise<string> } } };
    expect(await other.client.config.region()).toBe("fsn1");
  });

  it("HUB_FILES_DIR assoluta: provider su disco", async () => {
    const dir = path.resolve(tmpdir(), "hub-files-prova");
    vi.stubEnv("HUB_FILES_DIR", dir);
    expect((await providerFor(["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"])).backend).toBe("local");
    vi.resetModules();
    expect((await import("./index")).isStorageReady()).toBe(true);
  });

  it("HUB_FILES_DIR relativa: StorageUnavailableError", async () => {
    vi.stubEnv("HUB_FILES_DIR", "relativo/dir");
    await expect(providerFor()).rejects.toMatchObject({
      code: "STORAGE_UNAVAILABLE",
      message: expect.stringContaining("percorso assoluto"),
    });
  });

  it("HUB_FILES_DIR vuota con le variabili S3: usa S3", async () => {
    vi.stubEnv("HUB_FILES_DIR", "");
    expect((await providerFor()).backend).toBe("s3");
  });

  it("senza HUB_FILES_DIR ne' variabili S3: archivio non configurato", async () => {
    vi.stubEnv("HUB_FILES_DIR", "");
    await expect(providerFor(["S3_ENDPOINT"])).rejects.toMatchObject({ code: "STORAGE_UNAVAILABLE" });
  });

  it("senza S3_BUCKET: archivio non configurato (503)", async () => {
    const missing = "S3_BUCKET";
    // Moduli ricaricati: la classe dell'errore è un'altra istanza, si confronta il codice.
    await expect(providerFor([missing])).rejects.toMatchObject({
      code: "STORAGE_UNAVAILABLE",
      httpStatus: 503,
      message: `Archivio dei file non configurato (manca ${missing}).`,
    });
  });
});

async function collect(iterable: AsyncIterable<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const key of iterable) out.push(key);
  return out;
}

const BAD_PREFIXES = ["", "org/", "org", "../", "org/../", "org/a", "org/a/../b/", "org//", "platform/", "platform/erasures", "files/"];

describe("LocalFileStorageProvider, elenco e cancellazione per prefisso", () => {
  async function seeded() {
    const files = path.join(root, "prefissi");
    const p = new LocalFileStorageProvider(files);
    await p.put("org/a/files/1.txt", Buffer.from("1"));
    await p.put("org/a/users/u/sig.png", Buffer.from("2"));
    await p.put("org/ab/files/3.txt", Buffer.from("3"));
    await p.put("org/b/files/4.txt", Buffer.from("4"));
    await p.put("files/senza-prefisso.txt", Buffer.from("5"));
    return { p, files };
  }

  it("listKeys torna solo le chiavi sotto il prefisso (e non quelle di org/ab/)", async () => {
    const { p } = await seeded();

    expect((await collect(p.listKeys("org/a/"))).sort()).toEqual([
      "org/a/files/1.txt",
      "org/a/users/u/sig.png",
    ]);
    expect(await collect(p.listKeys("org/nessuna/"))).toEqual([]);
    expect(await collect(p.listKeys("platform/erasures/"))).toEqual([]);
  });

  it("deleteMany toglie i file e le cartelle vuote, la seconda chiamata non fallisce", async () => {
    const { p, files } = await seeded();
    const keys = await collect(p.listKeys("org/a/"));

    expect(await p.deleteMany(keys)).toEqual({ deleted: 2 });
    expect(await p.deleteMany(keys)).toEqual({ deleted: 2 });

    expect(await readdir(path.join(files, "org"))).toEqual(["ab", "b"]);
    expect(await collect(p.listKeys("org/a/"))).toEqual([]);
    expect(await p.get("org/b/files/4.txt")).toEqual(Buffer.from("4"));
    expect(await p.get("files/senza-prefisso.txt")).toEqual(Buffer.from("5"));
  });

  it("deleteMany rifiuta una chiave che esce dalla radice, senza toccare le altre", async () => {
    const { p } = await seeded();

    await expect(p.deleteMany(["org/b/files/4.txt", "../fuori"])).rejects.toThrow(/Chiave di storage non valida/);
    expect(await p.get("org/b/files/4.txt")).toEqual(Buffer.from("4"));
  });

  it.each(BAD_PREFIXES)("listKeys rifiuta il prefisso %j", async (prefix) => {
    const p = new LocalFileStorageProvider(path.join(root, "guardia"));

    await expect(collect(p.listKeys(prefix))).rejects.toThrow(/Prefisso di storage non ammesso/);
  });
});

describe("S3StorageProvider, elenco e cancellazione (client mockato)", () => {
  function provider() {
    const p = s3Provider("http://127.0.0.1:1");
    const send = vi.fn();
    (p as unknown as { client: { send: typeof send } }).client = { send };
    return { p, send };
  }

  it("listKeys pagina col token di continuazione", async () => {
    const { p, send } = provider();
    send
      .mockResolvedValueOnce({ Contents: [{ Key: "org/a/1" }, { Key: "org/a/2" }], IsTruncated: true, NextContinuationToken: "t1" })
      .mockResolvedValueOnce({ Contents: [{ Key: "org/a/3" }], IsTruncated: false });

    expect(await collect(p.listKeys("org/a/"))).toEqual(["org/a/1", "org/a/2", "org/a/3"]);

    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0][0].input).toMatchObject({ Bucket: "hub-test", Prefix: "org/a/" });
    expect(send.mock.calls[0][0].input.ContinuationToken).toBeUndefined();
    expect(send.mock.calls[1][0].input.ContinuationToken).toBe("t1");
  });

  it.each(BAD_PREFIXES)("listKeys rifiuta il prefisso %j prima di chiamare S3", async (prefix) => {
    const { p, send } = provider();

    await expect(collect(p.listKeys(prefix))).rejects.toThrow(/Prefisso di storage non ammesso/);
    expect(send).not.toHaveBeenCalled();
  });

  it("deleteMany cancella a blocchi da 1000", async () => {
    const { p, send } = provider();
    send.mockResolvedValue({});
    const keys = Array.from({ length: 2500 }, (_, i) => `org/a/${i}`);

    expect(await p.deleteMany(keys)).toEqual({ deleted: 2500 });

    expect(send).toHaveBeenCalledTimes(3);
    const sizes = send.mock.calls.map((c) => c[0].input.Delete.Objects.length);
    expect(sizes).toEqual([1000, 1000, 500]);
    expect(send.mock.calls[0][0].input.Delete.Quiet).toBe(true);
  });

  it("deleteMany: una chiave assente non e' un errore, un errore per chiave si riporta", async () => {
    const { p, send } = provider();
    vi.spyOn(console, "error").mockImplementation(() => {});
    send.mockResolvedValueOnce({ Errors: [{ Key: "org/a/1", Code: "NoSuchKey" }] });
    expect(await p.deleteMany(["org/a/1", "org/a/2"])).toEqual({ deleted: 1 });

    send.mockResolvedValueOnce({ Errors: [{ Key: "org/a/1", Code: "AccessDenied" }] });
    await expect(p.deleteMany(["org/a/1", "org/a/2"])).rejects.toBeInstanceOf(StorageUnavailableError);
  });

  it("deleteMany senza chiavi non chiama S3", async () => {
    const { p, send } = provider();

    expect(await p.deleteMany([])).toEqual({ deleted: 0 });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("S3StorageProvider, caricamento a parti (client mockato)", () => {
  const send = vi.fn();
  function provider(): S3StorageProvider {
    const p = s3Provider("http://127.0.0.1:1");
    (p as unknown as { client: { send: typeof send } }).client = { send };
    return p;
  }
  afterEach(() => {
    send.mockReset();
    vi.restoreAllMocks();
  });

  it("createMultipart manda il comando e restituisce l'UploadId", async () => {
    send.mockResolvedValue({ UploadId: "u1" });
    expect(await provider().createMultipart("org/o/a.zip", "application/zip")).toEqual({ uploadId: "u1" });
    expect(send.mock.calls[0][0].constructor.name).toBe("CreateMultipartUploadCommand");
    expect(send.mock.calls[0][0].input).toEqual({ Bucket: "hub-test", Key: "org/o/a.zip", ContentType: "application/zip" });
  });

  it("presignPart firma UploadPart con la scadenza data", async () => {
    const res = await s3Provider("http://127.0.0.1:1").presignPart("org/o/a.zip", "u1", 3, 600);
    const url = new URL(res!.url);
    expect(url.searchParams.get("partNumber")).toBe("3");
    expect(url.searchParams.get("uploadId")).toBe("u1");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("600");
  });

  it("presignPart con la dimensione firma il Content-Length", async () => {
    const res = await s3Provider("http://127.0.0.1:1").presignPart("org/o/a.zip", "u1", 3, 600, 1234);
    const url = new URL(res!.url);
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toContain("content-length");
  });

  it("completeMultipart ordina le parti e restituisce la dimensione", async () => {
    send.mockResolvedValueOnce({}).mockResolvedValueOnce({ ContentLength: 42 });
    const res = await provider().completeMultipart("k", "u1", [
      { partNumber: 2, etag: "b" },
      { partNumber: 1, etag: "a" },
    ]);
    expect(res).toEqual({ size: 42 });
    expect(send.mock.calls[0][0].input.MultipartUpload.Parts).toEqual([
      { PartNumber: 1, ETag: "a" },
      { PartNumber: 2, ETag: "b" },
    ]);
  });

  it("completeMultipart rifiuta numeri doppi o mancanti", async () => {
    const p = provider();
    await expect(p.completeMultipart("k", "u", [{ partNumber: 1, etag: "a" }, { partNumber: 1, etag: "b" }])).rejects.toThrow();
    await expect(p.completeMultipart("k", "u", [{ partNumber: 1, etag: "a" }, { partNumber: 3, etag: "b" }])).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });

  it("un errore di rete diventa StorageUnavailableError", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    send.mockRejectedValue(new Error("rete giu'"));
    await expect(provider().createMultipart("k", "x/y")).rejects.toBeInstanceOf(StorageUnavailableError);
    await expect(provider().completeMultipart("k", "u", [{ partNumber: 1, etag: "a" }])).rejects.toBeInstanceOf(StorageUnavailableError);
  });

  it("abortMultipart non fallisce se l'upload non esiste", async () => {
    send.mockRejectedValue(Object.assign(new Error("x"), { name: "NoSuchUpload" }));
    await expect(provider().abortMultipart("k", "u")).resolves.toBeUndefined();
  });
});
