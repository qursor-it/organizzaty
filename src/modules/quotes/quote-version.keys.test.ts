import { describe, expect, it } from "vitest";
import { keyScopeOfSnapshot } from "./quote-version.keys";

describe("keyScopeOfSnapshot", () => {
  it("una versione con chiavi senza prefisso resta sulle sue chiavi (scope null)", () => {
    expect(
      keyScopeOfSnapshot(
        { clientLogoKey: "quotes/q1/versions/1/client-logo.png", brandLogoKey: "quotes/q1/versions/1/brand-logo.svg" },
        "org-a",
      ),
    ).toBeNull();
  });

  it("una versione con chiavi col prefisso dell'azienda usa l'azienda", () => {
    expect(
      keyScopeOfSnapshot({ brandLogoKey: "org/org-a/quotes/q1/versions/1/brand-logo.svg" }, "org-a"),
    ).toBe("org-a");
  });

  it("senza asset (documento senza loghi) la versione è nuova: scope = azienda", () => {
    expect(keyScopeOfSnapshot(undefined, "org-a")).toBe("org-a");
    expect(keyScopeOfSnapshot({}, "org-a")).toBe("org-a");
    expect(keyScopeOfSnapshot({ brandLogoExternalUrl: "https://x.test/l.png" }, "org-a")).toBe("org-a");
  });
});
