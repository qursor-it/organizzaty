"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import dynamic from "next/dynamic";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import * as Y from "yjs";
import {
  CANVAS_ELEMENTS_KEY,
  CANVAS_FILES_KEY,
  applyElementsToMap,
  elementsFromDoc,
  isCanvasFileRef,
  parseScene,
  type CanvasFileRef,
} from "@/lib/collab/canvas";
import { cn } from "@/lib/utils";
import {
  useCollabSession,
  useEditingAwareness,
  ConnectingPlaceholder,
  type CollabSession,
} from "@/components/editor/collab-session";
import { EditorPresenceCluster } from "@/components/editor/collab-presence";
import { CollabSyncLabel } from "@/components/editor/collab-sync-label";

/** Nome storico: l'etichetta vale per ogni editor collaborativo a tutto schermo. */
export const CanvasSyncLabel = CollabSyncLabel;

type ExcalidrawImperativeAPI = Parameters<
  NonNullable<ComponentProps<typeof ExcalidrawLazy>["excalidrawAPI"]>
>[0];

const ExcalidrawLazy = dynamic(
  async () => {
    if (typeof window !== "undefined") {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).EXCALIDRAW_ASSET_PATH = "/";
      // CSS servito da public/ (copiato dal postinstall copy-excalidraw-fonts):
      // l'export "./index.css" del pacchetto ha solo condizioni
      // development/production e Turbopack non lo risolve come import.
      if (!document.querySelector('link[data-excalidraw-css]')) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = "/excalidraw.css";
        link.setAttribute("data-excalidraw-css", "");
        document.head.appendChild(link);
      }
    }
    const mod = await import("@excalidraw/excalidraw");
    return { default: mod.Excalidraw };
  },
  { ssr: false },
);

export interface CanvasCollabEditorProps {
  docName: string;
  editable?: boolean;
  className?: string;
  fallbackValue?: string;
}

/* ── Immagini: binari nello storage allegati, nel doc solo fileId→attachmentId ── */

/** Sottoinsieme della whitelist allegati sensato per il canvas. */
const CANVAS_IMAGE_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

/** Forma minima di BinaryFileData di Excalidraw usata qui. */
interface ExcalidrawFile {
  dataURL: string;
  mimeType: string;
}

/* ── Presenza sul canvas: puntatori e selezioni degli altri utenti ── */

/** Stato locale pubblicato nel campo awareness "canvas". */
interface CanvasPointerState {
  pointer?: { x: number; y: number; tool: "pointer" | "laser" };
  button?: "down" | "up";
  /** Id degli elementi selezionati (array compatto; Excalidraw vuole un record). */
  selection?: string[];
}

/** Forma degli stati awareness remoti letti per i collaboratori. */
interface CanvasAwarenessState {
  user?: { name: string; color: string };
  canvas?: CanvasPointerState;
}

/** Throttle di invio del puntatore: ogni movimento del mouse genererebbe un
 * messaggio awareness sul WS — 20 update/s bastano per un cursore fluido. */
const POINTER_PUBLISH_MS = 50;

/* ── Librerie bundlate (pannello library) ── */

/** File .excalidrawlib serviti da public/ — formato v1 ({ library: [[el]] }). */
const BUNDLED_LIBRARY_URLS = [
  "/libraries/sticky-notes.excalidrawlib",
  "/libraries/software-architecture.excalidrawlib",
];

