import { describe, expect, it } from "vitest";
import { ORGANIZATION_MODELS } from "./organization-models";
import { readSchemaModels } from "./rls-models";

/** I modelli con organizationId nello schema: l'elenco dell'estensione deve essere identico. */
function modelsWithOrganizationId(): string[] {
  return readSchemaModels()
    .filter((m) => m.hasOrganizationId)
    .map((m) => m.name)
    .sort();
}

describe("ORGANIZATION_MODELS", () => {
  it("coincide con i modelli dello schema che hanno organizationId", () => {
    expect([...ORGANIZATION_MODELS].sort()).toEqual(modelsWithOrganizationId());
  });
});
