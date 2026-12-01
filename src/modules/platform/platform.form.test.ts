import { describe, expect, it } from "vitest";
import { decimalField } from "./platform.form";

describe("decimalField", () => {
  it("senza decimali accetta solo interi", () => {
    expect(decimalField("12", 0, "X")).toBe(12);
    expect(decimalField("", 0, "X")).toBeNull();
    for (const bad of ["12.5", "12.55", "12.555", "abc"]) expect(() => decimalField(bad, 0, "X")).toThrow("X: numero non valido");
  });

  it("con due decimali accetta fino a due cifre, con punto o virgola", () => {
    expect(decimalField("12", 2, "X")).toBe(12);
    expect(decimalField("12.5", 2, "X")).toBe(12.5);
    expect(decimalField("12,55", 2, "X")).toBe(12.55);
    expect(decimalField("", 2, "X")).toBeNull();
    expect(decimalField("  ", 2, "X")).toBeNull();
    for (const bad of ["12.555", "abc", "-1", "1e3"]) expect(() => decimalField(bad, 2, "X")).toThrow("X: numero non valido");
  });
});