// Cache modulo: un solo fetch+merge per sessione di pagina, condiviso tra i
// canvas montati. Un errore di rete non viene cacheato (retry al mount dopo).
let bundledLibraryPromise: Promise<Blob | null> | null = null;
function fetchBundledLibraries(): Promise<Blob | null> {
  bundledLibraryPromise ??= Promise.all(
    BUNDLED_LIBRARY_URLS.map(async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} su ${url}`);
      return (await res.json()) as { library?: unknown[] };
    }),
  )
    .then((libs) => {
      // Merge dei soli file v1 (i due bundlati lo sono): un unico envelope,
      // passato come Blob a updateLibrary che lo parsa/normalizza da sé.
      const library = libs.flatMap((lib) => lib.library ?? []);
      return new Blob(
        [JSON.stringify({ type: "excalidrawlib", version: 1, library })],
        { type: "application/json" },
      );
    })
    .catch((error) => {
      console.error("[canvas] caricamento librerie fallito:", error);
      bundledLibraryPromise = null;
      return null;
    });
  return bundledLibraryPromise;
}

// Cache modulo: lo stato dello storage non cambia durante la sessione di
// pagina — una sola fetch, condivisa tra tutti i canvas montati. Un errore
// di rete non viene cacheato (si ritenta al prossimo mount).
let storageReadyPromise: Promise<boolean> | null = null;
function fetchStorageReady(): Promise<boolean> {
  storageReadyPromise ??= fetch("/api/v1/attachments/status")
    .then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { data?: { ready?: boolean } };
      return body.data?.ready === true;
    })
    .catch(() => {
      storageReadyPromise = null;
      return false;
    });
  return storageReadyPromise;
}

/** True quando lo storage allegati è configurato e utilizzabile (vedi
 * /api/v1/attachments/status). False finché non è confermato: il tool
 * immagini compare solo a verifica avvenuta. */
function useStorageReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    void fetchStorageReady().then((v) => {
      if (alive) setReady(v);
    });
    return () => {
      alive = false;
    };
  }, []);
  return ready;
}

/**
 * dataURL → Blob senza `fetch`: la CSP (`connect-src 'self'`) non ammette gli
 * URL data:, e un `fetch(dataURL)` fallirebbe sempre.
 */
function dataUrlToBlob(dataURL: string): Blob {
  const comma = dataURL.indexOf(",");
  const header = dataURL.slice(0, comma);
  const payload = dataURL.slice(comma + 1);
  const mimeType = /^data:([^;,]+)/.exec(header)?.[1] ?? "application/octet-stream";
  const bytes = header.endsWith(";base64")
    ? Uint8Array.from(atob(payload), (c) => c.charCodeAt(0))
    : new TextEncoder().encode(decodeURIComponent(payload));
  return new Blob([bytes], { type: mimeType });
}

async function uploadCanvasFile(
  noteId: string,
  fileId: string,
  file: ExcalidrawFile,
): Promise<CanvasFileRef> {
  const blob = dataUrlToBlob(file.dataURL);
  const ext = file.mimeType.split("/")[1] ?? "bin";
  const fd = new FormData();
  fd.set("entityType", "note");
  fd.set("entityId", noteId);
  fd.set(
    "file",
    new File([blob], `canvas-${fileId.slice(0, 12)}.${ext}`, {
      type: file.mimeType,
    }),
  );
  const res = await fetch("/api/v1/attachments", { method: "POST", body: fd });
  if (!res.ok) throw new Error(`upload fallito (HTTP ${res.status})`);
  const body = (await res.json()) as { data: { id: string } };
  return { attachmentId: body.data.id, mimeType: file.mimeType };
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("read fallita"));
    reader.readAsDataURL(blob);
  });
}

async function loadCanvasFile(
  api: ExcalidrawImperativeAPI,
  fileId: string,
  ref: CanvasFileRef,
): Promise<void> {
  const res = await fetch(`/api/v1/attachments/${ref.attachmentId}/download`);
  if (!res.ok) throw new Error(`download fallito (HTTP ${res.status})`);
  const dataURL = await blobToDataUrl(await res.blob());
  api.addFiles([
    {
      id: fileId,
      dataURL,
      mimeType: ref.mimeType,
      created: Date.now(),
    } as never,
  ]);
}

/**
 * Carica in Excalidraw i binari dei file referenziati (mapping nel doc o nella
 * proiezione), saltando quelli già presenti nella scena (es. chi ha appena
 * caricato l'immagine ha già il dataURL). `loaded` evita fetch duplicate; un
 * fallimento rimuove il marker così un evento successivo ritenta.
 */
function loadMissingFiles(
  api: ExcalidrawImperativeAPI,
  refs: Record<string, CanvasFileRef>,
  loaded: Set<string>,
): void {
  const present = api.getFiles();
  for (const [fileId, ref] of Object.entries(refs)) {
    if (loaded.has(fileId)) continue;
    if (present[fileId]) {
      loaded.add(fileId);
      continue;
    }
    loaded.add(fileId);
    loadCanvasFile(api, fileId, ref).catch((error) => {
      loaded.delete(fileId);
      console.error("[canvas] caricamento immagine fallito:", error);
    });
  }
}

export function useCanvasCollabSession(props: {
  docName: string;
  fallbackValue?: string;
}) {
  const fallbackValueRef = useRef(props.fallbackValue);
  fallbackValueRef.current = props.fallbackValue;

  const onFirstSynced = useCallback((ydoc: Y.Doc) => {
    const map = ydoc.getMap(CANVAS_ELEMENTS_KEY);
    if (map.size > 0) return;
    const seed = parseScene(fallbackValueRef.current);
    if (seed.elements.length > 0) {
      ydoc.transact(() => {
        applyElementsToMap(map, seed.elements);
        const filesMap = ydoc.getMap(CANVAS_FILES_KEY);
        for (const [fileId, ref] of Object.entries(seed.files)) {
          filesMap.set(fileId, ref);
        }
      });
    }
  }, []);

  return useCollabSession({
    docName: props.docName,
    onFirstSynced,
  });
}

export function CanvasCollabEditor(props: CanvasCollabEditorProps) {
  const session = useCanvasCollabSession(props);

  if (session.mode === "fallback") {
    return <CanvasFallback {...props} />;
  }

  if (!session.provider || !session.user) {
    return (
      <ConnectingPlaceholder
        className={cn(
          "rounded-md border border-input bg-transparent",
          props.className,
        )}
      />
    );
  }

  if (session.mode === "loading") {
    return (
      <ConnectingPlaceholder
        className={cn(
          "rounded-md border border-input bg-transparent",
          props.className,
        )}
      />
    );
  }

  return (
    <div className={cn("flex flex-col rounded-md border border-input", props.className)}>
      <div className="flex items-center gap-2 rounded-t-md border-b border-input bg-muted/30 px-2 py-1">
        <EditorPresenceCluster provider={session.provider!} />
        <CanvasSyncLabel session={session} />
      </div>
      <div className="excalidraw-wrapper relative min-h-0 flex-1">
        <CanvasExcalidraw session={session} editable={props.editable} />
      </div>
    </div>
  );
}

export function CanvasExcalidraw({
  session,
  editable = true,
}: {
  session: CollabSession;
  editable?: boolean;
}) {
  const { resolvedTheme } = useTheme();
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const suppressOnChangeRef = useRef(false);
  const editing = useEditingAwareness(session.provider);
  const storageReady = useStorageReady();

  // docName "canvas:<noteId>" (vedi buildDocName nel registro).
  const noteId = session.docName.split(":")[1] ?? "";
  const uploadingRef = useRef(new Set<string>());
  const failedRef = useRef(new Set<string>());
  const loadedRef = useRef(new Set<string>());

  // Identità nell'awareness: alimenta sia l'avatar cluster sia i cursori
  // remoti. Nel richtext la setta TipTap (CollaborationCaret), qui va fatta
  // esplicitamente.
  useEffect(() => {
    const provider = session.provider;
    const user = session.user;
    if (!provider || !user) return;
    provider.setAwarenessField("user", { name: user.name, color: user.color });
  }, [session.provider, session.user]);

  // Stato puntatore/selezione locale, pubblicato con throttle trailing: mai
  // più di un messaggio awareness ogni POINTER_PUBLISH_MS, l'ultimo stato
  // vince (il trailing garantisce che la posizione finale arrivi sempre).
  const pointerStateRef = useRef<CanvasPointerState>({});
  const publishTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPublishRef = useRef(0);

  const publishPointerState = useCallback(() => {
    const send = () => {
      lastPublishRef.current = Date.now();
      session.provider?.setAwarenessField("canvas", pointerStateRef.current);
    };
    const elapsed = Date.now() - lastPublishRef.current;
    if (elapsed >= POINTER_PUBLISH_MS) {
      send();
      return;
    }
    if (publishTimerRef.current === null) {
      publishTimerRef.current = setTimeout(() => {
        publishTimerRef.current = null;
        send();
      }, POINTER_PUBLISH_MS - elapsed);
    }
  }, [session.provider]);

  useEffect(
    () => () => {
      if (publishTimerRef.current) clearTimeout(publishTimerRef.current);
    },
    [],
  );

  const handlePointerUpdate = useCallback(
    (payload: {
      pointer: { x: number; y: number; tool: "pointer" | "laser" };
      button: "down" | "up";
    }) => {
      pointerStateRef.current = {
        ...pointerStateRef.current,
        pointer: payload.pointer,
        button: payload.button,
      };
      publishPointerState();
    },
    [publishPointerState],
  );

  // Rendering dei collaboratori remoti: ad ogni cambio awareness ricostruisce
  // la mappa collaborators di Excalidraw (puntatore + selezione + nome/colore),
  // coalescato a un frame con rAF così una raffica di update produce al
  // massimo un updateScene per frame.
  useEffect(() => {
    if (!api) return;
    const awareness = session.provider?.awareness;
    if (!awareness) return;

    let rafId: number | null = null;
    const apply = () => {
      rafId = null;
      const collaborators = new Map<string, Record<string, unknown>>();
      (awareness.getStates() as Map<number, CanvasAwarenessState>).forEach(
        (state, clientId) => {
          if (clientId === awareness.clientID) return;
          const user = state.user;
          if (!user?.name) return;
          const selectedElementIds: Record<string, true> = {};
          for (const id of state.canvas?.selection ?? []) {
            selectedElementIds[id] = true;
          }
          collaborators.set(String(clientId), {
            username: user.name,
            color: { background: user.color, stroke: user.color },
            pointer: state.canvas?.pointer,
            button: state.canvas?.button,
            selectedElementIds,
          });
        },
      );
      api.updateScene({ collaborators } as never);
    };
    const schedule = () => {
      if (rafId === null) rafId = requestAnimationFrame(apply);
    };

    apply();
    awareness.on("change", schedule);
    return () => {
      awareness.off("change", schedule);
      if (rafId !== null) cancelAnimationFrame(rafId);
      api.updateScene({ collaborators: new Map() } as never);
    };
  }, [api, session.provider]);

  const map = session.ydoc.getMap(CANVAS_ELEMENTS_KEY);
  const initialElements = useRef(elementsFromDoc(session.ydoc));

  useEffect(() => {
    const handler = (
      _events: Y.YMapEvent<unknown>,
      txn: Y.Transaction,
    ) => {
      if (txn.local) return;
      const api = apiRef.current;
      if (!api) return;
      suppressOnChangeRef.current = true;
      const elements = elementsFromDoc(session.ydoc);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      api.updateScene({ elements: elements as any[] });
      suppressOnChangeRef.current = false;
    };
    map.observe(handler);
    return () => map.unobserve(handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.ydoc]);

  // Upload dei file nuovi comparsi nella scena: il binario va nello storage
  // allegati, nel doc solo il mapping fileId→attachmentId. `failed` evita di
  // martellare il server a ogni onChange per un file rifiutato (formato non
  // consentito, storage giù): niente retry automatico, l'utente reinserisce
  // l'immagine.
  const syncNewFiles = useCallback(
    (files: Record<string, ExcalidrawFile>) => {
      const filesMap = session.ydoc.getMap(CANVAS_FILES_KEY);
      for (const [fileId, file] of Object.entries(files ?? {})) {
        if (
          filesMap.has(fileId) ||
          uploadingRef.current.has(fileId) ||
          failedRef.current.has(fileId)
        ) {
          continue;
        }
        if (!CANVAS_IMAGE_MIME.has(file.mimeType)) {
          failedRef.current.add(fileId);
          toast.error(
            `Formato immagine non supportato (${file.mimeType}): non verrà salvata`,
          );
          continue;
        }
        uploadingRef.current.add(fileId);
        loadedRef.current.add(fileId); // il binario è già nella scena locale
        uploadCanvasFile(noteId, fileId, file)
          .then((ref) => {
            filesMap.set(fileId, ref);
          })
          .catch((error) => {
            console.error("[canvas] upload immagine fallito:", error);
            failedRef.current.add(fileId);
            toast.error("Caricamento immagine fallito: non verrà salvata");
          })
          .finally(() => uploadingRef.current.delete(fileId));
      }
    },
    [session.ydoc, noteId],
  );

  // Precarica le librerie bundlate nel pannello library. `updateLibrary`
  // senza merge SOSTITUISCE il contenuto: idempotente (StrictMode/riaperture
  // non duplicano). Solo in modalità editabile: in view mode il pannello non c'è.
  useEffect(() => {
    if (!api || !editable) return;
    let alive = true;
    void fetchBundledLibraries().then((blob) => {
      if (!alive || !blob) return;
      void api.updateLibrary({ libraryItems: blob });
    });
    return () => {
      alive = false;
    };
  }, [api, editable]);

  // Download dei binari referenziati dal doc ma assenti dalla scena: al mount
  // e quando un altro client aggiunge un'immagine (observe sulla mappa files).
  useEffect(() => {
    if (!api) return;
    const filesMap = session.ydoc.getMap(CANVAS_FILES_KEY);
    const loadAll = () => {
      const refs: Record<string, CanvasFileRef> = {};
      filesMap.forEach((val, key) => {
        if (isCanvasFileRef(val)) refs[key] = val;
      });
      loadMissingFiles(api, refs, loadedRef.current);
    };
    loadAll();
    filesMap.observe(loadAll);
    return () => filesMap.unobserve(loadAll);
  }, [api, session.ydoc]);

  const handleChange = useCallback(
    (
      elements: readonly Record<string, unknown>[],
      appState: { selectedElementIds?: Record<string, boolean> },
      files: Record<string, ExcalidrawFile>,
    ) => {
      if (suppressOnChangeRef.current) return;
      session.ydoc.transact(() => {
        const m = session.ydoc.getMap(CANVAS_ELEMENTS_KEY);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        applyElementsToMap(m, elements as any[]);
      });
      syncNewFiles(files);

      // Selezione nell'awareness solo quando cambia davvero: onChange spara di
      // continuo durante il disegno, il confronto è O(selezione) (di norma 0-1).
      const sel = appState?.selectedElementIds ?? {};
      const ids = Object.keys(sel).filter((id) => sel[id]);
      const prev = pointerStateRef.current.selection ?? [];
      if (ids.length !== prev.length || ids.some((id) => !prev.includes(id))) {
        pointerStateRef.current = { ...pointerStateRef.current, selection: ids };
        publishPointerState();
      }

      editing.onUpdate();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session.ydoc, syncNewFiles, publishPointerState],
  );

  return (
    <ExcalidrawLazy
      excalidrawAPI={(a) => {
        apiRef.current = a;
        setApi(a);
      }}
      initialData={{ elements: initialElements.current as never }}
      onChange={handleChange}
      onPointerUpdate={handlePointerUpdate}
      viewModeEnabled={!editable}
      theme={resolvedTheme === "dark" ? "dark" : "light"}
      UIOptions={{
        canvasActions: {
          export: false,
          saveAsImage: false,
          loadScene: false,
        },
        // Tool immagine solo con storage allegati configurato e utilizzabile.
        tools: { image: storageReady && editable },
      }}
    />
  );
}

export function CanvasExcalidrawStatic({
  fallbackValue,
}: {
  fallbackValue?: string;
}) {
  const { resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const scene = useRef(parseScene(fallbackValue));
  const loadedRef = useRef(new Set<string>());

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!api) return;
    loadMissingFiles(api, scene.current.files, loadedRef.current);
  }, [api]);

  if (!mounted) return null;

  return (
    <ExcalidrawLazy
      excalidrawAPI={(a) => setApi(a)}
      initialData={{ elements: scene.current.elements as never }}
      viewModeEnabled
      theme={resolvedTheme === "dark" ? "dark" : "light"}
      UIOptions={{
        canvasActions: {
          export: false,
          saveAsImage: false,
          loadScene: false,
        },
      }}
    />
  );
}

function CanvasFallback({
  className,
  fallbackValue,
}: Pick<CanvasCollabEditorProps, "className" | "fallbackValue">) {
  return (
    <div className="flex flex-col gap-1">
      <div
        className={cn(
          "excalidraw-wrapper relative min-h-[500px] rounded-md border border-input",
          className,
        )}
      >
        <CanvasExcalidrawStatic fallbackValue={fallbackValue} />
      </div>
      <span className="text-xs text-muted-foreground">
        · offline — canvas in sola lettura
      </span>
    </div>
  );
}
