import { ORGANIZATION_NUMBERING_SCOPE } from "@/modules/invoices/invoice.numbering";
import { prisma, type DbClient } from "@/lib/db";
import * as userRepo from "@/modules/users/user.repository";
import * as settingsRepo from "./settings.repository";

/**
 * Chi emette un documento fiscale e con quali dati. Un solo punto di verità per
 * fatture, preventivi e incassi (A3): l'ambito di numerazione dice se l'emittente
 * è l'azienda (impostazioni) o una persona (la sua membership).
 *
 * Risolutore di composizione, senza controllo permessi per costruzione: lo
 * chiama chi ha già autorizzato il documento.
 */
export interface FiscalIssuer {
  /** Ambito di numerazione: `organization` o l'id della persona. */
  scope: string;
  taxRegime: "forfettario" | "ordinario";
  contributoPrevidenzialeRate: number;
  /** Conto su cui accreditare gli incassi, se l'emittente ne ha scelto uno. */
  defaultMoneyAccountId: string | null;
  /** Blocco emittente dei documenti stampati (PDF legacy del preventivo). */
  letterhead: {
    displayName: string;
    vatNumber: string | null;
    taxCode: string | null;
    address: string | null;
    email: string | null;
  };
}

/**
 * `db` è il client delle letture: dentro la transazione di una fattura va passato
 * `tx`, altrimenti ogni emissione terrebbe due connessioni del pool (la sua
 * transazione e questa lettura) e molte insieme lo esaurirebbero.
 */
export async function resolveFiscalIssuer(
  issuedByUserId: string,
  scope: string,
  db: DbClient = prisma,
): Promise<FiscalIssuer> {
  if (scope === ORGANIZATION_NUMBERING_SCOPE) {
    const s = await settingsRepo.read(db);
    return {
      scope,
      taxRegime: s.companyTaxRegime === "forfettario" ? "forfettario" : "ordinario",
      contributoPrevidenzialeRate: s.companyContributoPrevidenzialeRate,
      defaultMoneyAccountId: s.companyDefaultMoneyAccountId,
      letterhead: {
        displayName: s.companyLegalName || s.brandName,
        vatNumber: s.companyVatNumber,
        taxCode: s.companyTaxCode,
        address: s.companyAddressLine1,
        email: s.brandEmail,
      },
    };
  }
  const profile = await userRepo.getProfile(issuedByUserId, db);
  return {
    scope,
    taxRegime: profile?.taxRegime === "forfettario" ? "forfettario" : "ordinario",
    contributoPrevidenzialeRate: profile?.contributoPrevidenzialeRate ?? 0,
    defaultMoneyAccountId: profile?.defaultMoneyAccountId ?? null,
    letterhead: {
      displayName:
        profile?.displayName || [profile?.firstName, profile?.lastName].filter(Boolean).join(" ") || "Emittente",
      vatNumber: profile?.vatNumber ?? null,
      taxCode: profile?.taxCode ?? null,
      address: profile?.addressLine1 ?? null,
      email: profile?.email ?? null,
    },
  };
}
