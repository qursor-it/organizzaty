import { beforeEach, describe, expect, it } from "vitest";
import { addPresence, clearPresence, getSnapshot } from "./presence";

const viewer = (userId: string) => ({
  userId,
  name: userId,
  color: "#123456",
  state: "viewing" as const,
  connectedAt: 1,
});

beforeEach(() => {
  clearPresence("note:a");
  clearPresence("note:b");
});

describe("presenza per azienda", () => {
  it("lo snapshot di un'azienda non contiene le stanze di un'altra", () => {
    addPresence("note:a", "s1", viewer("ua"), "org-a");
    addPresence("note:b", "s2", viewer("ub"), "org-b");

    expect(Object.keys(getSnapshot("org-a"))).toEqual(["note:a"]);
    expect(Object.keys(getSnapshot("org-b"))).toEqual(["note:b"]);
    expect(getSnapshot("org-c")).toEqual({});
  });

  it("svuotare una stanza la toglie da ogni snapshot", () => {
    addPresence("note:a", "s1", viewer("ua"), "org-a");
    clearPresence("note:a");
    expect(getSnapshot("org-a")).toEqual({});
  });
});
