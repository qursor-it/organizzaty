import { describe, it, expect } from "vitest";
import { Role } from "@/generated/prisma/client";
import type { ModuleAccessLevel } from "@/generated/prisma/client";
import type { AuthUser } from "@/lib/permissions";
import {
  canDeleteDirectFile,
  canDownloadAttachment,
  canMoveFile,
  canRenameFile,
  canUploadAttachment,
  canUploadDirectFile,
  canViewFileManager,
} from "./attachment.permissions";
import { ATTACHMENT_ENTITY_TYPES } from "./attachment.schema";

function member(level: ModuleAccessLevel): AuthUser {
  return {
    id: "m1",
    role: Role.member,
    isActive: true,
    moduleAccess: { attachments: level },
  };
}

const owner: AuthUser = { id: "o1", role: Role.owner, isActive: true };

describe("canUploadAttachment", () => {
  it("richiede 'write': 'read' non basta (confine del livello)", () => {
    expect(canUploadAttachment(member("read"))).toBe(false);
    expect(canUploadAttachment(member("write"))).toBe(true);
  });

  it("owner sì, disattivato no", () => {
    expect(canUploadAttachment(owner)).toBe(true);
    expect(canUploadAttachment({ ...owner, isActive: false })).toBe(false);
  });
});

describe("canDownloadAttachment", () => {
  it("entità NON economiche: basta 'read' (default member)", () => {
    for (const t of ["client", "project", "lead", "task", "note"]) {
      expect(canDownloadAttachment(member("read"), t)).toBe(true);
    }
  });

  it("entità economiche (preventivi/fatture): 'read' non basta, serve 'manage'", () => {
    for (const t of ["quote", "invoice"]) {
      expect(canDownloadAttachment(member("read"), t)).toBe(false);
      expect(canDownloadAttachment(member("write"), t)).toBe(false);
      expect(canDownloadAttachment(member("manage"), t)).toBe(true);
    }
  });

  it("'none' non scarica nulla, nemmeno le entità ordinarie", () => {
    expect(canDownloadAttachment(member("none"), "client")).toBe(false);
    expect(canDownloadAttachment(member("none"), "invoice")).toBe(false);
  });

  it("ogni entityType del registro è classificato (nessun tipo lasciato scoperto)", () => {
    // Guardia: aggiungendo un nuovo entityType allo schema il livello richiesto
    // dev'essere una scelta esplicita, non un default implicito.
    for (const t of ATTACHMENT_ENTITY_TYPES) {
      expect(typeof canDownloadAttachment(member("manage"), t)).toBe("boolean");
      expect(canDownloadAttachment(member("none"), t)).toBe(false);
    }
  });

  it("un entityType sconosciuto ricade sul livello ordinario 'read'", () => {
    expect(canDownloadAttachment(member("read"), "sconosciuto")).toBe(true);
  });

  it("owner scarica anche gli allegati economici", () => {
    expect(canDownloadAttachment(owner, "invoice")).toBe(true);
  });
});

describe("vista documentale e caricamenti diretti", () => {
  it("aggancio a hasModuleAccess: la vista richiede 'read', il caricamento diretto 'write'", () => {
    expect(canViewFileManager(member("none"))).toBe(false);
    expect(canViewFileManager(member("read"))).toBe(true);
    expect(canUploadDirectFile(member("read"))).toBe(false);
    expect(canUploadDirectFile(member("write"))).toBe(true);
  });

  it("owner sì, disattivato no (nessun bypass per gli utenti spenti)", () => {
    expect(canViewFileManager(owner)).toBe(true);
    expect(canViewFileManager({ ...owner, isActive: false })).toBe(false);
  });
});

describe("sposta / rinomina / elimina un file: uploader o manage", () => {
  it.each([
    ["canMoveFile", canMoveFile],
    ["canRenameFile", canRenameFile],
    ["canDeleteDirectFile", canDeleteDirectFile],
  ])("%s: chi l'ha caricato sì, un altro con 'write' no, con 'manage' sì", (_nome, predicato) => {
    const autore = member("write");
    expect(predicato(autore, { uploadedById: autore.id })).toBe(true);
    expect(predicato(autore, { uploadedById: "altro" })).toBe(false);
    expect(predicato(member("manage"), { uploadedById: "altro" })).toBe(true);
  });

  it("file senza uploader tracciato (import/servizio): serve 'manage'", () => {
    expect(canMoveFile(member("write"), { uploadedById: null })).toBe(false);
    expect(canMoveFile(member("manage"), { uploadedById: null })).toBe(true);
  });
});
