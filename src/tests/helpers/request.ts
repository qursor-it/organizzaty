import { NextRequest } from "next/server";

interface MockRequestOptions {
  method?: string;
  url?: string;
  body?: unknown;
  headers?: Record<string, string>;
  searchParams?: Record<string, string>;
}

export function createMockRequest(options: MockRequestOptions = {}): NextRequest {
  const {
    method = "GET",
    url = "http://localhost:3000/api/v1/test",
    body,
    headers = {},
    searchParams,
  } = options;

  let fullUrl = url;
  if (searchParams) {
    const params = new URLSearchParams(searchParams);
    fullUrl = `${url}?${params.toString()}`;
  }

  const reqInit: { method: string; headers: Record<string, string>; body?: string } = {
    method,
    headers: {
      "content-type": "application/json",
      ...headers,
    },
  };

  if (body !== undefined && method !== "GET" && method !== "HEAD") {
    reqInit.body = JSON.stringify(body);
  }

  return new NextRequest(fullUrl, reqInit);
}

export async function parseJsonResponse(
  response: Response,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const status = response.status;
  const body = (await response.json()) as Record<string, unknown>;
  return { status, body };
}
