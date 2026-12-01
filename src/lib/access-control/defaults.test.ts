import { describe, it, expect } from "vitest";
import { DEFAULT_MODULE_ACCESS } from "./defaults";
import { MODULE_KEYS } from "./modules";

describe("DEFAULT_MODULE_ACCESS", () => {
  it("ha una entry per ogni ModuleKey", () => {
    for (const key of MODULE_KEYS) {
      expect(DEFAULT_MODULE_ACCESS).toHaveProperty(key);
      expect(DEFAULT_MODULE_ACCESS[key]).toHaveProperty("admin");
      expect(DEFAULT_MODULE_ACCESS[key]).toHaveProperty("member");
    }
  });

  it("il modulo users non concede mai manage di default", () => {
    expect(DEFAULT_MODULE_ACCESS.users.admin).not.toBe("manage");
    expect(DEFAULT_MODULE_ACCESS.users.member).not.toBe("manage");
  });

  it("i moduli economici escludono member anche in lettura, come oggi", () => {
    for (const key of [
      "money",
      "invoices",
      "payments",
      "expenses",
      "fixed_costs",
      "recurring_incomes",
      "forecast",
    ] as const) {
      expect(DEFAULT_MODULE_ACCESS[key].member).toBe("none");
    }
  });
});
