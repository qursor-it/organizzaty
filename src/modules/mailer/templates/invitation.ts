import { formatDays, render, safeHeader, type Rendered } from "./layout";

export function renderInvitation(i: {
  inviterName: string;
  organizationName: string;
  inviteeName: string;
  url: string;
  expiresInDays: number;
}): Rendered {
  const inviter = safeHeader(i.inviterName);
  const org = safeHeader(i.organizationName);
  const invitee = safeHeader(i.inviteeName);
  return render(`${inviter} ti ha invitato su Organizzaty`, {
    heading: `Ciao ${invitee}, sei stato invitato`,
    paragraphs: [
      `${inviter} ti ha invitato a entrare in ${org} su Organizzaty.`,
      `Per accettare l'invito scegli una password. Il link vale ${formatDays(i.expiresInDays)}.`,
    ],
    button: { label: "Accetta l'invito", url: i.url },
    footnotes: ["Se non te lo aspettavi, ignora questa email: senza il tuo consenso non succede nulla."],
  });
}
