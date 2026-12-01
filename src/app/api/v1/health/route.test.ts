import { describe, it, expect } from "vitest";
import { parseJsonResponse } from "@/tests/helpers/request";
import { GET } from "./route";

describe("GET /api/v1/health", () => {
  it("200 with { data: { status: 'ok' } }", async () => {
    const { status, body } = await parseJsonResponse(await GET());
    expect(status).toBe(200);
    expect(body).toHaveProperty("data");
    expect(body.data).toEqual({ status: "ok" });
  });
});
