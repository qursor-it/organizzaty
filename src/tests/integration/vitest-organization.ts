import * as vitest from "vitest";
import { DEFAULT_ORGANIZATION_ID } from "@/lib/organization";
import { withOrganization } from "@/lib/organization-context";

/**
 * Gli integration test girano dentro un'azienda esplicita, come una richiesta
 * vera: nessun ripiego nascosto ("fallisce chiuso" vale anche nei test). Si
 * importa da qui al posto di "vitest". L'azienda è quella di default del
 * database di sviluppo; i test che ne vogliono due la aprono con
 * withOrganization.
 *
 * Limiti voluti: `it` e gli hook non passano il contesto di Vitest (le fixture
 * non servono agli integration test), e `vi` non è ri-esportato perché
 * `vi.mock` e `vi.hoisted` vengono sollevati da Vitest solo se `vi` arriva
 * direttamente da "vitest".
 */
export const TEST_ORGANIZATION_ID = DEFAULT_ORGANIZATION_ID;

type Fn = (...args: never[]) => unknown;

/** Vitest legge il primo parametro per le fixture: la funzione senza parametri è l'unica forma accettata. */
const inOrganization = <F extends Fn>(fn: F | undefined): F | undefined =>
  fn &&
  ((() =>
    withOrganization(TEST_ORGANIZATION_ID, () =>
      (fn as () => unknown)(),
    )) as unknown as F);

/** Per `it.each`: gli argomenti del caso passano così come sono. */
const inOrganizationWithArgs = (fn: Fn): Fn =>
  ((...args: unknown[]) =>
    withOrganization(TEST_ORGANIZATION_ID, () =>
      (fn as (...a: unknown[]) => unknown)(...args),
    )) as unknown as Fn;

function wrapTestApi<T extends typeof vitest.it>(api: T): T {
  const wrapped = ((name: string, fn?: Fn, options?: number) =>
    api(name, inOrganization(fn), options)) as unknown as T;
  return Object.assign(wrapped, {
    each: (cases: unknown) => (name: string, fn: Fn, options?: number) =>
      (
        api.each as unknown as (
          c: unknown,
        ) => (n: string, f: Fn, o?: number) => void
      )(cases)(name, inOrganizationWithArgs(fn), options),
    only: (name: string, fn?: Fn, options?: number) =>
      api.only(name, inOrganization(fn), options),
    skip: api.skip,
    todo: api.todo,
  });
}

export const it = wrapTestApi(vitest.it);
export const test = it;
export const beforeEach: typeof vitest.beforeEach = (fn, timeout) =>
  vitest.beforeEach(inOrganization(fn)!, timeout);
export const afterEach: typeof vitest.afterEach = (fn, timeout) =>
  vitest.afterEach(inOrganization(fn)!, timeout);
export const beforeAll: typeof vitest.beforeAll = (fn, timeout) =>
  vitest.beforeAll(inOrganization(fn)!, timeout);
export const afterAll: typeof vitest.afterAll = (fn, timeout) =>
  vitest.afterAll(inOrganization(fn)!, timeout);
export { describe, expect } from "vitest";
