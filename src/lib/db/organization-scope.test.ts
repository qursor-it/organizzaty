import { describe, expect, it } from "vitest";
import { CrossOrganizationError, scopeArgs } from "./organization-scope";

const ORG = "org-a";

describe("scopeArgs", () => {
  it.each(["findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany", "count", "aggregate", "groupBy",
    "update", "updateMany", "updateManyAndReturn", "delete", "deleteMany", "upsert"])(
    "%s: aggiunge l'azienda al where senza toccare il resto",
    (operation) => {
      expect(scopeArgs(operation, { where: { id: "x", deletedAt: null }, take: 3 }, ORG)).toEqual({
        where: { id: "x", deletedAt: null, organizationId: ORG },
        take: 3,
      });
    },
  );

  it("una query senza where riceve il where con l'azienda", () => {
    expect(scopeArgs("findMany", undefined, ORG)).toEqual({ where: { organizationId: ORG } });
  });

  it("le creazioni non cambiano: l'azienda arriva dal default della colonna", () => {
    const args = { data: { name: "x" } };
    expect(scopeArgs("create", args, ORG)).toEqual(args);
  });

  it.each([
    ["where", "findMany", { where: { organizationId: "org-b" } }],
    ["data di una creazione", "create", { data: { organizationId: "org-b" } }],
    ["data di una creazione multipla", "createMany", { data: [{ organizationId: ORG }, { organizationId: "org-b" }] }],
    ["data di una modifica", "update", { where: { id: "x" }, data: { organizationId: "org-b" } }],
    ["create di un upsert", "upsert", { where: { id: "x" }, create: { organizationId: "org-b" }, update: {} }],
  ])("un'altra azienda nel %s è un errore, non una riscrittura", (_, operation, args) => {
    expect(() => scopeArgs(operation, args, ORG)).toThrow(CrossOrganizationError);
  });

  it("la stessa azienda esplicita va bene", () => {
    expect(scopeArgs("findMany", { where: { organizationId: ORG } }, ORG)).toEqual({ where: { organizationId: ORG } });
  });
});
