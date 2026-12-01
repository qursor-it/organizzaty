import { z } from "zod";

// z.coerce.boolean() tratterebbe la stringa "false" come true (qualsiasi
// stringa non vuota è truthy in JS): normalizziamo esplicitamente i valori
// che arrivano da query string prima della coercizione (stesso problema
// documentato in client.schema.ts).
const optionalBoolFromQuery = z.preprocess(
  (v) => (v === undefined || v === "" ? undefined : v === true || v === "true" || v === "on"),
  z.boolean().optional(),
);

export const listNotificationsSchema = z.object({
  unreadOnly: optionalBoolFromQuery,
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

export const markReadSchema = z.object({
  id: z.string().min(1),
});
