// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { HostedFeaturesProvider, useHostedFeature } from "./hosted-features";

function Probe({ name }: { name: "planLimits" | "billing" }) {
  return <span>{useHostedFeature(name) ? "on" : "off"}</span>;
}

describe("useHostedFeature", () => {
  it("legge il valore passato al provider", () => {
    const view = render(
      <HostedFeaturesProvider value={{ planLimits: true }}>
        <Probe name="planLimits" />
        <Probe name="billing" />
      </HostedFeaturesProvider>,
    );
    expect(view.getAllByText("on")).toHaveLength(1);
    expect(view.getAllByText("off")).toHaveLength(1);
  });

  it("senza provider restituisce false", () => {
    const view = render(<Probe name="planLimits" />);
    expect(view.getByText("off")).toBeTruthy();
  });
});
