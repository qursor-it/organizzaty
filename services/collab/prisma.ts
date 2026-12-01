/**
 * Il client del sidecar Hocuspocus è quello dell'app (`src/lib/db.ts`): le query
 * sui modelli d'azienda girano dentro `withOrganization(<azienda del ticket>)` e
 * vedono solo quell'azienda, con lo stesso `set_config` che userà la RLS (B1).
 * Prima il sidecar aveva un client suo, senza estensione: ogni query a mano.
 *
 * `platformDb` (senza filtro d'azienda) serve solo a `auth.ts`, che risolve
 * utente e membership prima di conoscere il contesto: la regola ESLint che lo
 * limita copre `src/**`, qui l'uso ammesso e' questo.
 */
export { disconnectDb, logDatabaseRole, platformDb, prisma, transaction } from "@/lib/db";
