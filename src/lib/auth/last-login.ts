import { platformDb } from "@/lib/db";

/** Scrive `User.lastLoginAt`. Best effort: un errore non deve mai fermare un login. */
export async function recordLastLogin(userId: unknown): Promise<void> {
  if (typeof userId !== "string" || userId === "") return;
  try {
    await platformDb.user.update({ where: { id: userId }, data: { lastLoginAt: new Date() }, select: { id: true } });
  } catch (error) {
    console.error("[login] lastLoginAt non aggiornato:", error instanceof Error ? error.name : "errore");
  }
}
