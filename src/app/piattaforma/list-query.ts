import type { OrganizationOrder, OrganizationQuery, SignupSource } from "@/modules/platform/platform.repository";
import type { AccessState } from "@/modules/subscriptions/subscription.state";

const STATES: readonly AccessState[] = ["trial", "active", "locked", "suspended", "deleting"];
/** Valori ammessi del filtro "origine" nell'indirizzo, e quello che significano nel database. */
const SIGNUP_SOURCES: Record<string, SignupSource> = { pannello: "platform", registrazione: "self_registration" };
const MAX_SEARCH = 100;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Numero di pagina da un parametro dell'indirizzo: intero >= 1, altrimenti 1. */
export function parsePage(value: string | string[] | undefined): number {
  const n = Number(first(value));
  return Number.isInteger(n) && n >= 1 && n <= 100_000 ? n : 1;
}

/** Parametri dell'elenco: i valori fuori elenco si ignorano, mai un errore. */
export function parseListQuery(sp: Record<string, string | string[] | undefined>): OrganizationQuery {
  const search = first(sp.q)?.trim().slice(0, MAX_SEARCH);
  const state = STATES.find((s) => s === first(sp.stato));
  const planKey = first(sp.fascia)?.trim().slice(0, MAX_SEARCH);
  const origin = first(sp.origine);
  const signupSource = origin !== undefined && Object.hasOwn(SIGNUP_SOURCES, origin) ? SIGNUP_SOURCES[origin] : undefined;
  const order: OrganizationOrder = first(sp.ordine) === "accesso" ? "lastLogin" : "created";
  return {
    search: search || undefined,
    state,
    planKey: planKey || undefined,
    signupSource,
    order,
    page: parsePage(sp.pagina),
  };
}

/** Valore del parametro `origine` per un filtro; stringa vuota senza filtro. */
export function originParam(source: SignupSource | undefined): string {
  return source === "self_registration" ? "registrazione" : source === "platform" ? "pannello" : "";
}

/** Indirizzo dell'elenco con i filtri attivi e la pagina chiesta. */
export function listHref(query: OrganizationQuery, page: number): string {
  const p = new URLSearchParams();
  if (query.search) p.set("q", query.search);
  if (query.state) p.set("stato", query.state);
  if (query.planKey) p.set("fascia", query.planKey);
  if (query.signupSource) p.set("origine", originParam(query.signupSource));
  if (query.order === "lastLogin") p.set("ordine", "accesso");
  if (page > 1) p.set("pagina", String(page));
  const qs = p.toString();
  return qs ? `/piattaforma?${qs}` : "/piattaforma";
}
