import { describe, it, expect } from "vitest";
import { isMobileUserAgent } from "./user-agent";

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36";
const ANDROID_FIREFOX =
  "Mozilla/5.0 (Android 14; Mobile; rv:126.0) Gecko/126.0 Firefox/126.0";
const DESKTOP_CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";
const DESKTOP_SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";
const ANDROID_TABLET =
  "Mozilla/5.0 (Linux; Android 14; SM-X910) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";

describe("isMobileUserAgent", () => {
  it("telefoni riconosciuti", () => {
    expect(isMobileUserAgent(IPHONE_SAFARI)).toBe(true);
    expect(isMobileUserAgent(ANDROID_CHROME)).toBe(true);
    expect(isMobileUserAgent(ANDROID_FIREFOX)).toBe(true);
  });

  it("desktop e tablet restano sulla dashboard standard", () => {
    expect(isMobileUserAgent(DESKTOP_CHROME)).toBe(false);
    expect(isMobileUserAgent(DESKTOP_SAFARI)).toBe(false);
    expect(isMobileUserAgent(ANDROID_TABLET)).toBe(false);
  });

  it("user-agent assente: default desktop", () => {
    expect(isMobileUserAgent(null)).toBe(false);
    expect(isMobileUserAgent(undefined)).toBe(false);
    expect(isMobileUserAgent("")).toBe(false);
  });
});
