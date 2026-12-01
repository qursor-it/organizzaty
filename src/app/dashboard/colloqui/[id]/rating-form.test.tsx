// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("../actions", () => ({ rateInterviewAction: vi.fn(async () => ({})) }));

import { RatingForm } from "./rating-form";

function scoreInput(container: HTMLElement): HTMLInputElement {
  return container.querySelector('input[name="score"]') as HTMLInputElement;
}

describe("RatingForm", () => {
  it("senza stelle scelte non si salva; scelta una stella, il voto parte con quella", () => {
    const { container } = render(<RatingForm interviewId="i1" myRating={null} />);
    const salva = screen.getByRole("button", { name: "Salva voto" }) as HTMLButtonElement;
    expect(salva.disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "4 su 5" }));

    expect(salva.disabled).toBe(false);
    expect(scoreInput(container).value).toBe("4");
    expect(screen.getByRole("button", { name: "4 su 5" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("con un voto già dato riparte da quello e lo aggiorna", () => {
    const { container } = render(
      <RatingForm
        interviewId="i1"
        myRating={{ interviewId: "i1", userId: "u1", score: 2, comment: "Da rivedere", updatedAt: new Date() }}
      />,
    );
    expect(scoreInput(container).value).toBe("2");
    expect(screen.getByRole("button", { name: "Aggiorna voto" })).toBeTruthy();
  });
});
