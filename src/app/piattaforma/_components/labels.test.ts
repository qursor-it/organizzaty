import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ACTION_LABELS, actionLabel, actionTone, savedStatusLabel, signupSourceLabel, sourceLabel } from "./labels";

describe("actionLabel", () => {
  it.each([
    "subscription.plan_changed",
    "subscription.trial_extended",
    "subscription.activated",
    "subscription.suspended",
    "subscription.reactivated",
    "subscription.note_changed",
    "plan.changed",
    "plan.modules_changed",
    "platform_settings.changed",
    "platform_settings.default_plan_changed",
    "totp.reset",
    "registration.opened",
    "registration.closed",
    "registration.legal_changed",
    "registration.cap_changed",
    "registration.cap_reached",
    "registration.requests_cap_reached",
    "organization.self_registered",
  ])("%s ha un nome italiano", (action) => {
    expect(actionLabel(action)).not.toBe(action);
  });

  it("un'azione sconosciuta resta col nome grezzo", () => {
    expect(actionLabel("altro.fatto")).toBe("altro.fatto");
  });
});

describe("actionTone", () => {
  it("assegna i toni del registro e ripiega sul neutro", () => {
    expect(actionTone("subscription.suspended")).toBe("danger");
    expect(actionTone("organization.created")).toBe("success");
    expect(actionTone("organization.self_registered")).toBe("success");
    expect(actionTone("subscription.trial_extended")).toBe("warning");
    expect(actionTone("plan.limits_changed")).toBe("info");
    expect(actionTone("totp.reset")).toBe("warning");
    expect(actionTone("invitation.resent")).toBe("neutral");
    expect(actionTone("sconosciuta")).toBe("neutral");
  });
});

describe("etichette dello stato salvato e dell'origine", () => {
  it("traducono i valori dell'enum e ripiegano sul grezzo", () => {
    expect(sourceLabel("manual")).toBe("Inserita a mano");
    expect(sourceLabel("altro")).toBe("altro");
    expect(savedStatusLabel("deleting")).toBe("In cancellazione");
    expect(savedStatusLabel("altro")).toBe("altro");
  });
});

describe("signupSourceLabel", () => {
  it("dice in chiaro come e' nata l'azienda e ripiega sul grezzo", () => {
    expect(signupSourceLabel("platform")).toBe("Pannello");
    expect(signupSourceLabel("self_registration")).toBe("Registrazione");
    expect(signupSourceLabel("altro")).toBe("altro");
  });
});

describe("completezza delle etichette del registro", () => {
  const root = process.cwd();
  const read = (file: string) => readFileSync(join(root, file), "utf8");
  const found = new Set<string>();
  for (const file of [
    "src/modules/platform/platform.service.ts",
    "src/modules/platform/organization-create.service.ts",
    "src/modules/platform/owner-invitation.service.ts",
    "src/modules/registration/registration.create.ts",
    "src/modules/subscriptions/subscription.service.ts",
    "src/modules/support/support.session.service.ts",
  ]) {
    const text = read(file);
    for (const m of text.matchAll(/platformAction:[^,}\n]*/g)) {
      for (const k of m[0].matchAll(/"([a-z_]+\.[a-z_]+)"/g)) found.add(k[1]!);
    }
    for (const m of text.matchAll(/recordPlatformAudit\(\s*(?:\w+,\s*)?\{[^}]*?\baction:\s*"([a-z_]+\.[a-z_]+)"/g)) {
      found.add(m[1]!);
    }
  }
  for (const m of read("scripts/platform-admin.mjs").matchAll(/audit\("([a-z_]+\.[a-z_]+)"/g)) found.add(m[1]!);

  it("trova le azioni scritte nel codice", () => {
    expect(found.size).toBeGreaterThan(12);
  });

  it.each([...found])("%s ha un nome italiano", (action) => {
    expect(ACTION_LABELS[action]).toBeDefined();
  });
});

describe("tono delle azioni della registrazione", () => {
  it("la chiusura ha un tono esplicito, come lo spegnimento del supporto", () => {
    expect(actionTone("registration.closed")).toBe("danger");
    expect(actionTone("registration.closed")).toBe(actionTone("support.access_disabled"));
  });
});
