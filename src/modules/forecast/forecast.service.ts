import { z } from "zod";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { computeForecast } from "./forecast.calc";
import { canReadForecast } from "./forecast.permissions";
import { getForecastInputs } from "./forecast.repository";
import type { ForecastResult } from "./forecast.types";

const boolDefault = (d: boolean) =>
  z.preprocess(
    (v) => (v === undefined || v === null || v === "" ? d : v === "true" || v === true),
    z.boolean(),
  );

export const forecastQuerySchema = z.object({
  months: z.coerce.number().int().min(1).max(60).default(6),
  includeInvoices: boolDefault(true),
  includeExpectedPayments: boolDefault(true),
  includeOpenQuotes: boolDefault(false),
  includeFixedCosts: boolDefault(true),
  includeRecurringIncomes: boolDefault(true),
  excludeTaxAccounts: boolDefault(false),
});

/** Prospettiva soldi (read-only). Solo owner/admin: dati economici. */
export async function getForecast(
  actor: AuthUser,
  query: unknown,
): Promise<ForecastResult> {
  requirePermission(canReadForecast(actor), "Solo owner/admin");
  const options = forecastQuerySchema.parse(query ?? {});
  const inputs = await getForecastInputs({
    excludeTaxAccounts: options.excludeTaxAccounts,
  });
  return computeForecast(inputs, options);
}
