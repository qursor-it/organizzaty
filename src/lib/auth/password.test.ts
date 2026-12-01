import { describe, it, expect } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/auth/password";

describe("password hashing", () => {
  it("verifica la password corretta", async () => {
    const hash = await hashPassword("S3gr3t0!");
    expect(hash).not.toBe("S3gr3t0!");
    expect(await verifyPassword("S3gr3t0!", hash)).toBe(true);
  });

  it("rifiuta una password errata", async () => {
    const hash = await hashPassword("S3gr3t0!");
    expect(await verifyPassword("sbagliata", hash)).toBe(false);
  });
});
