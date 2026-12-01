/** Etichetta per chi ha scritto qualcosa ma non e' piu' leggibile come utente dell'azienda. */
export const EX_MEMBER_LABEL = "Ex membro";

/** Il nome di un utente, oppure "Ex membro" se non si puo' leggere (uscito, rimosso, fuori azienda). */
export function displayUserName(name: string | null | undefined): string {
  return name && name.trim() !== "" ? name : EX_MEMBER_LABEL;
}
