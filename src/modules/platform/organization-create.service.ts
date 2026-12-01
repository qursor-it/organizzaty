import { z } from "zod";
import { generateToken, hashToken } from "@/lib/auth/token-hash";
import { ConflictError, RateLimitedError } from "@/lib/errors";
import { emailField } from "@/lib/email";
import { withOrganization } from "@/lib/organization-context";
import { asPlatform, type PlatformAdminActor } from "@/lib/platform/as-platform";
import { rateLimit } from "@/lib/rate-limit";
import { writeAuditLog } from "@/modules/audit/audit.service";
import { deliverPlatformInvitation, platformInviteUrl } from "@/modules/invitations/invitation.platform";
import { EmailAlreadyRegisteredError, INVITATION_TTL_MS } from "@/modules/invitations/invitation.service";
import { recordPlatformAudit } from "@/modules/platform/platform-audit";
import { invalidateEntitlements } from "@/modules/subscriptions/subscription.entitlements";
import { organizationOverridesSchema } from "@/modules/subscriptions/subscription.schema";
import { writeOrganizationOverrides } from "@/modules/subscriptions/subscription.service";
import * as repo from "./organization-create.repository";

/**
 * Creazione di un'azienda dal pannello con il suo primo owner su invito (B5a, task 11).
 * Azienda, impostazioni, abbonamento, invito e righe di `PlatformAuditLog` stanno in una sola
 * transazione su `platformDb`: o c'e' tutto o non c'e' niente. L'email e il registro del cliente
 * vengono dopo il commit (best effort, come in B4).
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const ACTIONS_PER_MINUTE = 60;
const TARGET_LIMIT = 3;

const createOrganizationSchema = z.object({
  name: z.string().trim().min(1, "Nome dell'azienda richiesto").max(120),
  ownerName: z.string().trim().min(1, "Nome del primo owner richiesto").max(120),
  ownerEmail: emailField("Email del primo owner non valida"),
  invoicingMode: z.enum(["azienda", "professionista"]),
  start: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("trial") }),
    z.object({ kind: z.literal("active"), periodEndsAt: z.date().nullable() }),
  ]),
  planKey: z.string().trim().min(1).max(60).optional(),
  limits: organizationOverridesSchema.optional(),
});

export type CreateOrganizationInput = z.input<typeof createOrganizationSchema>;

export interface CreateOrganizationResult {
  organizationId: string;
  /** `link` solo se l'SMTP non e' configurato: si mostra una volta sola. */
  invitation: { link: string | null; emailSent: boolean };
}

async function consumeLimits(admin: PlatformAdminActor, email: string): Promise<void> {
  const checks: [string, number, number][] = [
    [`platform:action:${admin.id}`, ACTIONS_PER_MINUTE, 60_000],
    [`invite:platform-target:${email}`, TARGET_LIMIT, DAY_MS],
  ];
  for (const [key, limit, windowMs] of checks) {
    const result = await rateLimit(key, limit, windowMs);
    if (!result.ok) throw new RateLimitedError("Troppe richieste: riprova piu' tardi.", result.retryAfterMs);
  }
}

export async function createOrganizationWithOwner(
  admin: PlatformAdminActor,
  rawInput: CreateOrganizationInput,
  now: Date = new Date(),
): Promise<CreateOrganizationResult> {
  const input = createOrganizationSchema.parse(rawInput);
  if (input.start.kind === "active" && input.start.periodEndsAt && input.start.periodEndsAt.getTime() <= now.getTime()) {
    throw new Error("La fine del periodo deve essere futura: un'azienda gia' scaduta nascerebbe bloccata");
  }
  // Senza APP_URL l'invito non si potrebbe aprire: meglio dirlo prima di creare l'azienda.
  if (platformInviteUrl("x") === null) {
    throw new ConflictError("Non e' possibile creare il link dell'invito: l'indirizzo dell'app (APP_URL) non e' impostato sul server.");
  }
  await consumeLimits(admin, input.ownerEmail);

  const token = generateToken();
  const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);

  const created = await asPlatform(admin, () =>
    repo.inTransaction(async (tx) => {
      await repo.lockEmail(tx, input.ownerEmail);
      if (await repo.emailHasAccount(tx, input.ownerEmail)) throw new EmailAlreadyRegisteredError();
      if (await repo.hasPendingPlatformInvitation(tx, input.ownerEmail, now)) {
        throw new ConflictError("C'e' gia' un invito in attesa per questo indirizzo: aspetta che venga accettato o scada.");
      }

      const settings = await repo.findSettings(tx);
      if (!settings) throw new Error("Riga PlatformSettings mancante");
      const planKey = input.planKey ?? settings.defaultPlanKey;
      const plan = await repo.findPlan(tx, planKey);
      if (!plan) throw new Error(`Fascia sconosciuta: ${planKey}`);

      const organization = await repo.insertOrganization(tx, { name: input.name, invoicingMode: input.invoicingMode, now });
      await repo.insertSubscription(
        tx,
        input.start.kind === "trial"
          ? {
              organizationId: organization.id,
              planId: plan.id,
              status: "trial",
              trialEndsAt: new Date(now.getTime() + settings.trialDays * DAY_MS),
            }
          : {
              organizationId: organization.id,
              planId: plan.id,
              status: "active",
              currentPeriodEndsAt: input.start.periodEndsAt,
            },
      );
      if (input.limits) await writeOrganizationOverrides(organization.id, input.limits, tx);

      const invitation = await repo.insertOwnerInvitation(tx, {
        organizationId: organization.id,
        email: input.ownerEmail,
        name: input.ownerName,
        tokenHash: hashToken(token),
        expiresAt,
        invitedById: admin.id,
      });

      await recordPlatformAudit(
        {
          actor: admin,
          action: "organization.created",
          organizationId: organization.id,
          entityType: "Organization",
          entityId: organization.id,
          after: {
            name: organization.name,
            planKey,
            invoicingMode: input.invoicingMode,
            start: input.start.kind,
            periodEndsAt: input.start.kind === "active" ? input.start.periodEndsAt : null,
            ownerEmail: input.ownerEmail,
          },
        },
        tx,
      );
      await recordPlatformAudit(
        {
          actor: admin,
          action: "invitation.issued",
          organizationId: organization.id,
          entityType: "Invitation",
          entityId: invitation.id,
          after: { email: input.ownerEmail, role: "owner" },
        },
        tx,
      );
      return { organizationId: organization.id, organizationName: organization.name, invitationId: invitation.id };
    }),
  );

  invalidateEntitlements(created.organizationId);
  // Nel registro del nuovo cliente l'autore e' il sistema: l'amministratore non e' un suo utente.
  await withOrganization(created.organizationId, () =>
    writeAuditLog({
      userId: null,
      action: "invitation.sent",
      entityType: "Invitation",
      entityId: created.invitationId,
      after: { email: input.ownerEmail, role: "owner" },
    }),
  );

  const delivery = await deliverPlatformInvitation({
    invitationId: created.invitationId,
    token,
    organizationName: created.organizationName,
    ownerName: input.ownerName,
    ownerEmail: input.ownerEmail,
  });
  return { organizationId: created.organizationId, invitation: delivery };
}
