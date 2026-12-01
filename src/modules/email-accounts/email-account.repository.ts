import { prisma } from "@/lib/db";
import type { EmailAccountData } from "./email-account.types";

const ROW_SELECT = {
  id: true,
  userId: true,
  label: true,
  emailAddress: true,
  imapHost: true,
  imapPort: true,
  smtpHost: true,
  smtpPort: true,
  syncEnabled: true,
  lastSyncAt: true,
  createdAt: true,
} as const;

export async function listForUser(userId: string): Promise<EmailAccountData[]> {
  return prisma.emailAccount.findMany({
    where: { userId, deletedAt: null },
    orderBy: { createdAt: "desc" },
    select: ROW_SELECT,
  });
}

export async function findById(id: string): Promise<EmailAccountData | null> {
  return prisma.emailAccount.findFirst({
    where: { id, deletedAt: null },
    select: ROW_SELECT,
  });
}

export async function findByIdWithPassword(
  id: string,
): Promise<(EmailAccountData & { encryptedPassword: string }) | null> {
  return prisma.emailAccount.findFirst({
    where: { id, deletedAt: null },
    select: { ...ROW_SELECT, encryptedPassword: true },
  });
}

export async function findByEmail(
  userId: string,
  emailAddress: string,
): Promise<{ id: string } | null> {
  return prisma.emailAccount.findFirst({
    where: { userId, emailAddress, deletedAt: null },
    select: { id: true },
  });
}

export async function create(data: {
  userId: string;
  label: string;
  emailAddress: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  encryptedPassword: string;
}): Promise<EmailAccountData> {
  return prisma.emailAccount.create({
    data,
    select: ROW_SELECT,
  });
}

export async function update(
  id: string,
  data: {
    label?: string;
    imapHost?: string;
    imapPort?: number;
    smtpHost?: string;
    smtpPort?: number;
    encryptedPassword?: string;
    syncEnabled?: boolean;
  },
): Promise<EmailAccountData> {
  return prisma.emailAccount.update({
    where: { id },
    data,
    select: ROW_SELECT,
  });
}

export async function updateLastSync(id: string, lastSyncAt: Date): Promise<void> {
  await prisma.emailAccount.update({
    where: { id },
    data: { lastSyncAt },
  });
}

export async function resetLastSync(id: string): Promise<void> {
  await prisma.emailAccount.update({
    where: { id },
    data: { lastSyncAt: null },
  });
}

export async function softDelete(id: string): Promise<void> {
  await prisma.emailAccount.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}

/** Gli account con la sync attiva dell'azienda corrente (l'estensione filtra per azienda). */
export async function listSyncEnabled(): Promise<
  (EmailAccountData & { encryptedPassword: string })[]
> {
  return prisma.emailAccount.findMany({
    where: { syncEnabled: true, deletedAt: null },
    select: { ...ROW_SELECT, encryptedPassword: true },
  });
}
