import { jsonData } from "@/lib/api";

/**
 * Liveness check per il container: nessuna query al DB di proposito, così un
 * blip transitorio di Postgres non fa scattare un riavvio inutile del
 * container app da parte dell'healthcheck Docker.
 */
export async function GET() {
  return jsonData({ status: "ok" });
}
