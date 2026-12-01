import { redirect } from "next/navigation";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { isOwner } from "@/lib/permissions";
import { listInvitations } from "@/modules/invitations/invitation.service";
import {
  canChangeRole,
  canListUsers,
  canManageModuleAccess,
  canManageUsers,
} from "@/modules/users/user.permissions";
import {
  isTrialUserRestricted,
  listModuleAccessForUsers,
  listUsers,
} from "@/modules/users/user.service";
import { InvitationsPanel } from "./invitations-panel";
import { InviteByEmailDialog } from "./invite-by-email-dialog";
import { CreateUserWithPasswordDialog } from "./create-user-with-password-dialog";
import { UserList } from "./user-list";
import { PageHeader } from "@/app/dashboard/_components/page-header";

export default async function UtentiPage() {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login");

  if (!canListUsers(actor)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accesso negato</CardTitle>
          <CardDescription>
            Non hai i permessi per visualizzare gli utenti.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const users = await listUsers(actor);
  const manage = canManageUsers(actor);
  const actorIsOwner = isOwner(actor);
  const trialRestricted = manage ? await isTrialUserRestricted() : false;
  const invitations = manage ? await listInvitations(actor) : [];
  // Griglia permessi per-modulo: solo l'owner la vede/modifica, e solo per
  // utenti non-owner (l'owner bypassa sempre, non ha righe da mostrare).
  const moduleAccessByUser = actorIsOwner
    ? await listModuleAccessForUsers(
        actor,
        users.filter((u) => u.role !== "owner").map((u) => u.id),
      )
    : {};

  return (
    <div className="space-y-6">
      <PageHeader
        title="Utenti"
        description={
          <>
            {users.length} {users.length === 1 ? "utente" : "utenti"} ·{" "}
            {manage ? "Clicca una riga per modificare." : "Solo visualizzazione."}
          </>
        }
        actions={
          manage ? (
            <div className="flex flex-wrap items-center gap-2">
              <InviteByEmailDialog
                canChooseRole={canChangeRole(actor)}
                canGrantModules={canManageModuleAccess(actor)}
              />
              {canChangeRole(actor) ? <CreateUserWithPasswordDialog restricted={trialRestricted} /> : null}
            </div>
          ) : undefined
        }
      />

      <UserList
        users={users}
        canManage={manage}
        actorIsOwner={actorIsOwner}
        emailLocked={trialRestricted}
        moduleAccessByUser={moduleAccessByUser}
      />

      {manage ? <InvitationsPanel invitations={invitations} /> : null}
    </div>
  );
}
