/**
 * Object storage finto, in memoria, per la suite E2E.
 *
 * `createStorageProvider()` parla solo S3 (vedi src/lib/storage/index.ts) e in
 * sviluppo non c'è un bucket: senza questo processo il flusso "Genera versione"
 * si fermerebbe alla prima `put` e il PDF non esisterebbe. Qui bastano le tre
 * operazioni che l'app usa davvero - PUT, GET, DELETE, il caricamento a parti e il CORS in path-style
 * (`/<bucket>/<chiave>`) - e la firma della richiesta non viene verificata: è
 * un doppio di prova su 127.0.0.1, non un servizio.
 *
 * In memoria di proposito: ogni esecuzione della suite genera le proprie
 * versioni, e i byte di quella precedente non servono più.
 *
 * Avviato da `playwright.config.ts` insieme all'app e al sidecar PDF. Lo usa
 * anche src/lib/storage/storage.test.ts, in processo e su una porta libera, per
 * far passare a S3StorageProvider la stessa specifica del provider locale.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { pathToFileURL } from "node:url";

type Objects = Map<string, { body: Buffer; contentType: string }>;
/** Caricamenti a parti in corso: UploadId -> chiave e parti ricevute. */
type Uploads = Map<string, { key: string; contentType: string; parts: Map<number, Buffer> }>;

function readBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

/**
 * Chiave dell'oggetto dalla URL path-style: il primo segmento è il bucket.
 * `null` per la radice, che serve da healthcheck a Playwright.
 */
function objectKey(url: string): string | null {
  const pathname = decodeURIComponent(new URL(url, "http://stub").pathname).replace(
    /^\/+/,
    "",
  );
  const separator = pathname.indexOf("/");
  if (separator < 0) return null;
  const key = pathname.slice(separator + 1);
  return key || null;
}

/** Errore nel dialetto di S3: il client lo traduce in `NoSuchKey`. */
function sendNoSuchKey(response: ServerResponse): void {
  const body =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    "<Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message></Error>";
  response.writeHead(404, {
    "Content-Type": "application/xml",
    "Content-Length": Buffer.byteLength(body),
  });
  response.end(body);
}

function sendXml(response: ServerResponse, status: number, body: string): void {
  response.writeHead(status, { "Content-Type": "application/xml", "Content-Length": Buffer.byteLength(body) });
  response.end(body);
}

function sendError(response: ServerResponse, status: number, code: string): void {
  sendXml(
    response,
    status,
    `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${code}</Message></Error>`,
  );
}

/** Intestazioni CORS: il browser carica le parti da un'altra origine e legge l'ETag. */
function corsHeaders(request: IncomingMessage): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": String(request.headers.origin ?? "*"),
    "Access-Control-Expose-Headers": "ETag",
  };
}

