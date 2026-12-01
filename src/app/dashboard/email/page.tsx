import { redirect } from "next/navigation";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { canReadClients } from "@/modules/clients/client.permissions";
import { listClientOptions } from "@/modules/clients/client.service";
import { canManageEmailAccounts } from "@/modules/email-accounts/email-account.permissions";
import { emailInboxQuerySchema } from "@/modules/email-accounts/email-account.schema";
import {
  listEmailAccountsOverview,
  listEmailInbox,
} from "@/modules/email-accounts/email-account.service";
import { canManageLeads, canReadLeads } from "@/modules/leads/lead.permissions";
import { listLeadOptions } from "@/modules/leads/lead.service";
import { EmailInbox } from "./email-inbox";

export default async function EmailPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (!canManageEmailAccounts(user)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Accesso negato</CardTitle>
          <CardDescription>Non hai i permessi per usare le email dalla board.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const sp = await searchParams;
  const query = emailInboxQuerySchema.parse(sp);
  const [accounts, inbox, clients, leads] = await Promise.all([
    listEmailAccountsOverview(user),
    listEmailInbox(user, sp),
    canReadClients(user) ? listClientOptions(user) : [],
    canReadLeads(user) ? listLeadOptions(user) : [],
  ]);

  return (
    <EmailInbox
      accounts={accounts}
      inbox={inbox}
      filters={{ q: query.q, dir: query.dir, match: query.match, account: query.account }}
      targets={{ clients, leads }}
      canCreateLead={canManageLeads(user)}
      now={new Date()}
    />
  );
}
