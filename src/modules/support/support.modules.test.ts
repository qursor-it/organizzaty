import { describe, expect, it } from "vitest";
import { MODULE_KEYS } from "@/lib/access-control/modules";
import { SUPPORT_READABLE_MODULES, SUPPORT_UNREADABLE_MODULES, supportModuleAccess } from "./support.modules";

describe("moduli leggibili dal supporto", () => {
  it("leggibili e non leggibili sono disgiunti e insieme coprono esattamente MODULE_KEYS", () => {
    const readable = new Set<string>(SUPPORT_READABLE_MODULES);
    const unreadable = new Set<string>(SUPPORT_UNREADABLE_MODULES);
    expect(readable.size).toBe(SUPPORT_READABLE_MODULES.length);
    expect(unreadable.size).toBe(SUPPORT_UNREADABLE_MODULES.length);
    expect([...readable].filter((key) => unreadable.has(key))).toEqual([]);
    expect([...readable, ...unreadable].sort()).toEqual([...MODULE_KEYS].sort());
  });

  it("il livello di ogni modulo segue gli elenchi", () => {
    const access = supportModuleAccess();
    for (const key of SUPPORT_READABLE_MODULES) expect(access[key]).toBe("read");
    for (const key of SUPPORT_UNREADABLE_MODULES) expect(access[key]).toBe("none");
  });
});
