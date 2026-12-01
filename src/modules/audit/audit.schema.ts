import { z } from "zod";
import { wallTimeToUtc } from "@/lib/datetime";
import { paginationSchema } from "@/lib/validation";

const optStr = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().trim().max(200).optional(),
);

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Estremo dell'intervallo espresso come giorno ("YYYY-MM-DD"): va interpretato
 * come ora di parete a Roma, non UTC. Senza questa conversione, filtrando "da
 * oggi" si perderebbero le prime due ore della giornata italiana (l'audit è
 * salvato in UTC). `to` copre l'intera giornata, altrimenti un intervallo
 * "18 → 18 agosto" non conterrebbe nulla.
 */
function dayBoundary(edge: "start" | "end") {
  const time = edge === "start" ? "T00:00:00.000" : "T23:59:59.999";
  return z.preprocess(
    (v) => (typeof v === "string" && DAY.test(v) ? wallTimeToUtc(`${v}${time}`) : v),
    z.preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
      z.coerce.date().optional(),
    ),
  );
}

export const listAuditQuerySchema = paginationSchema
  .extend({
    entityType: optStr,
    entityId: optStr,
    action: optStr,
    userId: optStr,
    search: optStr,
    from: dayBoundary("start"),
    to: dayBoundary("end"),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    message: "La data di inizio deve precedere quella di fine",
    path: ["from"],
  });
