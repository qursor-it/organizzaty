// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { DataTablePagination } from "./data-table-pagination";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

afterEach(() => cleanup());

describe("DataTablePagination", () => {
  it("mantiene pageSize nei link di pagina anche se non e nei searchParams", () => {
    render(
      <DataTablePagination page={1} pageSize={50} total={200} basePath="/x" searchParams={{}} />,
    );
    const href = screen.getByLabelText("Pagina successiva").getAttribute("href")!;
    const qs = new URLSearchParams(href.split("?")[1]);
    expect(qs.get("pageSize")).toBe("50");
    expect(qs.get("page")).toBe("2");
  });
});
