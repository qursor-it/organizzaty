import { ModuleAccessLevel, Role } from "@/generated/prisma/client";
import { NotFoundError, PermissionDeniedError } from "@/lib/errors";
import { DEFAULT_MODULE_ACCESS } from "./defaults";
import { LEVEL_RANK, MODULE_KEYS, type ModuleAccessLevelKey, type ModuleKey } from "./modules";

export { LEVEL_RANK } from "./modules";

/**
 * Utente autenticato, forma minima usata dai permessi.
 *
 * `moduleAccess` è opzionale: quando assente (es. test che costruiscono un
 * AuthUser a mano, o un modulo aggiunto dopo l'onboarding dell'utente) si
 * ricade su DEFAULT_MODULE_ACCESS[module][role] — vedi resolveLevel.
 */
export interface AuthUser {
  id: string;
  role: Role;
  isActive: boolean;
  moduleAccess?: Partial<Record<ModuleKey, ModuleAccessLevel>>;
  /**
   * Moduli inclusi nella fascia dell'azienda (`Entitlements.modules`). Assente o `null`
   * = tutti: i test che costruiscono un AuthUser a mano non cambiano. L'owner non
   * bypassa il piano.
   */
  planModules?: readonly ModuleKey[] | null;
  /**
   * Moduli spenti dall'azienda dalle impostazioni (`OrganizationSettings.disabledModules`).
   * Come la fascia, chiudono il modulo a tutti, owner compreso. Assente = nessuno.
   */
  disabledModules?: readonly ModuleKey[];
  /**
   * Account macchina (connettore, integrazioni). Non cambia i livelli sui
   * moduli: toglie il solo bypass di "manage" sulla privacy per-item — vedi
   * canAccessItem. Serve perché il service account ha bisogno di
   * `tasks: manage` per poter ASSEGNARE, e quel livello portava con sé anche
   * la lettura dei task privati di chiunque: due cose diverse, che qui si
   * separano.
   */
  isServiceAccount?: boolean;
  /**
   * Canale della richiesta: `ui` (sessione nel browser), `api` (Bearer su
   * /api/v1), `mcp` (connettore Claude), `support` (sessione di
   * supporto della piattaforma, in sola lettura). Non governa permessi — finisce
   * nell'audit, perché "chi" da solo non basta quando lo stesso utente può
   * scrivere da tre porte diverse. `undefined` fuori da una richiesta (job,
   * script, test).
   */
  via?: AuthChannel;
}

/** Le porte da cui può arrivare una scrittura. Finisce in AuditLog.channel. */
export type AuthChannel = "ui" | "api" | "mcp" | "support";

function defaultRoleKey(role: Role): "admin" | "member" {
  return role === Role.admin ? "admin" : "member";
}

/** Livello effettivo di un utente su un modulo: riga esplicita, o default per ruolo. */
function resolveLevel(actor: AuthUser, module: ModuleKey): ModuleAccessLevel {
  const explicit = actor.moduleAccess?.[module];
  if (explicit) return explicit;
  return DEFAULT_MODULE_ACCESS[module][defaultRoleKey(actor.role)];
}

/** Il modulo e' nella fascia? `null` o assente = tutti i moduli. */
export function isModuleInPlan(planModules: readonly ModuleKey[] | null | undefined, module: ModuleKey): boolean {
  return !planModules || planModules.includes(module);
}

/** Il modulo e' spento dall'azienda? Distinto dalla fascia per dire all'utente come riaccenderlo. */
export function isModuleDisabled(actor: Pick<AuthUser, "disabledModules">, module: ModuleKey): boolean {
  return actor.disabledModules?.includes(module) ?? false;
}

/** Il modulo e' aperto per l'azienda: nella fascia e non spento. */
function isModuleOn(actor: AuthUser, module: ModuleKey): boolean {
  return isModuleInPlan(actor.planModules, module) && !isModuleDisabled(actor, module);
}

/**
 * Un utente disattivato non ha mai accesso, a prescindere da ruolo/tabella
 * (difesa in profondità: normalmente getCurrentUser()/requireUser() già
 * escludono gli utenti inattivi, ma i predicati restano corretti anche se
 * chiamati direttamente su un AuthUser costruito a mano). L'owner attivo
 * bypassa sempre, indipendentemente da qualunque riga in tabella.
 */
export function hasModuleAccess(
  actor: AuthUser,
  module: ModuleKey,
  min: ModuleAccessLevel,
): boolean {
  if (!actor.isActive) return false;
  // Anche questo prima del bypass dell'owner: un modulo fuori fascia o spento non si apre a nessuno.
  if (!isModuleOn(actor, module)) return false;
  if (actor.role === Role.owner) return true;
  return LEVEL_RANK[resolveLevel(actor, module)] >= LEVEL_RANK[min];
}

