import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  {
    ignores: ["src/generated/**"],
  },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/lib/db.ts",
      "src/lib/auth/**",
      "src/lib/platform/**",
      // Rate limit condiviso (B3): tabella RateLimitBucket senza azienda, anche per login e rotte pubbliche.
      "src/lib/rate-limit.ts",
      // Piani e abbonamenti: tabelle di piattaforma, scrive solo hub_platform (docs/SECURITY.md).
      "src/modules/subscriptions/subscription.repository.ts",
      // Recupero password (B4): User e PasswordResetToken sono globali, il recupero non ha azienda in contesto (docs/SECURITY.md).
      "src/modules/password-reset/password-reset.repository.ts",
      // Cancellazione dell'account senza aziende (C2): AccountErasureToken e' di sola piattaforma (hub_app non ha privilegi), User e Membership si leggono senza azienda in contesto; token solo come hash (docs/SECURITY.md).
      "src/modules/account-erasure/account-erasure.repository.ts",
      // Secondo fattore (B5): UserTotp e TotpRecoveryCode sono di sola piattaforma, hub_app non ha privilegi (docs/SECURITY.md).
      "src/modules/totp/totp.repository.ts",
      // Pannello della piattaforma (B5): solo metadati (aziende, abbonamenti, amministratori, registro), mai i dati di un'azienda; un test elenca i modelli nominati (docs/SECURITY.md).
      // as-platform.ts e platform-admin.ts stanno in src/lib/platform, gia' ammesso sopra.
      "src/modules/platform/platform.repository.ts",
      // Creazione di un'azienda dal pannello (B5): Organization, OrganizationSettings, Subscription e Invitation con organizationId esplicito; repository a parte per non allargare quello dei metadati (docs/SECURITY.md).
      "src/modules/platform/organization-create.repository.ts",
      // Registro di piattaforma (B5): PlatformAuditLog non e' d'azienda e hub_app non ha privilegi; si scrive solo con hub_platform (docs/SECURITY.md).
      "src/modules/platform/platform-audit.ts",
      // Consenso del supporto (B5b): il pannello e la sessione di supporto leggono il consenso di un'azienda senza averla in contesto; solo lettura (docs/SECURITY.md).
      "src/modules/support/support.platform.repository.ts",
      // Sessione di supporto (B5b): nome dell'azienda e dell'operatore, fine sessione gia' scritta, lastEntryAt; organizationId sempre esplicito (docs/SECURITY.md).
      "src/modules/support/support.session.repository.ts",
      // Accettazione dell'invito (B4): chi accetta non ha sessione ne' azienda in contesto (docs/SECURITY.md).
      "src/modules/invitations/invitation.accept.repository.ts",
      // Utenti fuori dal contesto d'azienda (C1): unicita' dell'email, candidato del service account e creazione utente piu' membership con organizationId esplicita; prepara la policy di sola lettura su User (docs/SECURITY.md).
      "src/modules/users/user.platform.ts",
      // Primo avvio self-hosted: utenti e azienda di default senza contesto, con lock e controllo dentro la transazione (docs/SECURITY.md).
      "src/modules/setup/setup.service.ts",
      // Registrazione aperta (C1): PendingRegistration e' di sola piattaforma (hub_app non ha privilegi) e la ricerca di utenti e inviti pendenti vale per tutte le aziende (docs/SECURITY.md).
      "src/modules/registration/registration.repository.ts",
      // Email di corredo (B4): nome e indirizzo dei destinatari scelti dall'azienda, nome dell'azienda per il testo (docs/SECURITY.md).
      "src/modules/mailer/mail-recipients.ts",
      // Prove di accettazione staccate (C2): LegalAcceptance e' senza azienda e senza FK, la potatura scade per data (docs/SECURITY.md).
      "src/modules/account-erasure/legal-proof.ts",
      // Cancellazione di un'azienda (C2): OrganizationDeletion e' di sola piattaforma e il motore gira con hub_platform; ogni query ha organizationId esplicito (docs/SECURITY.md).
      "src/modules/org-deletion/org-deletion.repository.ts",
      // Importazione (C3): la guardia delle scritture legge se c'e' un ImportJob running senza contesto; query con organizationId esplicito (docs/SECURITY.md).
      "src/modules/imports/import.repository.ts",
      // Uscita di un membro (C2): anche da un'azienda sospesa o in cancellazione, con la riga User (senza azienda); ogni query ha organizationId esplicito (docs/SECURITY.md).
      "src/modules/member-exit/member-exit.repository.ts",
      // Helper degli integration test (aziende di prova con il loro abbonamento).
      "src/tests/integration/organizations.ts",
      "src/tests/integration/support-world.ts",
      "**/*.test.ts",
      "**/*.integration.test.ts",
      "src/generated/**",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@/lib/db",
              importNames: ["platformDb"],
              message: "platformDb non filtra per azienda: solo identità, token e login (src/lib/auth, src/lib/platform). Se l'azienda è nota usa withOrganization. Elenco in docs/SECURITY.md.",
            },
          ],
        },
      ],
    },
  },
  {
    // appBase e' il client sul ruolo app senza estensione: esportato solo per i test.
    files: ["src/**/*.{ts,tsx}"],
    // I repository del recupero password e dell'accettazione dell'invito aprono transazioni su platformDb
    // (non c'e' un'azienda da impostare): lo dichiarano con un eslint-disable sulla sola riga di `$transaction`.
    // withSupportAuditExemption (B5b) ha il suo selettore qui sotto e NON il recinto di platformDb: quello ignora src/lib/auth e src/lib/platform, dove l'import sarebbe libero. Lo definisce organization-context.ts (che non lo importa).
    ignores: ["src/lib/db.ts", "**/*.test.ts", "**/*.test.tsx", "src/generated/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "Identifier[name='withSupportAuditExemption'], Literal[value='withSupportAuditExemption']",
          message: "withSupportAuditExemption spegne la sola lettura della sessione di supporto: solo le due scritture d'audit di ingresso e uscita in support.session.service.ts (eslint-disable-next-line sull'import e sulle due chiamate). Vale per qualunque nome: import statico o relativo, import dinamico con destrutturazione, accesso calcolato, re-export.",
        },
        {
          selector: "MemberExpression[property.name='$transaction']",
          message: "Usa transaction() o batch() da @/lib/db: impostano l'azienda per prima.",
        },
        {
          selector: "ImportSpecifier[imported.name='appBase']",
          message: "appBase e' esportato solo per i test: salta l'estensione e il filtro per azienda. Usa prisma, withOrganization o transaction da @/lib/db.",
        },
      ],
    },
  },
  {
    // Il sidecar: platformDb solo dove serve (ticket e membership).
    files: ["services/**/*.ts"],
    ignores: [
      "services/collab/auth.ts",
      "services/collab/prisma.ts",
      "services/**/*.test.ts",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "ImportSpecifier[imported.name='platformDb']",
          message: "platformDb non filtra per azienda: nel sidecar lo usano solo services/collab/auth.ts (ticket e membership). Altrove usa prisma dentro withOrganization. Elenco in docs/SECURITY.md.",
        },
        {
          selector: "ImportSpecifier[imported.name='appBase']",
          message: "appBase e' esportato solo per i test: salta l'estensione e il filtro per azienda.",
        },
      ],
    },
  },
];

export default eslintConfig;
