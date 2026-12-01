// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { SupplierAutocomplete } from "./supplier-autocomplete";

describe("SupplierAutocomplete", () => {
  it("dentro un dialog apre la lista fuori dal dialog e la selezione compila il campo", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Nuova spesa</DialogTitle>
          <SupplierAutocomplete suppliers={["Amazon", "Aruba"]} />
        </DialogContent>
      </Dialog>,
    );

    const input = screen.getByRole("textbox") as HTMLInputElement;
    fireEvent.focus(input);
    const option = screen.getByRole("button", { name: "Aruba" });

    // Portal: la lista non sta nel dialog, quindi lo scroll del dialog non la taglia.
    expect(screen.getByRole("dialog", { name: "Nuova spesa" }).contains(option)).toBe(false);

    fireEvent.mouseDown(option);
    expect(input.value).toBe("Aruba");
  });
});