/**
 * Elemento con proprietà/assegnazione/privacy, forma minima richiesta da
 * canAccessItem. Ogni modulo che vuole logica per-item scrive un piccolo
 * adapter che mappa il proprio modello su questa forma (normalizza qui la
 * divergenza di naming tra createdById/authorId/ownerId).
 *
 * ATTENZIONE: canAccessItem/OwnableItem coprono solo il caso di vera privacy
 * (Task.ownerId, KanbanWorkspace.isPrivate: l'item è invisibile a chiunque
 * non sia owner/assignee, a meno di "manage"). NON usarli per il pattern
 * "creator-or-manage" dei moduli collaborativi (comments, communications,
 * calendar, call_proposals, note_folders, file_folders, notes): lì l'item resta visibile/
 * usabile da chiunque abbia accesso al modulo, solo l'azione di mutazione
 * (delete, di solito) è ristretta ad autore-o-manage. Senza isPrivate=true,
 * canAccessItem ricade sul semplice controllo di modulo e NON limita
 * all'autore — per quel pattern scrivere direttamente
 * `hasModuleAccess(actor, module, "manage") || item.ownerId === actor.id`
 * nel *.permissions.ts del modulo (vedi comment.permissions.ts).
 */
export interface OwnableItem {
  /** Chi ha creato/possiede l'elemento. null = nessun proprietario tracciato. */
  ownerId: string | null;
  /** Se valorizzato, l'elemento è (anche) assegnato a questo utente. */
  assignedToId?: string | null;
  /** true = visibile solo a owner/assignee, oltre a chi ha "manage" sul modulo. */
  isPrivate?: boolean;
}

/**
 * Chi ha "manage" sul modulo bypassa le restrizioni di privacy/assegnazione a
 * livello di singolo elemento. Un elemento privato è visibile solo al proprio
 * owner/assignee per chiunque altro.
 *
 * **Eccezione: nessun agente eredita quel bypass.** Vale per un account
 * macchina (il service account del connettore ha `tasks: manage` perché gli
 * serve per ASSEGNARE) e per qualunque richiesta arrivata dal connettore,
 * anche col token personale di un owner: quello che passa di lì è un agente,
 * e un agente non legge il lavoro privato delle persone. Restano gli elementi
 * pubblici e i propri — quello che si può fare non cambia, quello che si può
 * vedere sì.
 *
 * Le due condizioni servono entrambe: `isServiceAccount` copre anche le
 * chiamate REST di quell'account (dove `via` è "api"), `via === "mcp"` copre i
 * token personali sul connettore (dove l'account è una persona vera).
 */
export function canAccessItem(
  actor: AuthUser,
  module: ModuleKey,
  item: OwnableItem,
  minLevel: ModuleAccessLevel = "read",
): boolean {
  const agente = actor.isServiceAccount || actor.via === "mcp";
  if (!agente && hasModuleAccess(actor, module, "manage")) return true;
  if (item.isPrivate && item.ownerId !== actor.id && item.assignedToId !== actor.id) {
    return false;
  }
  return hasModuleAccess(actor, module, minLevel);
}

/**
 * Come canAccessItem, ma lancia l'errore appropriato invece di restituire un
 * booleano. NotFoundError (nasconde l'esistenza dell'elemento) solo quando il
 * diniego è dovuto alla privacy dell'item stesso; PermissionDeniedError in
 * ogni altro caso (livello modulo insufficiente, ecc.).
 */
export function assertCanAccessItem(
  actor: AuthUser,
  module: ModuleKey,
  item: OwnableItem,
  opts: {
    minLevel?: ModuleAccessLevel;
    hideAsNotFound?: boolean;
    notFoundMessage?: string;
    deniedMessage?: string;
  } = {},
): void {
  if (canAccessItem(actor, module, item, opts.minLevel ?? "read")) return;
  if (item.isPrivate && (opts.hideAsNotFound ?? true)) {
    throw new NotFoundError(opts.notFoundMessage);
  }
  throw new PermissionDeniedError(opts.deniedMessage);
}

/** Converte le righe UserModuleAccess dal DB nella mappa usata da AuthUser.moduleAccess. */
export function toModuleAccessMap(
  rows: { module: string; level: ModuleAccessLevel }[],
): Partial<Record<ModuleKey, ModuleAccessLevel>> {
  const map: Partial<Record<ModuleKey, ModuleAccessLevel>> = {};
  for (const row of rows) {
    map[row.module as ModuleKey] = row.level;
  }
  return map;
}

/**
 * Livello effettivo per ogni modulo, come stringhe semplici (owner risolto a
 * "manage" ovunque). Usato per passare i permessi a un componente client
 * (es. command palette) senza far attraversare il boundary a valori Prisma.
 */
export function resolveEffectiveAccess(actor: AuthUser): Record<ModuleKey, ModuleAccessLevelKey> {
  const result = {} as Record<ModuleKey, ModuleAccessLevelKey>;
  for (const key of MODULE_KEYS) {
    result[key] = !isModuleOn(actor, key)
      ? "none"
      : actor.role === Role.owner
        ? "manage"
        : resolveLevel(actor, key);
  }
  return result;
}
