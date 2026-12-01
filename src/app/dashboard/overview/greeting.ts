import { dayKeyInTz, formatRome, romeHourFloat } from "@/lib/datetime";

/**
 * Testata di benvenuto della dashboard: data, saluto per fascia oraria e una
 * frase contestuale. Come all'apertura di Claude la frase cambia a ogni
 * visita (`rand`), ma la priorità è fissa: prima le cose da fare, poi il
 * giorno, poi una frase qualsiasi. Tutto in ora di Roma, non del server.
 */
export interface GreetingInput {
  now: Date;
  name: string;
  /** Task propri con scadenza già passata. */
  overdue: number;
  /** Task propri in scadenza oggi. */
  today: number;
}

export interface Greeting {
  date: string;
  title: string;
  message: string;
}

function salutation(hour: number): string {
  if (hour < 5) return "Ancora al lavoro";
  if (hour < 13) return "Buongiorno";
  if (hour < 18) return "Buon pomeriggio";
  return "Buonasera";
}

function dayMessages(dayKey: string, hour: number): string[] {
  const monthDay = dayKey.slice(5);
  if (monthDay === "01-01") return ["Buon anno! Si riparte da qui."];
  if (monthDay === "12-25") return ["Buon Natale! Oggi l'agenda può aspettare."];
  if (monthDay === "12-24" || monthDay === "12-31") {
    return ["Ultimi giri di boa dell'anno: niente di urgente in vista."];
  }
  switch (new Date(`${dayKey}T00:00:00Z`).getUTCDay()) {
    case 0:
    case 6:
      return ["Anche nel weekend? Niente scadenze, prenditela comoda.", "Weekend tranquillo: nessuna scadenza in vista."];
    case 1:
      return ["Nuova settimana, pagina bianca: da dove partiamo?", "Lunedì senza arretrati, ottimo inizio."];
    case 5:
      return hour < 13
        ? ["Venerdì: chiudiamo la settimana in ordine?", "Ultimo sforzo prima del weekend."]
        : ["Venerdì pomeriggio, la settimana è quasi in archivio."];
  }
  return [];
}

const GENERIC = [
  "Niente in scadenza oggi: buon momento per far avanzare un progetto.",
  "Agenda libera da scadenze. Su cosa ci concentriamo?",
  "Tutto in ordine. Cosa costruiamo oggi?",
];

export function buildGreeting(
  { now, name, overdue, today }: GreetingInput,
  rand: () => number = Math.random,
): Greeting {
  const hour = romeHourFloat(now);
  const firstName = name.trim().split(/\s+/)[0];
  const pick = (options: string[]) => options[Math.floor(rand() * options.length)];

  let options: string[];
  if (overdue > 0) {
    options = [
      `Hai ${overdue} task in ritardo: partiamo da lì?`,
      overdue === 1
        ? "C'è 1 task oltre la scadenza, meglio toglierlo di mezzo."
        : `Ci sono ${overdue} task oltre la scadenza, meglio toglierli di mezzo.`,
    ];
  } else if (today > 0) {
    options = [
      today === 1 ? "Oggi ti aspetta 1 task." : `Oggi ti aspettano ${today} task.`,
      `${today} task in scadenza oggi, il resto può attendere.`,
    ];
  } else {
    const perDay = dayMessages(dayKeyInTz(now), hour);
    options = perDay.length > 0 ? perDay : GENERIC;
  }

  return {
    date: formatRome(now, { weekday: "long", day: "numeric", month: "long" }),
    title: firstName ? `${salutation(hour)}, ${firstName}` : salutation(hour),
    message: pick(options),
  };
}
