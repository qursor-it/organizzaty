/**
 * Dove torna chi non ha (piu') un biglietto valido per il secondo passo: dopo un errore il biglietto
 * e' consumato e si ricomincia dalla password. Il valore dopo `error=` e' letto da login-form.tsx.
 */
export const SECOND_STEP_ERROR = "secondo-passo";
export const SECOND_STEP_ERROR_URL = `/login?error=${SECOND_STEP_ERROR}`;
