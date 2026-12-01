import { appUrl } from "@/lib/app-url";
import { NotFoundError } from "@/lib/errors";
import { extractMentionIds, htmlToSnippet } from "@/lib/mentions";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import { canReadCandidates } from "@/modules/candidates/candidate.permissions";
import * as candidateRepo from "@/modules/candidates/candidate.repository";
import { candidateFullName } from "@/modules/candidates/candidate.service";
import { canReadClients } from "@/modules/clients/client.permissions";
import * as clientRepo from "@/modules/clients/client.repository";
import { notifyUsers } from "@/modules/notifications/notification.service";
import { canReadProjects } from "@/modules/projects/project.permissions";
import * as projectRepo from "@/modules/projects/project.repository";
import { canAccessTask } from "@/modules/tasks/task.permissions";
import { auditActor, writeAuditLog } from "@/modules/audit/audit.service";
import * as taskRepo from "@/modules/tasks/task.repository";
import * as commentRepo from "./comment.repository";
import { canComment, canDeleteComment, canReadComments } from "./comment.permissions";
import { createCommentSchema, listCommentsSchema } from "./comment.schema";
import type { CommentData, CommentEntityType } from "./comment.types";

/**
 * Autorizzazione per-entità: il permesso `comments:write` non basta, serve
 * poter accedere anche all'entità commentata. Senza questo controllo un member
 * leggerebbe/scriverebbe commenti su un task privato altrui o su clienti/
 * progetti che il suo livello di modulo gli nega. Stesse regole dei rispettivi
 * moduli (privacy vera sui task, lettura di modulo su clienti/progetti);
 * NotFoundError per non rivelare nemmeno l'esistenza dell'entità.
 */
async function requireEntityAccess(
  actor: AuthUser,
  entityType: CommentEntityType,
  entityId: string,
): Promise<void> {
  if (entityType === "task") {
    const task = await taskRepo.findById(entityId);
    if (!task || !canAccessTask(actor, task)) {
      throw new NotFoundError("Task non trovato");
    }
    return;
  }
  if (entityType === "project") {
    const project = await projectRepo.findById(entityId);
    if (!project || !canReadProjects(actor)) {
      throw new NotFoundError("Progetto non trovato");
    }
    return;
  }
  if (entityType === "candidate") {
    const candidate = await candidateRepo.findById(entityId);
    if (!candidate || !canReadCandidates(actor)) {
      throw new NotFoundError("Candidato non trovato");
    }
    return;
  }
  const client = await clientRepo.findById(entityId);
  if (!client || !canReadClients(actor)) {
    throw new NotFoundError("Cliente non trovato");
  }
}

export async function listComments(
  actor: AuthUser,
  input: unknown,
): Promise<CommentData[]> {
  requirePermission(canReadComments(actor));
  const { entityType, entityId, limit, order } = listCommentsSchema.parse(input);
  await requireEntityAccess(actor, entityType, entityId);
  return commentRepo.listForEntity(entityType, entityId, { limit, order });
}

export async function createComment(
  actor: AuthUser,
  input: unknown,
): Promise<CommentData> {
  requirePermission(canComment(actor));
  const data = createCommentSchema.parse(input);
  await requireEntityAccess(actor, data.entityType, data.entityId);
  const comment = await commentRepo.create({ ...data, authorId: actor.id });

  // Notifiche @mention / "commento su un task assegnato a te": best-effort,
  // non deve mai far fallire un commento già scritto (stessa dottrina di
  // notifyUsers/writeAuditLog altrove nell'app).
  try {
    await notifyCommentEvents(actor, comment);
  } catch (error) {
    console.error("[comments] notifica commento fallita:", error);
  }

  // Il corpo non entra nell'audit: identità e bersaglio bastano a dire chi ha
  // scritto dove, e il testo è già leggibile da chi vede l'entità commentata.
  await writeAuditLog({
    ...auditActor(actor),
    action: "comment.created",
    entityType: "Comment",
    entityId: comment.id,
    after: { entityType: comment.entityType, entityId: comment.entityId },
  });

  return comment;
}

/**
 * Risolve etichetta + URL assoluto dell'entità commentata (task/progetto/
 * cliente) e spedisce gli eventi `mention`/`task_comment` pertinenti.
 * Import cross-modulo dei repository: stesso precedente già stabilito da
 * notification.service (che importa user.repository) — niente giro dai
 * rispettivi *.service, qui serve solo la entità grezza per titolo/URL.
 */
async function notifyCommentEvents(actor: AuthUser, comment: CommentData): Promise<void> {
  const mentioned = extractMentionIds(comment.body);
  const anchor = `#comment-${comment.id}`;
  const entityType = comment.entityType as CommentEntityType;

  let entityLabel: string;
  let entityUrl: string;
  let assignedToId: string | null = null;
  let taskTitle = "";
  let taskCode: string | null = null;

  if (entityType === "task") {
    const task = await taskRepo.findById(comment.entityId);
    if (!task) return;
    entityLabel = task.title;
    entityUrl = appUrl(`/dashboard/task/${task.code ?? task.id}${anchor}`);
    assignedToId = task.assignedToId;
    taskTitle = task.title;
    taskCode = task.code;
  } else if (entityType === "project") {
    const project = await projectRepo.findById(comment.entityId);
    if (!project) return;
    entityLabel = project.name;
    entityUrl = appUrl(`/dashboard/progetti/${project.id}${anchor}`);
  } else if (entityType === "candidate") {
    const candidate = await candidateRepo.findById(comment.entityId);
    if (!candidate) return;
    entityLabel = candidateFullName(candidate);
    entityUrl = appUrl(`/dashboard/colloqui/${candidate.id}${anchor}`);
  } else {
    const client = await clientRepo.findById(comment.entityId);
    if (!client) return;
    entityLabel = client.name;
    entityUrl = appUrl(`/dashboard/clienti/${client.id}${anchor}`);
  }

  if (mentioned.length > 0) {
    await notifyUsers(
      {
        type: "mention",
        entityType,
        entityId: comment.entityId,
        entityLabel,
        url: entityUrl,
        mentionedUserIds: mentioned,
        actorUserId: actor.id,
      },
      { actorId: actor.id },
    );
  }

  // "Commento su un task assegnato a te": solo se l'assegnatario non è
  // l'autore e non è già stato notificato come mention diretta (niente
  // doppia notifica per lo stesso commento).
  if (assignedToId && assignedToId !== actor.id && !mentioned.includes(assignedToId)) {
    await notifyUsers(
      {
        type: "task_comment",
        taskId: comment.entityId,
        taskTitle,
        taskCode,
        taskUrl: entityUrl,
        commentId: comment.id,
        snippet: htmlToSnippet(comment.body),
        assignedToUserId: assignedToId,
        authorUserId: actor.id,
      },
      { actorId: actor.id },
    );
  }
}

export async function deleteComment(actor: AuthUser, id: string): Promise<void> {
  const existing = await commentRepo.findById(id);
  if (!existing) throw new NotFoundError("Commento non trovato");
  requirePermission(
    canDeleteComment(actor, existing.authorId),
    "Non puoi cancellare questo commento",
  );
  await commentRepo.softDelete(id);
  await writeAuditLog({
    ...auditActor(actor),
    action: "comment.deleted",
    entityType: "Comment",
    entityId: id,
    before: { authorId: existing.authorId },
  });
}
