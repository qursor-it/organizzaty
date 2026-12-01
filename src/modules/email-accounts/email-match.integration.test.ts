import { afterEach, beforeEach, describe, expect, it } from "@/tests/integration/vitest-organization";
import { prisma } from "@/lib/db";
import { matchEmailToEntity, suggestEntityByDomain } from "./email-match";

/**
 * Integration test del suggerimento per dominio e del match sui contatti dei
 * lead, su PostgreSQL reale. Ogni test usa un dominio univoco, così le righe
 * già presenti nel DB condiviso non entrano nei risultati.
 */

let domain: string;
let clientIds: string[] = [];
let leadIds: string[] = [];
let contactIds: string[] = [];

beforeEach(() => {
  domain = `integ-${Date.now()}-${Math.random().toString(36).slice(2)}.it`;
  clientIds = [];
  leadIds = [];
  contactIds = [];
});

afterEach(async () => {
  await prisma.clientContact.deleteMany({ where: { id: { in: contactIds } } });
  await prisma.lead.deleteMany({ where: { id: { in: leadIds } } });
  await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
});

async function cliente(name: string, primaryEmail?: string) {
  const c = await prisma.client.create({ data: { name, primaryEmail } });
  clientIds.push(c.id);
  return c;
}

async function contatto(owner: { clientId?: string; leadId?: string }, email: string) {
  const c = await prisma.clientContact.create({ data: { ...owner, firstName: "Anna", email } });
  contactIds.push(c.id);
  return c;
}

describe("suggestEntityByDomain", () => {
  it("propone l'unico cliente con un indirizzo sullo stesso dominio", async () => {
    const c = await cliente("Dolce Vita", `info@${domain}`);

    expect(await suggestEntityByDomain(`amministrazione@${domain}`)).toEqual({
      kind: "client",
      id: c.id,
      name: "Dolce Vita",
    });
  });

  it("trova il cliente anche da un contatto", async () => {
    const c = await cliente("Ferrari");
    await contatto({ clientId: c.id }, `giulia@${domain}`);

    expect((await suggestEntityByDomain(`acquisti@${domain}`))?.id).toBe(c.id);
  });

  it("con due candidati sullo stesso dominio non propone niente", async () => {
    await cliente("Uno", `a@${domain}`);
    const lead = await prisma.lead.create({
      data: { name: "Sara", companyName: "Due", email: `b@${domain}` },
    });
    leadIds.push(lead.id);

    expect(await suggestEntityByDomain(`c@${domain}`)).toBeNull();
  });
});

describe("matchEmailToEntity", () => {
  it("abbina un indirizzo salvato fra i contatti di un lead", async () => {
    const lead = await prisma.lead.create({ data: { name: "Sara", companyName: "Nova" } });
    leadIds.push(lead.id);
    await contatto({ leadId: lead.id }, `sara@${domain}`);

    expect(await matchEmailToEntity(`Sara@${domain.toUpperCase()}`)).toEqual({ leadId: lead.id });
  });
});
