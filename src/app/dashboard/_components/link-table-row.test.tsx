// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { createPortal } from "react-dom";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LinkTableRow } from "./link-table-row";

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, prefetch: vi.fn() }),
}));

afterEach(() => cleanup());
beforeEach(() => pushMock.mockClear());

function renderRow() {
  render(
    <table>
      <tbody>
        <LinkTableRow href="/dashboard/fatture/f1">
          <td>FT-1</td>
          <td>
            <button type="button">Azioni</button>
          </td>
          <td>{createPortal(<div>Overlay dialog</div>, document.body)}</td>
        </LinkTableRow>
      </tbody>
    </table>,
  );
}

describe("LinkTableRow", () => {
  it("click su una cella qualsiasi apre il dettaglio", () => {
    renderRow();
    fireEvent.click(screen.getByText("FT-1"));
    expect(pushMock).toHaveBeenCalledWith("/dashboard/fatture/f1");
  });

  it.each(["Azioni", "Overlay dialog"])("click su %s non apre la riga", (label) => {
    renderRow();
    fireEvent.click(screen.getByText(label));
    expect(pushMock).not.toHaveBeenCalled();
  });
});
