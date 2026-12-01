import { describe, it, expect } from "vitest";
import { resolveTheme } from "./resolve";

describe("resolveTheme", () => {
  it("utente non autenticato → sempre system", () => {
    expect(
      resolveTheme({
        isAuthenticated: false,
        userPreferred: "dark",
        appDefault: "light",
      }),
    ).toBe("system");
  });

  it("preferenza utente prevale sul default applicazione", () => {
    expect(
      resolveTheme({
        isAuthenticated: true,
        userPreferred: "dark",
        appDefault: "light",
      }),
    ).toBe("dark");
  });

  it("senza preferenza utente usa il default applicazione", () => {
    expect(
      resolveTheme({
        isAuthenticated: true,
        userPreferred: null,
        appDefault: "light",
      }),
    ).toBe("light");
  });

  it("senza preferenza né default applicazione usa system", () => {
    expect(
      resolveTheme({ isAuthenticated: true, userPreferred: null, appDefault: null }),
    ).toBe("system");
  });
});
