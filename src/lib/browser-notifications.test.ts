import { describe, expect, it } from "vitest";
import { pickNewNotifications } from "./browser-notifications";

describe("pickNewNotifications", () => {
  it("tiene solo le non lette create dopo il cursore, dalla più vecchia", () => {
    const items = [
      { id: "c", readAt: null, createdAt: "2026-11-11T10:03:00.000Z" },
      { id: "read", readAt: "2026-11-11T10:04:00.000Z", createdAt: "2026-11-11T10:02:30.000Z" },
      { id: "b", readAt: null, createdAt: "2026-11-11T10:02:00.000Z" },
      { id: "same", readAt: null, createdAt: "2026-11-11T10:01:00.000Z" },
      { id: "old", readAt: null, createdAt: "2026-11-11T09:00:00.000Z" },
    ];
    expect(pickNewNotifications(items, "2026-11-11T10:01:00.000Z").map((n) => n.id)).toEqual(["b", "c"]);
  });
});
