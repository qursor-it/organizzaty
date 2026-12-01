import { ConflictError, NotFoundError } from "@/lib/errors";
import { requirePermission, type AuthUser } from "@/lib/permissions";
import * as tagRepo from "./tag.repository";
import { canManageTags, canReadTags } from "./tag.permissions";
import {
  assignTagSchema,
  createTagSchema,
  updateTagSchema,
} from "./tag.schema";
import type { TagEntityType, TagRecord } from "./tag.types";

export async function listTags(actor: AuthUser): Promise<TagRecord[]> {
  requirePermission(canReadTags(actor));
  return tagRepo.list();
}

export async function createTag(
  actor: AuthUser,
  input: unknown,
): Promise<TagRecord> {
  requirePermission(canManageTags(actor), "Solo owner/admin");
  const data = createTagSchema.parse(input);
  const existing = await tagRepo.findByNameInsensitive(data.name);
  if (existing) throw new ConflictError("Esiste già un tag con questo nome");
  return tagRepo.create(data);
}

/** Trova un tag per nome (case-insensitive) o lo crea. */
export async function findOrCreateTag(
  actor: AuthUser,
  name: string,
): Promise<TagRecord> {
  requirePermission(canManageTags(actor), "Solo owner/admin");
  // Stessa validazione di createTag (trim + max 60): findOrCreateTag è una
  // porta di creazione a tutti gli effetti e non deve accettare nomi che il
  // gemello rifiuterebbe.
  const { name: trimmed } = createTagSchema.pick({ name: true }).parse({ name });
  const existing = await tagRepo.findByNameInsensitive(trimmed);
  return existing ?? tagRepo.create({ name: trimmed });
}

export async function updateTag(
  actor: AuthUser,
  id: string,
  input: unknown,
): Promise<TagRecord> {
  requirePermission(canManageTags(actor), "Solo owner/admin");
  const data = updateTagSchema.parse(input);
  if (data.name) {
    const dup = await tagRepo.findByNameInsensitive(data.name);
    if (dup && dup.id !== id) {
      throw new ConflictError("Esiste già un tag con questo nome");
    }
  }
  return tagRepo.update(id, data);
}

export async function deleteTag(actor: AuthUser, id: string): Promise<void> {
  requirePermission(canManageTags(actor), "Solo owner/admin");
  const tag = await tagRepo.findById(id);
  if (!tag) throw new NotFoundError("Tag non trovato");
  await tagRepo.remove(id);
}

export async function assignTag(
  actor: AuthUser,
  tagId: string,
  input: unknown,
): Promise<void> {
  requirePermission(canManageTags(actor), "Solo owner/admin");
  const { entityType, entityId } = assignTagSchema.parse(input);
  const tag = await tagRepo.findById(tagId);
  if (!tag) throw new NotFoundError("Tag non trovato");
  await tagRepo.assign(tagId, entityType, entityId);
}

export async function unassignTag(
  actor: AuthUser,
  tagId: string,
  input: unknown,
): Promise<void> {
  requirePermission(canManageTags(actor), "Solo owner/admin");
  const { entityType, entityId } = assignTagSchema.parse(input);
  await tagRepo.unassign(tagId, entityType, entityId);
}

export async function getTagsForEntity(
  actor: AuthUser,
  entityType: TagEntityType,
  entityId: string,
): Promise<TagRecord[]> {
  requirePermission(canReadTags(actor));
  return tagRepo.listForEntity(entityType, entityId);
}
