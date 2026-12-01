import { randomUUID } from "node:crypto";
import { vi } from "vitest";
import { afterEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { Role } from "@/generated/prisma/client";
import { isStaleAfterPasswordChange } from "@/lib/auth/password-change";
import { platformDb } from "@/lib/db";
import { withOrganization } from "@/lib/organization-context";
import type { AuthUser } from "@/lib/permissions";
import { createTestOrganization, deleteTestOrganizations } from "@/tests/integration/organizations";
import { updateUser } from "./user.service";

const { sendSecurityNotice } = vi.hoisted(() => ({ sendSecurityNotice: vi.fn(async () => undefined) }));
vi.mock("@/modules/mailer/security-notice", () => ({ sendSecurityNotice }));

/**
 * Cambiare la password di un altro utente da `updateUser` chiude le sue sessioni gia' aperte
 * (`passwordChangedAt`) e gli manda l'avviso "password cambiata"; senza password nuova non succede niente.
 */

const orgIds: string[] = [];
const userIds: string[] = [];

afterEach(async () => {
  sendSecurityNotice.mockClear();
  await platformDb.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
  await platformDb.membership.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.userProfile.deleteMany({ where: { userId: { in: userIds } } });
  await platformDb.user.deleteMany({ where: { id: { in: userIds } } });
  await deleteTestOrganizations({ where: { id: { in: orgIds } } });
  orgIds.length = 0;
  userIds.length = 0;
});

async function scenario() {
  const org = await createTestOrganization({ data: { name: "ZIntegTest Password" } });
  orgIds.push(org.id);
  const make = async (nome: string, role: Role) => {
    const u = await platformDb.user.create({
      data: {
        name: `ZIntegTest ${nome}`,
        email: `zinteg.password.${nome.toLowerCase()}.${randomUUID()}@test.local`,
        memberships: { create: { organizationId: org.id, role } },
        profile: { create: {} },
      },
    });
    userIds.push(u.id);
    return u;
  };
  const owner = await make("Owner", Role.owner);
  const member = await make("Member", Role.member);
  const actor: AuthUser = { id: owner.id, role: Role.owner, isActive: true };
  return { org, owner, member, actor };
}

describe("updateUser e cambio password", () => {
  it("con la password nuova: passwordChangedAt, sessione precedente scaduta, avviso", async () => {
    const { org, member, actor } = await scenario();
    const loginAt = Date.now() - 60_000;
    await withOrganization(org.id, () =>
      updateUser(actor, { userId: member.id, name: member.name, email: member.email, role: Role.member, isActive: true, newPassword: "una-password-nuova-2026!" }),
    );
    const dopo = await platformDb.user.findUniqueOrThrow({ where: { id: member.id } });
    expect(dopo.passwordChangedAt).not.toBeNull();
    expect(isStaleAfterPasswordChange(dopo.passwordChangedAt, loginAt)).toBe(true);
    expect(isStaleAfterPasswordChange(dopo.passwordChangedAt, Date.now() + 1000)).toBe(false);
    expect(sendSecurityNotice).toHaveBeenCalledWith(member.id, "password_changed");
  });

  it("senza password nuova: niente passwordChangedAt e niente avviso", async () => {
    const { org, member, actor } = await scenario();
    await withOrganization(org.id, () =>
      updateUser(actor, { userId: member.id, name: "ZIntegTest Nuovo Nome", email: member.email, role: Role.member, isActive: true, newPassword: "" }),
    );
    const dopo = await platformDb.user.findUniqueOrThrow({ where: { id: member.id } });
    expect(dopo.passwordChangedAt).toBeNull();
    expect(sendSecurityNotice).not.toHaveBeenCalled();
  });
});
