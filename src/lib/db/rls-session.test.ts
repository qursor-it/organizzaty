import { describe, expect, it } from "vitest";
import { databaseUrls, describeAppRole } from "@/lib/db/rls-session";

describe("databaseUrls", () => {
  it("ripiega su DATABASE_URL", () => {
    expect(databaseUrls({ DATABASE_URL: "a" })).toEqual({ app: "a", platform: "a" });
  });
  it("usa DATABASE_URL_APP e DATABASE_URL_PLATFORM quando ci sono", () => {
    expect(databaseUrls({ DATABASE_URL: "a", DATABASE_URL_APP: "b" })).toEqual({ app: "b", platform: "a" });
    expect(databaseUrls({ DATABASE_URL: "a", DATABASE_URL_APP: "b", DATABASE_URL_PLATFORM: "c" })).toEqual({
      app: "b",
      platform: "c",
    });
  });
  it("lancia senza niente", () => {
    expect(() => databaseUrls({})).toThrow();
  });
  it("una stringa vuota vale come assente", () => {
    expect(databaseUrls({ DATABASE_URL: "a", DATABASE_URL_APP: "" })).toEqual({ app: "a", platform: "a" });
    expect(() => databaseUrls({ DATABASE_URL_APP: "" })).toThrow();
  });
});

describe("describeAppRole", () => {
  const row = (over: Partial<{ current_user: string; bypass: boolean; super: boolean }> = {}) =>
    async () => [{ current_user: "hub_app", bypass: false, super: false, ...over }];
  it("RLS attiva con il ruolo app", async () => {
    expect(await describeAppRole(row(), { DATABASE_URL_APP: "x" })).toBe("[db] ruolo app: hub_app, RLS attiva");
  });
  it("RLS spenta con BYPASSRLS o superuser", async () => {
    expect(await describeAppRole(row({ bypass: true }), { DATABASE_URL_APP: "x" })).toContain("RLS spenta (superuser o BYPASSRLS)");
    expect(await describeAppRole(row({ super: true }), { DATABASE_URL_APP: "x" })).toContain("RLS spenta (superuser o BYPASSRLS)");
  });
  it("avvisa se DATABASE_URL_APP manca", async () => {
    expect(await describeAppRole(row({ current_user: "hub", super: true }), {})).toContain("RLS spenta: DATABASE_URL_APP assente");
  });
  it("non lancia e non include l'URL se la query fallisce", async () => {
    const out = await describeAppRole(async () => { throw new Error("postgresql://u:secret@h/db"); }, {});
    expect(out).not.toContain("secret");
    expect(out).toContain("DATABASE_URL_APP assente");
  });
});
