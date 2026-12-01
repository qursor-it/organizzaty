import { describe, it, expect, vi, beforeEach } from "vitest";
import { Role } from "@/generated/prisma/client";
import { PermissionDeniedError } from "@/lib/errors";
import type { AuthUser } from "@/lib/permissions";

vi.mock("./forecast.repository");
vi.mock("./forecast.calc");

import { getForecastInputs } from "./forecast.repository";
import { computeForecast } from "./forecast.calc";
import { forecastQuerySchema, getForecast } from "./forecast.service";
import { canReadForecast } from "./forecast.permissions";
import type { ForecastInputs, ForecastResult } from "./forecast.types";

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };
const admin: AuthUser = { id: "a1", role: Role.admin, isActive: true };
const member: AuthUser = { id: "m1", role: Role.member, isActive: true };

const INPUTS: ForecastInputs = {
  startingBalance: 0,
  invoices: [],
  expectedPayments: [],
  openQuotes: [],
  fixedCosts: [],
  recurringIncomes: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getForecastInputs).mockResolvedValue(INPUTS);
  vi.mocked(computeForecast).mockReturnValue({ months: [] } as unknown as ForecastResult);
});

describe("canReadForecast", () => {
  it("dato economico: il member di default non lo vede, owner e admin sì", () => {
    expect(canReadForecast(member)).toBe(false);
    expect(canReadForecast(owner)).toBe(true);
    expect(canReadForecast(admin)).toBe(true);
  });

  it("basta 'read', ma un 'none' esplicito chiude anche all'admin", () => {
    expect(canReadForecast({ ...member, moduleAccess: { forecast: "read" } })).toBe(true);
    expect(canReadForecast({ ...admin, moduleAccess: { forecast: "none" } })).toBe(false);
  });

  it("utente disattivato non legge", () => {
    expect(canReadForecast({ ...owner, isActive: false })).toBe(false);
  });
});

describe("forecastQuerySchema", () => {
  it("query vuota → default documentati (6 mesi, preventivi aperti esclusi)", () => {
    expect(forecastQuerySchema.parse({})).toEqual({
      months: 6,
      includeInvoices: true,
      includeExpectedPayments: true,
      includeOpenQuotes: false,
      includeFixedCosts: true,
      includeRecurringIncomes: true,
      excludeTaxAccounts: false,
    });
  });

  it("months: coercizione da stringa e confini accettati (1 e 60)", () => {
    expect(forecastQuerySchema.parse({ months: "12" }).months).toBe(12);
    expect(forecastQuerySchema.parse({ months: 1 }).months).toBe(1);
    expect(forecastQuerySchema.parse({ months: 60 }).months).toBe(60);
  });

  it("months fuori intervallo o non intero è rifiutato", () => {
    expect(() => forecastQuerySchema.parse({ months: 0 })).toThrow();
    expect(() => forecastQuerySchema.parse({ months: 61 })).toThrow();
    expect(() => forecastQuerySchema.parse({ months: 1.5 })).toThrow();
    expect(() => forecastQuerySchema.parse({ months: -3 })).toThrow();
  });

  it("i flag arrivano dalla query string come stringhe: 'true'/'false' interpretati", () => {
    const parsed = forecastQuerySchema.parse({
      includeOpenQuotes: "true",
      includeInvoices: "false",
      excludeTaxAccounts: "true",
    });
    expect(parsed.includeOpenQuotes).toBe(true);
    expect(parsed.includeInvoices).toBe(false);
    expect(parsed.excludeTaxAccounts).toBe(true);
  });

  it("flag assente o vuoto ricade sul proprio default, non su false", () => {
    // "" è quello che arriva da un campo form non compilato: non deve
    // spegnere un flag che di default è acceso.
    expect(forecastQuerySchema.parse({ includeInvoices: "" }).includeInvoices).toBe(true);
    expect(forecastQuerySchema.parse({ includeInvoices: null }).includeInvoices).toBe(true);
    expect(forecastQuerySchema.parse({ includeOpenQuotes: "" }).includeOpenQuotes).toBe(false);
  });

  it("un valore non riconosciuto è trattato come false (nessun crash)", () => {
    expect(forecastQuerySchema.parse({ includeInvoices: "sì" }).includeInvoices).toBe(false);
  });
});

describe("getForecast", () => {
  it("member non può leggere la prospettiva", async () => {
    await expect(getForecast(member, {})).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(getForecastInputs).not.toHaveBeenCalled();
  });

  it("query non valida rifiutata prima di toccare il database", async () => {
    await expect(getForecast(owner, { months: 999 })).rejects.toThrow();
    expect(getForecastInputs).not.toHaveBeenCalled();
  });

  it("query assente, excludeTaxAccounts, opzioni normalizzate e risultato: la wiring end-to-end è corretta", async () => {
    // query assente → default documentati (mesi: 6)
    await getForecast(owner, undefined);
    expect(computeForecast).toHaveBeenCalledWith(
      INPUTS,
      expect.objectContaining({ months: 6 }),
    );

    // excludeTaxAccounts va inoltrato al repository, non al calcolo
    await getForecast(owner, { excludeTaxAccounts: "true" });
    expect(getForecastInputs).toHaveBeenCalledWith({ excludeTaxAccounts: true });

    // le altre opzioni normalizzate arrivano per intero al calcolo
    await getForecast(admin, { months: "3", includeOpenQuotes: "true" });
    expect(computeForecast).toHaveBeenCalledWith(INPUTS, {
      months: 3,
      includeInvoices: true,
      includeExpectedPayments: true,
      includeOpenQuotes: true,
      includeFixedCosts: true,
      includeRecurringIncomes: true,
      excludeTaxAccounts: false,
    });

    // il risultato del calcolo torna inalterato al chiamante
    const atteso = { months: [{ month: "2026-01" }] } as unknown as ForecastResult;
    vi.mocked(computeForecast).mockReturnValue(atteso);
    await expect(getForecast(owner, {})).resolves.toBe(atteso);
  });
});
