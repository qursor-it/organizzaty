// Caricamento a parti dell'archivio di importazione, lato browser.
// Nessuna ripresa dopo il ricaricamento della pagina: un nuovo tentativo riparte da zero.

const API = "/api/v1/import";
const PARALLEL_PARTS = 2;
const RETRY_WAITS_MS = [1000, 3000, 9000];

export class ImportUploadError extends Error {
  importCode?: string;
  code?: string;
  constructor(message: string, importCode?: string, code?: string) {
    super(message);
    this.name = "ImportUploadError";
    this.importCode = importCode;
    this.code = code;
  }
}

/** Il completamento e' partito: l'esito e' sul server, il client non deve piu' annullare. */
export class ImportCompleteError extends ImportUploadError {
  constructor(message: string, importCode?: string, code?: string) {
    super(message, importCode, code);
    this.name = "ImportCompleteError";
  }
}

export interface UploadOptions {
  onProgress(fraction: number): void;
  /** Chiamata un attimo prima di inviare il completamento: da qui non si annulla piu'. */
  onCompleting?(): void;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  /** Nuovi tentativi per singola parte (oltre al primo). */
  retries?: number;
  sleep?: (ms: number) => Promise<void>;
}

type Fetch = typeof fetch;

async function toError(res: Response, fallback: string): Promise<ImportUploadError> {
  const body = await res.json().catch(() => null);
  const e = body?.error;
  return new ImportUploadError(e?.message ?? fallback, e?.importCode, e?.code);
}

async function postJson<T>(f: Fetch, url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await f(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    credentials: "same-origin",
    signal,
  });
  if (!res.ok) throw await toError(res, "Richiesta non riuscita.");
  return ((await res.json()) as { data: T }).data;
}

async function putPart(
  f: Fetch,
  jobId: string,
  partNumber: number,
  blob: Blob,
  signal?: AbortSignal,
): Promise<string> {
  const target = await postJson<{
    url: string;
    headers?: Record<string, string>;
    method?: string;
  }>(f, `${API}/${jobId}/parts`, { partNumber }, signal);

  const sameOrigin = target.url.startsWith("/");
  const res = await f(target.url, {
    method: target.method ?? "PUT",
    headers: target.headers,
    body: blob,
    // Il PUT verso S3 e' cross-origin: niente cookie.
    credentials: sameOrigin ? "same-origin" : "omit",
    signal,
  });
  if (!res.ok) throw await toError(res, "Caricamento di una parte non riuscito.");

  if (sameOrigin) {
    const json = await res.json().catch(() => null);
    if (!json?.data?.etag) throw new ImportUploadError("Risposta del server non valida.");
    return String(json.data.etag);
  }
  const etag = res.headers.get("ETag");
  if (!etag) throw new ImportUploadError("Risposta del server non valida.");
  return etag;
}

export async function uploadArchive(
  file: File,
  opts: UploadOptions,
): Promise<{ jobId: string }> {
  const f: Fetch = opts.fetchImpl ?? ((...a) => fetch(...a));
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const retries = opts.retries ?? 3;
  const { signal } = opts;

  const start = await postJson<{ jobId: string; partSize: number; parts: number }>(
    f,
    API,
    { size: file.size, fileName: file.name },
    signal,
  );
  const { jobId, partSize, parts } = start;

  const abortJob = async () => {
    try {
      await f(`${API}/${jobId}/abort`, { method: "POST", credentials: "same-origin" });
    } catch {
      // best effort
    }
  };

  const etags: { partNumber: number; etag: string }[] = [];
  let doneBytes = 0;
  let next = 1;
  let failure: unknown = null;

  const uploadOne = async (n: number) => {
    const blob = file.slice((n - 1) * partSize, Math.min(n * partSize, file.size));
    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted) throw new ImportUploadError("Caricamento annullato.");
      try {
        const etag = await putPart(f, jobId, n, blob, signal);
        etags.push({ partNumber: n, etag });
        doneBytes += blob.size;
        opts.onProgress(file.size > 0 ? doneBytes / file.size : 1);
        return;
      } catch (err) {
        if (signal?.aborted || attempt >= retries) throw err;
        await sleep(RETRY_WAITS_MS[Math.min(attempt, RETRY_WAITS_MS.length - 1)]);
      }
    }
  };

  const worker = async () => {
    while (failure === null && next <= parts) {
      const n = next++;
      try {
        await uploadOne(n);
      } catch (err) {
        failure = failure ?? err;
        return;
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(PARALLEL_PARTS, parts) }, worker));

  if (failure === null && signal?.aborted) failure = new ImportUploadError("Caricamento annullato.");
  if (failure === null) {
    etags.sort((a, b) => a.partNumber - b.partNumber);
    opts.onCompleting?.();
    try {
      // Senza segnale e mai abort dopo l'invio: il server potrebbe aver gia' completato (o il proxy aver
      // dato un 504), e annullare un job in corso lo romperebbe. L'esito si rilegge dallo stato del job.
      await postJson(f, `${API}/${jobId}/complete`, { parts: etags });
      opts.onProgress(1);
      return { jobId };
    } catch (err) {
      if (err instanceof ImportUploadError) throw new ImportCompleteError(err.message, err.importCode, err.code);
      throw new ImportCompleteError("Non ho avuto conferma dal server: controllo lo stato dell'importazione.");
    }
  }
  await abortJob();
  if (failure instanceof ImportUploadError) throw failure;
  throw new ImportUploadError(
    failure instanceof Error ? failure.message : "Caricamento non riuscito.",
  );
}