async function handle(
  objects: Objects,
  uploads: Uploads,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const key = objectKey(request.url ?? "/");
  const query = new URL(request.url ?? "/", "http://stub").searchParams;

  // Preflight CORS: vale per qualsiasi percorso.
  if (request.method === "OPTIONS") {
    response.writeHead(200, {
      ...corsHeaders(request),
      "Access-Control-Allow-Methods": "GET, PUT, POST, DELETE, HEAD",
      "Access-Control-Allow-Headers": "*",
      "Access-Control-Max-Age": "600",
      "Content-Length": 0,
    });
    response.end();
    return;
  }

  // ListObjectsV2 (la cancellazione dell'azienda elenca `org/<id>/`): una sola pagina, senza continuazione.
  if (!key && request.method === "GET" && query.get("list-type") === "2") {
    const prefix = query.get("prefix") ?? "";
    const keys = [...objects.keys()].filter((k) => k.startsWith(prefix));
    const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const body =
      '<?xml version="1.0" encoding="UTF-8"?><ListBucketResult>' +
      `<Name>bucket</Name><Prefix>${escape(prefix)}</Prefix><KeyCount>${keys.length}</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>false</IsTruncated>` +
      keys.map((k) => `<Contents><Key>${escape(k)}</Key></Contents>`).join("") +
      "</ListBucketResult>";
    response.writeHead(200, { "Content-Type": "application/xml", "Content-Length": Buffer.byteLength(body) });
    response.end(body);
    return;
  }

  // DeleteObjects: le chiavi stanno nel corpo XML; risposta vuota (modalita' quieta).
  if (!key && request.method === "POST" && query.has("delete")) {
    const xml = (await readBody(request)).toString("utf8");
    for (const m of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) {
      objects.delete(m[1]!.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&"));
    }
    const body = '<?xml version="1.0" encoding="UTF-8"?><DeleteResult></DeleteResult>';
    response.writeHead(200, { "Content-Type": "application/xml", "Content-Length": Buffer.byteLength(body) });
    response.end(body);
    return;
  }

  if (!key) {
    response.writeHead(200, { "Content-Type": "text/plain" });
    response.end("s3 stub e2e");
    return;
  }

  // CreateMultipartUpload
  if (request.method === "POST" && query.has("uploads")) {
    const uploadId = randomUUID();
    uploads.set(uploadId, {
      key,
      contentType: String(request.headers["content-type"] ?? "application/octet-stream"),
      parts: new Map(),
    });
    sendXml(
      response,
      200,
      '<?xml version="1.0" encoding="UTF-8"?><InitiateMultipartUploadResult>' +
        `<Bucket>bucket</Bucket><Key>${key.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</Key><UploadId>${uploadId}</UploadId>` +
        "</InitiateMultipartUploadResult>",
    );
    return;
  }

  // CompleteMultipartUpload: concatena le parti nell'ordine elencato.
  if (request.method === "POST" && query.has("uploadId")) {
    const upload = uploads.get(query.get("uploadId")!);
    const xml = (await readBody(request)).toString("utf8");
    if (!upload || upload.key !== key) return sendError(response, 404, "NoSuchUpload");
    const chunks: Buffer[] = [];
    for (const m of xml.matchAll(/<Part>([\s\S]*?)<\/Part>/g)) {
      const number = Number(/<PartNumber>(\d+)<\/PartNumber>/.exec(m[1]!)?.[1]);
      const etag = /<ETag>([^<]*)<\/ETag>/.exec(m[1]!)?.[1]?.replace(/&quot;|&#34;/g, '"');
      const part = upload.parts.get(number);
      const actual = part ? `"${createHash("md5").update(part).digest("hex")}"` : null;
      if (!part || (etag !== undefined && etag !== actual)) return sendError(response, 400, "InvalidPart");
      chunks.push(part);
    }
    if (chunks.length === 0) return sendError(response, 400, "MalformedXML");
    objects.set(key, { body: Buffer.concat(chunks), contentType: upload.contentType });
    uploads.delete(query.get("uploadId")!);
    sendXml(
      response,
      200,
      '<?xml version="1.0" encoding="UTF-8"?><CompleteMultipartUploadResult>' +
        `<Bucket>bucket</Bucket><Key>${key.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</Key>` +
        "</CompleteMultipartUploadResult>",
    );
    return;
  }

  // UploadPart
  if (request.method === "PUT" && query.has("partNumber") && query.has("uploadId")) {
    const upload = uploads.get(query.get("uploadId")!);
    const body = await readBody(request);
    if (!upload || upload.key !== key) return sendError(response, 404, "NoSuchUpload");
    upload.parts.set(Number(query.get("partNumber")), body);
    response.writeHead(200, {
      ...corsHeaders(request),
      ETag: `"${createHash("md5").update(body).digest("hex")}"`,
      "Content-Length": 0,
    });
    response.end();
    return;
  }

  if (request.method === "PUT") {
    const body = await readBody(request);
    objects.set(key, {
      body,
      contentType: String(request.headers["content-type"] ?? "application/octet-stream"),
    });
    response.writeHead(200, {
      ETag: `"${createHash("md5").update(body).digest("hex")}"`,
      "Content-Length": 0,
    });
    response.end();
    return;
  }

  if (request.method === "GET" || request.method === "HEAD") {
    const object = objects.get(key);
    if (!object) {
      sendNoSuchKey(response);
      return;
    }
    response.writeHead(200, {
      "Content-Type": object.contentType,
      "Content-Length": object.body.length,
    });
    response.end(request.method === "HEAD" ? undefined : object.body);
    return;
  }

  // AbortMultipartUpload
  if (request.method === "DELETE" && query.has("uploadId")) {
    if (!uploads.delete(query.get("uploadId")!)) return sendError(response, 404, "NoSuchUpload");
    response.writeHead(204).end();
    return;
  }

  if (request.method === "DELETE") {
    objects.delete(key);
    response.writeHead(204).end();
    return;
  }

  response.writeHead(405).end();
}

/** Un server nuovo, col suo archivio in memoria, non ancora in ascolto. */
export function createS3Stub(): Server {
  const objects: Objects = new Map();
  const uploads: Uploads = new Map();
  return createServer((request, response) => {
    void handle(objects, uploads, request, response).catch((error: unknown) => {
      console.error("[s3-stub] errore:", error);
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });
}

// Lanciato come script (`tsx e2e/s3-stub.ts`), non importato.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.E2E_S3_PORT ?? 4398);
  createS3Stub().listen(port, "127.0.0.1", () => {
    console.log(`[s3-stub] in ascolto su 127.0.0.1:${port}`);
  });
}
