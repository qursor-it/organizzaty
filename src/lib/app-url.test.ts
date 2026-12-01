import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { appUrl } from "./app-url";

describe("appUrl", () => {
  const originalUrl = process.env.APP_URL;

  beforeEach(() => {
    process.env.APP_URL = "https://hub.qursor.it";
  });

  afterEach(() => {
    process.env.APP_URL = originalUrl;
  });

  it("concatena base e path", () => {
    expect(appUrl("/dashboard/task/HUB-1")).toBe(
      "https://hub.qursor.it/dashboard/task/HUB-1",
    );
  });

  it("aggiunge lo slash iniziale se mancante", () => {
    expect(appUrl("dashboard/task/HUB-1")).toBe(
      "https://hub.qursor.it/dashboard/task/HUB-1",
    );
  });

  it("rimuove lo slash finale dalla base", () => {
    process.env.APP_URL = "https://hub.qursor.it/";
    expect(appUrl("/dashboard/task/HUB-1")).toBe(
      "https://hub.qursor.it/dashboard/task/HUB-1",
    );
  });

  it("usa localhost come fallback se APP_URL non è impostata", () => {
    delete process.env.APP_URL;
    expect(appUrl("/x")).toBe("http://localhost:3000/x");
  });
});
