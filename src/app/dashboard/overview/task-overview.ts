import { cache } from "react";
import type { CurrentUser } from "@/lib/auth";
import { getTaskOverview } from "@/modules/dashboard/dashboard.service";

/**
 * La testata (layout) conta i task per il saluto, la dashboard Task (pagina)
 * li mostra: stessa richiesta, una query sola.
 */
export const taskOverviewFor = cache((actor: CurrentUser) => getTaskOverview(actor));
