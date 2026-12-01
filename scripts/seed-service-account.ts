/**
 * Service account per le integrazioni esterne (connettore Claude — vedi
 * docs/epic/connettore-claude-mcp.md): uno User dedicato, senza password
 * (passwordHash null: non può fare login, esattamente come gli account
 * OAuth-only), a cui intestare gli ApiToken del connettore. Così l'audit dice
 * la verità ("importato da Claude (connettore)") e un token trapelato ha i
 * permessi minimi qui sotto, non quelli di una persona.
 *
 * I permessi sono righe UserModuleAccess ESPLICITE per TUTTI i moduli, non i
 * default di ruolo: un default può cambiare con un aggiornamento del codice,
 * una riga esplicita no. In particolare tutti i moduli economici restano
 * `none` — un token del connettore non deve mai leggere fatture o soldi.
 *
 * `tasks: manage` e non `write`: l'import deve poter assegnare task ad altri
 * utenti (`canAssignToOthers` richiede manage). Il costo (vede/gestisce anche
 * i task privati altrui) è accettato e documentato in docs/SECURITY.md.
 *
 * `mcp: write` è la chiave della SUPERFICIE (quali tool arrivano al client),
 * non dei dati: quelli restano governati dai moduli qui sopra. Senza, questo
 * account può usare le API ma non l'endpoint /api/mcp.
 *
 * `isServiceAccount: true` toglie il bypass che `tasks: manage` porta con sé
 * sulla privacy per-item: l'account può assegnare, ma vede solo i task
 * pubblici e i propri — non quelli privati delle persone (canAccessItem).
 *
 * Idempotente: ri-eseguirlo non duplica e RIALLINEA i permessi a questa
 * matrice (a differenza del backfill, qui la matrice è la fonte di verità:
 * un grant divergente su questo account è un errore, non una personalizzazione).
 *
 * Uso: HUB_SEED_SERVICE_ACCOUNT=true pnpm seed:service-account
 *
 * Azienda: HUB_ORGANIZATION_ID (default: l'azienda di default); lo script gira
 * dentro quell'azienda, perché i dati sono sempre di un'azienda. L'email è
 * quella dell'azienda (`serviceAccountEmailFor`): `claude@qursor.it` per Qursor,
 * `claude+<azienda>@dominio` per le altre.
 */

import "dotenv/config";
import { Role } from "@/generated/prisma/client";
import type { ModuleAccessLevel } from "@/generated/prisma/client";
import { MODULE_KEYS } from "@/lib/access-control/modules";
import { disconnectDb, platformDb, prisma } from "@/lib/db";
import { currentOrganizationId, withOrganization } from "@/lib/organization-context";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { createMemberUser, findAccountIdByEmail, findServiceAccountCandidate } from "@/modules/users/user.platform";
import {
  SERVICE_ACCOUNT_GRANTS as GRANTS,
  SERVICE_ACCOUNT_NAME,
  serviceAccountEmailFor,
} from "@/lib/service-account";

const NAME = SERVICE_ACCOUNT_NAME;

async function run() {
  if (process.env.HUB_SEED_SERVICE_ACCOUNT !== "true") {
    console.error(
      "Refusing to seed service account: set HUB_SEED_SERVICE_ACCOUNT=true explicitly.",
    );
    process.exit(1);
  }

  console.log("━━━ Service account integrazioni ━━━━━━━━━━━━━━━━━━━━━━━━");

  const EMAIL = serviceAccountEmailFor(await currentOrganizationId());

  // Utenti fuori dal contesto d'azienda (ricerca globale per email, creazione, UPDATE di un account
  // che potrebbe non essere ancora membro): passano da platformDb. La membership resta sul client app.
  const organizationId = await currentOrganizationId();
  const existing = await findServiceAccountCandidate(EMAIL);
  if (!existing && (await findAccountIdByEmail(EMAIL))) {
    throw new Error(`L'email ${EMAIL} appartiene a un account eliminato: ripristinalo o scegli un'altra azienda.`);
  }
  let userId: string;
  if (!existing) {
    ({ id: userId } = await createMemberUser({
      organizationId,
      name: NAME,
      email: EMAIL,
      passwordHash: null,
      role: Role.member,
      isServiceAccount: true,
      invoiceCurrentYear: new Date().getFullYear(),
    }));
    console.log(`✓ Utente creato: ${EMAIL} (${userId})`);
  } else {
    userId = existing.id;
    // Riallinea anche gli account seminati prima che il flag esistesse: senza,
    // continuerebbero a vedere i task privati di tutti.
    if (!existing.isServiceAccount) {
      await platformDb.user.update({ where: { id: userId }, data: { isServiceAccount: true } });
      console.log(`Utente già esistente, marcato come account macchina: ${EMAIL} (${userId})`);
    } else {
      console.log(`Utente già esistente: ${EMAIL} (${userId})`);
    }
  }

  const membership = await prisma.membership.upsert({
    where: { organizationId_userId: { organizationId, userId } },
    create: { userId, role: Role.member },
    update: {},
    select: { id: true },
  });

  for (const module of MODULE_KEYS) {
    const level: ModuleAccessLevel = GRANTS[module] ?? "none";
    await prisma.userModuleAccess.upsert({
      where: { membershipId_module: { membershipId: membership.id, module } },
      create: { membershipId: membership.id, module, level },
      update: { level },
    });
  }

  const nonNone = MODULE_KEYS.filter((m) => (GRANTS[m] ?? "none") !== "none");
  console.log(
    `✓ ${MODULE_KEYS.length} righe permesso allineate. Moduli abilitati: ${nonNone
      .map((m) => `${m}:${GRANTS[m]}`)
      .join(", ")} — tutto il resto none.`,
  );
  console.log(
    "\nNessun ApiToken creato: emettilo dal profilo di questo utente (o via " +
      "POST /api/v1/auth/tokens autenticato come lui) e usalo come Bearer del connettore.",
  );
}

function main() {
  return withOrganization(process.env.HUB_ORGANIZATION_ID ?? DEFAULT_ORGANIZATION_ID, run);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => disconnectDb());
