"use client";

import { useRef, useState } from "react";
import { Check, Loader2, Upload, X } from "lucide-react";
import { FileDropZone } from "@/app/dashboard/_components/file-drop-zone";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatBytes, formatSize } from "@/lib/format-size";
import {
  createSubmissionAction,
  finalizeSubmissionAction,
  type ShareFinalizeState,
  type ShareSubmissionState,
} from "./actions";
import {
  selectUploadFiles,
  UPLOAD_ACCEPT,
  type RejectedFile,
} from "./share-upload-files";
import { TONE_TEXT_CLASS } from "@/lib/status-badge";
import { cn } from "@/lib/utils";
import { FileTypeIcon } from "@/components/file-type-icon";

const EMPTY_SUBMISSION: ShareSubmissionState = {};
const EMPTY_FINALIZE: ShareFinalizeState = {};

const GENERICO = "Caricamento non riuscito. Riprova.";

type ItemStatus = "pending" | "uploading" | "done" | "error";

interface Item {
  id: number;
  file: File;
  status: ItemStatus;
  /** 0-100: byte davvero spediti, non una stima. */
  progress: number;
  error?: string;
}

/**
 * Messaggio da mostrare per una risposta non riuscita della route di upload.
 * L'envelope è quello standard dell'API (`{ error: { code, message } }`) e i
 * messaggi che contiene sono già scritti per essere letti da un esterno; se il
 * corpo non è JSON (proxy, connessione caduta a metà) si ripiega sullo status.
 */
function messaggioDiErrore(raw: string, status: number): string {
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: unknown } } | null;
    const message = parsed?.error?.message;
    if (typeof message === "string" && message.length > 0) return message;
  } catch {
    // Corpo non JSON: resta il messaggio generico qui sotto.
  }
  if (status === 413) return "File troppo grande";
  if (status === 429) return "Troppe richieste. Riprova più tardi.";
  return GENERICO;
}

/**
 * Carica UN file nell'invio aperto. XMLHttpRequest e non `fetch` per una
 * ragione sola: `fetch` non espone l'avanzamento dell'upload, e su una
 * connessione lenta un file da decine di MB significherebbe minuti di attesa
 * senza nessun segnale che stia succedendo qualcosa.
 */
