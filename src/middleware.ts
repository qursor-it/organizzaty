import { NextResponse, type NextRequest } from "next/server";
import { buildContentSecurityPolicy } from "@/lib/csp";
import { isCaptchaEnabled } from "@/modules/registration/registration.captcha";
import { SUPPORT_COOKIE, SUPPORT_EXIT_PATH, SUPPORT_READ_ONLY_MESSAGE, supportCookieDeletion } from "@/modules/support/support.constants";
import { isSupportCookieLive } from "@/modules/support/support.cookie-edge";

const READ_METHODS = new Set(["GET", "HEAD"]);

export async function middleware(req: NextRequest): Promise<NextResponse | undefined> {
  const path = req.nextUrl.pathname;
  // Sessione di supporto, livello (c) della sola lettura: con un cookie VALIDO (firma e scadenza,
  // senza database) ogni richiesta che non legge torna 403, qualunque rotta o azione server sia.
  // Fa eccezione la sola uscita. Un cookie che non regge piu' non blocca niente: si cancella nella
  // risposta e la richiesta prosegue come una richiesta normale (il server scrive la fine sessione).
  const supportCookie = req.cookies.get(SUPPORT_COOKIE)?.value;
  let deadSupportCookie = false;
  if (supportCookie !== undefined) {
    const live = await isSupportCookieLive(supportCookie, process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET);
    if (live && !READ_METHODS.has(req.method) && path !== SUPPORT_EXIT_PATH) {
      // Una server action ha l'header `next-action`: il client di Next accetta il testo di un
      // errore solo da una risposta con content-type ESATTAMENTE `text/plain` (senza charset), con
      // il JSON lancia "An unexpected response was received". Le API restano JSON.
      if (req.headers.has("next-action")) {
        return new NextResponse(SUPPORT_READ_ONLY_MESSAGE, { status: 403, headers: { "content-type": "text/plain" } });
      }
      return NextResponse.json({ error: { code: "FORBIDDEN", message: SUPPORT_READ_ONLY_MESSAGE } }, { status: 403 });
    }
    deadSupportCookie = !live;
  }
  // CAPTCHA della registrazione: solo la pagina /registrati e solo con il CAPTCHA acceso ottiene una CSP
  // che ammette il provider. Si decide qui, a runtime, perche' `headers()` di next.config.ts si valuta a build.
  const captchaCsp = path === "/registrati" && isCaptchaEnabled();
  // Importazione di un archivio: la scheda sta nelle Impostazioni e il browser scrive le parti su S3, la cui origine
  // si conosce solo a runtime. Solo questa pagina la ammette in connect-src; il resto resta con la CSP del build.
  const storageCsp = path === "/dashboard/impostazioni" || path.startsWith("/dashboard/impostazioni/");
  if (deadSupportCookie || captchaCsp || storageCsp) {
    const res = NextResponse.next();
    if (deadSupportCookie) res.cookies.set(supportCookieDeletion());
    if (captchaCsp || storageCsp) {
      res.headers.set("Content-Security-Policy", buildContentSecurityPolicy({ captcha: captchaCsp, storage: storageCsp }));
    }
    return res;
  }
  return undefined;
}

// Deve restare un letterale (Next lo legge a build time). Gira su tutte le richieste tranne i file
// statici: serve al controllo del cookie di supporto, che vale per qualunque percorso. Le rotte per
// funzione di ROUTES_BY_FEATURE si controllano poi per prefisso, come prima.
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
