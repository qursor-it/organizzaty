// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { Building2, Contact, Target } from "lucide-react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const pathname = vi.hoisted(() => ({ value: "/dashboard" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.value }));

import { SidebarProvider } from "@/components/ui/sidebar";
import type { NavGroup } from "@/navigation/sidebar-items";
import { NavMain } from "./nav-main";

const GROUPS: NavGroup[] = [
  {
    id: 1,
    items: [
      {
        title: "Contatti",
        icon: Contact,
        subItems: [
          { title: "Clienti", url: "/dashboard/clienti", icon: Building2 },
          { title: "Clienti potenziali", url: "/dashboard/lead", icon: Target },
        ],
      },
    ],
  },
];

function renderNav(defaultOpen = true) {
  return render(
    <SidebarProvider defaultOpen={defaultOpen}>
      <NavMain items={GROUPS} />
    </SidebarProvider>,
  );
}

describe("NavMain, voce madre senza pagina", () => {
  beforeEach(() => {
    pathname.value = "/dashboard";
  });

  it("non è un link: cliccandola si aprono le sottovoci", () => {
    renderNav();
    expect(screen.queryByRole("link", { name: "Clienti" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Contatti" }));

    expect(screen.getByRole("link", { name: "Clienti" }).getAttribute("href")).toBe("/dashboard/clienti");
    expect(screen.getByRole("link", { name: "Clienti potenziali" })).toBeTruthy();
  });

  it("parte aperta sulla pagina di una sottovoce", () => {
    pathname.value = "/dashboard/lead/abc";
    renderNav();
    expect(screen.getByRole("link", { name: "Clienti potenziali" })).toBeTruthy();
  });
});
