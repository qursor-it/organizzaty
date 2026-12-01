import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ requireUser: vi.fn().mockResolvedValue({ id: "u1" }) }));
vi.mock("@/modules/settings/settings.service", () => ({ getSettings: vi.fn() }));
vi.mock("@/modules/users/user.service", () => ({
  updateProfile: vi.fn(),
  setSignature: vi.fn(),
  removeSignature: vi.fn(),
}));
vi.mock("@/modules/api-tokens/apitoken.service", () => ({ createToken: vi.fn(), revokeToken: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/app/dashboard/_components/logout-action", () => ({ logoutAction: vi.fn() }));

import { getSettings } from "@/modules/settings/settings.service";
import { updateProfile } from "@/modules/users/user.service";
import { createToken } from "@/modules/api-tokens/apitoken.service";
import { createTokenAction, generateMyMcpUrlAction, updateProfileAction } from "./actions";

afterEach(() => vi.clearAllMocks());

async function salva(mode: "professionista" | "azienda", fields: Record<string, string>) {
  vi.mocked(getSettings).mockResolvedValue({ invoicingMode: mode } as never);
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  await updateProfileAction({}, fd);
  return vi.mocked(updateProfile).mock.calls.at(-1)?.[2] as Record<string, string>;
}

describe("updateProfileAction", () => {
  it("salva i campi del form inviato, vuoti compresi (vuoto = azzera), e non tocca gli altri", async () => {
    const data = await salva("professionista", { firstName: "Mario", vatNumber: "IT123", iban: "" });
    expect(data).toEqual({ firstName: "Mario", vatNumber: "IT123", iban: "" });
  });

  it("azienda: i dati fiscali non si salvano nemmeno se arrivano; la persona sì", async () => {
    const data = await salva("azienda", {
      firstName: "Mario",
      vatNumber: "IT123",
      iban: "IT00",
      discordUserId: "123",
      preferredTheme: "dark",
    });
    expect(data).toEqual({ firstName: "Mario", discordUserId: "123", preferredTheme: "dark" });
  });
});

describe("createTokenAction", () => {
  it.each([
    ["on", "mcp", "/api/mcp/k/hub_x"],
    [null, "api", undefined],
  ])("soloConnettore=%s → token %s, URL del connettore solo per mcp", async (box, kind, url) => {
    vi.mocked(createToken).mockResolvedValue({ token: "hub_x" } as never);
    const fd = new FormData();
    fd.set("name", "Claude");
    if (box) fd.set("soloConnettore", box);
    const state = await createTokenAction({}, fd);
    expect(vi.mocked(createToken).mock.calls[0][1]).toMatchObject({ kind });
    expect(state.token).toBe("hub_x");
    if (url) expect(state.url).toMatch(new RegExp(`${url}$`));
    else expect(state.url).toBeUndefined();
  });
});

describe("generateMyMcpUrlAction", () => {
  it("emette un token mcp per chi preme e ne restituisce l'URL del connettore", async () => {
    vi.mocked(createToken).mockResolvedValue({ token: "hub_y" } as never);
    const state = await generateMyMcpUrlAction();
    expect(vi.mocked(createToken).mock.calls[0][1]).toMatchObject({ kind: "mcp" });
    expect(state.url).toMatch(/\/api\/mcp\/k\/hub_y$/);
  });
});
