import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Clock, Link2Off } from "lucide-react";
import {
  InvalidStateTransitionError,
  NotFoundError,
  PermissionDeniedError,
} from "@/lib/errors";
import { MAX_UPLOAD_BYTES } from "@/modules/attachments/attachment.schema";
import { MAX_SUBMISSION_FILES } from "@/modules/file-shares/file-share.schema";
import {
  getPublicShare,
  getShareFilesPublic,
} from "@/modules/file-shares/file-share.service";
import type {
  PublicShareFile,
  PublicShareView,
} from "@/modules/file-shares/file-share.types";
import { withPublicTokenOrganization } from "@/lib/platform/public-tokens";
import { getPublicBrand } from "@/modules/settings/settings.service";
import { readShareAccess } from "./share-cookie";
import { ShareDownloadList } from "./share-download-list";
import { ShareUnlockForm } from "./share-unlock-form";
import { ShareUploadForm } from "./share-upload-form";

/**
 * Il link contiene un token: non deve finire nei motori di ricerca né essere
 * seguito dai crawler che lo trovassero in una mail inoltrata.
 */
export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true },
};

/**
 * Cosa mostrare sotto al titolo. Calcolato PRIMA del JSX perché ogni ramo può
 * richiedere un `await` (il cookie, la lista file) e perché così è evidente,
 * leggendo una funzione sola, che la lista file esiste in un caso soltanto:
 * cookie verificato + condivisione di tipo "download".
 */
type Body =
  | { kind: "esito"; icon: React.ReactNode; title: string; body: string }
  | { kind: "unlock" }
  | { kind: "files"; files: PublicShareFile[] }
  | { kind: "upload" };

const REVOCATO: Body = {
  kind: "esito",
  icon: <Link2Off className="size-6 text-muted-foreground" />,
  title: "Link disattivato",
  body: "Questo link non è più attivo. Se ti serve ancora, chiedi a chi te l'ha inviato di generarne uno nuovo.",
};

const SCADUTO: Body = {
  kind: "esito",
  icon: <Clock className="size-6 text-muted-foreground" />,
  title: "Link scaduto",
  body: "Questo link ha superato la sua data di scadenza. Chiedi a chi te l'ha inviato di riattivarlo o di generarne uno nuovo.",
};

async function resolveBody(token: string, share: PublicShareView): Promise<Body> {
  if (share.state === "revoked") return REVOCATO;
  if (share.state === "expired") return SCADUTO;

  // L'UNICA fonte dello sblocco: il cookie firmato. Il token nell'URL dice
  // quale condivisione si sta guardando, non che qualcuno l'abbia aperta.
  const unlocked = await readShareAccess();
  if (!unlocked) return { kind: "unlock" };

  // Richiesta file: il modulo di invio non interroga il service, quindi qui non
  // c'è niente da ri-validare — non mostra nulla che non fosse già visibile
  // prima della password. La prova di sblocco la ripresenta ogni suo passo
  // (apertura dell'invio, ogni file, chiusura), e a ri-validarla è il service.
  if (share.type === "upload") return { kind: "upload" };

  try {
    // `unlocked` è il payload verificato, passato COSÌ COM'È: la
    // ri-validazione (cookie di questa share? password ancora quella?) vive
    // nel service, che la fa a ogni chiamata contro la riga in DB.
    return { kind: "files", files: await getShareFilesPublic(token, unlocked) };
  } catch (error) {
    // Cookie di un'altra condivisione o emesso prima di un cambio password:
    // la risposta giusta è richiedere la password, non una schermata d'errore.
    if (error instanceof PermissionDeniedError) return { kind: "unlock" };
    // Link revocato o scaduto fra la lettura dello stato e questa chiamata
    // (succede: la console lo revoca mentre la pagina è aperta). Il messaggio
    // del service è già quello da mostrare — "Link disattivato" / "Link
    // scaduto" — e non rivela nulla in più.
    if (error instanceof InvalidStateTransitionError) {
      return {
        kind: "esito",
        icon: <Link2Off className="size-6 text-muted-foreground" />,
        title: error.message,
        body: "Chiedi a chi te l'ha inviato di generarne uno nuovo.",
      };
    }
    throw error;
  }
}

export default async function PublicSharePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  // L'azienda è quella della riga del token: un link sconosciuto è un 404, e
  // il brand mostrato è quello di chi ha emesso il link.
  const loaded = await withPublicTokenOrganization(
    "fileShare",
    token,
    async () => {
      const [share, brand] = await Promise.all([
        getPublicShare(token).catch((e) => {
          if (e instanceof NotFoundError) return null;
          throw e;
        }),
        getPublicBrand(),
      ]);
      if (!share) return null;
      return { share, brand, body: await resolveBody(token, share) };
    },
    () => null,
  );
  if (!loaded) notFound();
  const { share, brand, body } = loaded;

  return (
    <main className="flex min-h-svh flex-col items-center bg-muted/40 px-4 py-8 sm:justify-center sm:py-12">
      <div className="w-full max-w-md space-y-6">
        <header className="flex flex-col items-center gap-2 text-center">
          {brand.logoUrl ? (
            // Host arbitrario, configurato dall'utente nelle impostazioni: non
            // è nei `images.remotePatterns` di next.config, quindi next/image
            // fallirebbe a runtime. La CSP consente già img-src https:.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={brand.logoUrl}
              alt={brand.name}
              className="size-9 rounded-full bg-muted object-contain"
            />
          ) : null}
          <span className="text-sm font-medium text-muted-foreground">{brand.name}</span>
        </header>

        <section className="space-y-6 rounded-2xl border bg-background p-5 shadow-sm sm:p-6">
          <div className="space-y-2">
            <h1 className="text-xl font-semibold tracking-tight">{share.title}</h1>
            {share.description ? (
              <p className="text-sm text-muted-foreground">{share.description}</p>
            ) : null}
          </div>

          {body.kind === "esito" ? (
            <Esito icon={body.icon} title={body.title} body={body.body} />
          ) : body.kind === "unlock" ? (
            <ShareUnlockForm token={token} />
          ) : body.kind === "files" ? (
            <ShareDownloadList token={token} files={body.files} />
          ) : (
            // I due limiti arrivano dal server: `MAX_UPLOAD_BYTES` dipende da
            // una variabile d'ambiente che il browser non legge, e riscriverli
            // nel client significherebbe farli divergere da quelli veri.
            <ShareUploadForm
              token={token}
              maxFiles={MAX_SUBMISSION_FILES}
              maxUploadBytes={MAX_UPLOAD_BYTES}
            />
          )}
        </section>

        <footer className="text-center text-xs text-muted-foreground">
          {brand.website ? (
            <a
              href={brand.website}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-4"
            >
              {brand.name}
            </a>
          ) : null}
        </footer>
      </div>
    </main>
  );
}

function Esito({
  icon,
  title,
  body,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
}) {
  return (
    <div className="space-y-4 text-center">
      <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-muted">
        {icon}
      </div>
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{body}</p>
      </div>
    </div>
  );
}