function uploadFile(
  token: string,
  submissionId: string,
  file: File,
  onProgress: (progress: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const body = new FormData();
    body.set("submissionId", submissionId);
    body.set("file", file);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/s/${encodeURIComponent(token)}/upload`);
    xhr.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    });
    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
        return;
      }
      reject(new Error(messaggioDiErrore(xhr.responseText, xhr.status)));
    });
    xhr.addEventListener("error", () => {
      reject(new Error("Connessione interrotta durante il caricamento"));
    });
    xhr.addEventListener("abort", () => {
      reject(new Error("Caricamento annullato"));
    });
    xhr.send(body);
  });
}

/**
 * Modulo di invio file di una condivisione di tipo "richiesta". Si vede SOLO
 * dopo lo sblocco, ma non è la pagina a decidere: ogni passo (apertura
 * dell'invio, ogni file, chiusura) ripresenta il cookie firmato e viene
 * ri-validato dal service.
 *
 * Il flusso è in tre tempi perché 10 file da 50MB non stanno nel corpo di una
 * server action: si apre l'invio (action) → si caricano i file UNO alla volta
 * sulla route dedicata → si chiude l'invio (action). Solo la chiusura fa
 * comparire i file nell'inbox interna e manda la notifica, quindi un invio
 * abbandonato a metà non disturba nessuno (la pulizia delle bozze lo porta via).
 *
 * I file vanno in SEQUENZA, non in parallelo: un esterno con l'adsl che spara
 * 10 upload insieme li fa rallentare tutti, e le barre di avanzamento
 * diventerebbero illeggibili.
 */
export function ShareUploadForm({
  token,
  maxFiles,
  maxUploadBytes,
}: {
  token: string;
  /** `MAX_SUBMISSION_FILES` del service, passato dal server. */
  maxFiles: number;
  /** `MAX_UPLOAD_BYTES` del server: qui non si legge `process.env`. */
  maxUploadBytes: number;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [rejected, setRejected] = useState<RejectedFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [submissionId, setSubmissionId] = useState<string | null>(null);
  const [done, setDone] = useState<{ message: string; fileCount: number } | null>(
    null,
  );

  const inputRef = useRef<HTMLInputElement>(null);
  const nextId = useRef(0);

  const caricati = items.filter((item) => item.status === "done");
  const falliti = items.filter((item) => item.status === "error");

  function patch(id: number, changes: Partial<Item>) {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...changes } : item)),
    );
  }

  function addFiles(incoming: File[]) {
    const esito = selectUploadFiles(
      items.map((item) => item.file),
      incoming,
      { maxFiles, maxBytes: maxUploadBytes },
    );
    // Gli scarti sostituiscono quelli della scelta precedente: si riferiscono
    // a questa, e tenerli accumulati farebbe leggere errori già risolti.
    setRejected(esito.rejected);
    if (esito.accepted.length === 0) return;
    setError(null);
    setItems((prev) => [
      ...prev,
      ...esito.accepted.map((file) => ({
        id: nextId.current++,
        file,
        status: "pending" as const,
        progress: 0,
      })),
    ]);
  }

  function handleInput(event: React.ChangeEvent<HTMLInputElement>) {
    // Materializza l'array PRIMA di azzerare il value: su Chromium azzerarlo
    // svuota la FileList viva a cui punta `event.target.files`.
    const files = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = "";
    if (files.length > 0) addFiles(files);
  }

  function remove(id: number) {
    setItems((prev) => prev.filter((item) => item.id !== id));
    setRejected([]);
  }

  /** Chiude l'invio. `fallback` è il conteggio locale, se il server non lo dà. */
  async function finalize(id: string, fallback: number) {
    const body = new FormData();
    body.set("token", token);
    body.set("submissionId", id);
    const closed = await finalizeSubmissionAction(EMPTY_FINALIZE, body);
    if (closed.error) {
      setError(closed.error);
      return;
    }
    setDone({
      message: closed.success ?? "File inviati, grazie!",
      fileCount: closed.fileCount ?? fallback,
    });
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // `currentTarget` va letto SUBITO: dopo il primo `await` React l'ha già
    // azzerato.
    const formData = new FormData(event.currentTarget);
    if (items.length === 0) {
      setError("Aggiungi almeno un file da inviare.");
      return;
    }

    setSending(true);
    setError(null);
    try {
      // L'invio si apre una volta sola: al secondo giro (riprova sui file non
      // riusciti) si riusa quello di prima, che è anche l'unico modo di non
      // lasciare in giro bozze a ogni tentativo.
      let id = submissionId;
      if (!id) {
        formData.set("token", token);
        const created = await createSubmissionAction(EMPTY_SUBMISSION, formData);
        if (!created.submissionId) {
          setError(created.error ?? "Invio non riuscito. Riprova.");
          return;
        }
        id = created.submissionId;
        setSubmissionId(id);
      }

      const coda = items.filter((item) => item.status !== "done");
      let inviati = items.length - coda.length;
      for (const item of coda) {
        patch(item.id, { status: "uploading", progress: 0, error: undefined });
        try {
          await uploadFile(token, id, item.file, (progress) =>
            patch(item.id, { progress }),
          );
          patch(item.id, { status: "done", progress: 100 });
          inviati += 1;
        } catch (err) {
          // Un file che non passa (tipo non consentito, contenuto che non
          // corrisponde, rete caduta) non ferma gli altri: l'errore resta
          // accanto al suo file e la coda prosegue.
          patch(item.id, {
            status: "error",
            error: err instanceof Error ? err.message : GENERICO,
          });
        }
      }

      // Si chiude solo se è arrivato TUTTO. Con qualche file rimasto indietro
      // decide chi sta caricando: riprovare, toglierlo, o inviare lo stesso.
      // (A zero file il service rifiuterebbe comunque la chiusura.)
      if (inviati === items.length) await finalize(id, inviati);
    } finally {
      setSending(false);
    }
  }

  async function finalizeAnyway() {
    if (!submissionId) return;
    setSending(true);
    setError(null);
    try {
      await finalize(submissionId, caricati.length);
    } finally {
      setSending(false);
    }
  }

  if (done) {
    return (
      <div className="space-y-4 text-center">
        <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary/10">
          <Check className="size-6 text-primary" />
        </div>
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">{done.message}</h2>
          <p className="text-sm text-muted-foreground">
            {done.fileCount === 1
              ? "Il file è arrivato"
              : `${done.fileCount} file sono arrivati`}{" "}
            a chi ti ha mandato questo link. Non serve fare altro.
          </p>
        </div>
      </div>
    );
  }

  // Nome e messaggio sono già partiti con l'apertura dell'invio: modificarli
  // dopo non cambierebbe nulla, quindi restano bloccati invece di illudere.
  const datiBloccati = sending || submissionId !== null;

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="space-y-2">
        <Label htmlFor="uploader-name">Il tuo nome</Label>
        <Input
          id="uploader-name"
          name="uploaderName"
          maxLength={120}
          autoComplete="name"
          required
          disabled={datiBloccati}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="uploader-message">
          Messaggio{" "}
          <span className="font-normal text-muted-foreground">(facoltativo)</span>
        </Label>
        <Textarea
          id="uploader-message"
          name="message"
          rows={3}
          maxLength={2000}
          placeholder="Due righe su cosa stai inviando"
          disabled={datiBloccati}
        />
      </div>

      <FileDropZone onDrop={addFiles} disabled={sending}>
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={sending}
            className="flex w-full flex-col items-center gap-1 rounded-xl border border-dashed px-3 py-6 text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:bg-muted/50 hover:text-foreground disabled:opacity-60"
          >
            <Upload className="size-5" />
            <span>
              Trascina qui i file o{" "}
              <span className="font-medium underline">sfoglia</span>
            </span>
            <span className="text-xs">
              Massimo {maxFiles} file, {formatBytes(maxUploadBytes)} ciascuno
            </span>
          </button>
          {/* Senza `name`: i byte non passano dal form della server action. */}
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={UPLOAD_ACCEPT}
            className="hidden"
            onChange={handleInput}
          />

          {items.length > 0 ? (
            <ul className="space-y-2">
              {items.map((item) => (
                <li key={item.id} className="rounded-xl border p-3">
                  <div className="flex items-center gap-3">
                    {item.status === "uploading" ? (
                      <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
                    ) : item.status === "done" ? (
                      <Check className={cn("size-4 shrink-0", TONE_TEXT_CLASS.success)} />
                    ) : (
                      <FileTypeIcon
                        mime={item.file.type}
                        className={
                          item.status === "error"
                            ? "size-4 shrink-0 text-destructive"
                            : "size-4 shrink-0 text-muted-foreground"
                        }
                      />
                    )}
                    <span className="min-w-0 flex-1">
                      <span
                        className="block truncate text-sm font-medium"
                        title={item.file.name}
                      >
                        {item.file.name}
                      </span>
                      <span className="block text-xs text-muted-foreground tabular-nums">
                        {formatSize(item.file.size)}
                        {item.status === "done" ? " · inviato" : null}
                      </span>
                    </span>
                    {item.status === "uploading" ? (
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {item.progress}%
                      </span>
                    ) : item.status !== "done" && !sending ? (
                      <button
                        type="button"
                        onClick={() => remove(item.id)}
                        aria-label={`Togli ${item.file.name}`}
                        className="text-muted-foreground transition-colors hover:text-destructive"
                      >
                        <X className="size-4" />
                      </button>
                    ) : null}
                  </div>

                  {item.status === "uploading" ? (
                    <div
                      role="progressbar"
                      aria-valuenow={item.progress}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={`Caricamento di ${item.file.name}`}
                      className="mt-2 h-1 w-full overflow-hidden rounded-full bg-muted"
                    >
                      <div
                        className="h-full bg-primary transition-[width] duration-150"
                        style={{ width: `${item.progress}%` }}
                      />
                    </div>
                  ) : null}

                  {item.error ? (
                    <p className="mt-2 text-xs text-destructive">{item.error}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}

          {rejected.length > 0 ? (
            <ul className="space-y-1">
              {rejected.map((scarto, index) => (
                <li
                  key={`${scarto.name}-${index}`}
                  className="text-xs text-destructive"
                >
                  <span className="font-medium">{scarto.name}</span>: {scarto.reason}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </FileDropZone>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {!sending && falliti.length > 0 ? (
        <p className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">
          {falliti.length === 1
            ? "Un file non è stato caricato."
            : `${falliti.length} file non sono stati caricati.`}{" "}
          {caricati.length > 0
            ? "Puoi riprovare, toglierli dalla lista, oppure inviare solo quelli già caricati."
            : "Controlla i messaggi qui sopra e riprova."}
        </p>
      ) : null}

      <div className="space-y-2">
        <Button
          type="submit"
          className="h-11 w-full"
          disabled={sending || items.length === 0}
        >
          {sending ? (
            <>
              <Loader2 className="mr-1.5 size-4 animate-spin" />
              Invio in corso…
            </>
          ) : falliti.length > 0 ? (
            "Riprova i file non riusciti"
          ) : (
            "Invia i file"
          )}
        </Button>

        {!sending && falliti.length > 0 && caricati.length > 0 ? (
          <Button
            type="button"
            variant="outline"
            className="h-11 w-full"
            onClick={finalizeAnyway}
          >
            Invia solo i {caricati.length} file caricati
          </Button>
        ) : null}
      </div>
    </form>
  );
}
