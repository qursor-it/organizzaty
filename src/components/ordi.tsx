/**
 * Ordi, la mascotte di Organizzaty: l'anello a quattro spicchi del logo (`public/logo-icon.svg`)
 * con una faccia al centro. Compare dove l'app parla con chi la usa senza dati da mostrare:
 * 404, errori, pagina di blocco. SVG inline senza classi di tema, così resta uguale anche in
 * `global-error`, dove il CSS dell'app può mancare.
 */
export type OrdiMood = "felice" | "confuso" | "dispiaciuto" | "ko" | "addormentato" | "attento";

const INK = "#1b2140";
// Spicchi del logo su un anello r=32: lunghezza e partenza in proporzione a quelli di logo-icon.svg.
const C = 2 * Math.PI * 32;
const K = C / 81.7;
const SPICCHI = [
  { len: 30, start: 0, color: "#3d4aa8" },
  { len: 18, start: 33, color: "#5b6cd6" },
  { len: 12, start: 54, color: "#8f9cf0" },
  { len: 9, start: 69, color: "#c9cff7" },
];

const line = { stroke: INK, strokeWidth: 2.4, fill: "none", strokeLinecap: "round", strokeLinejoin: "round" } as const;

const FACES: Record<OrdiMood, React.ReactNode> = {
  felice: (
    <>
      <circle cx="53" cy="58" r="3.2" fill={INK} />
      <circle cx="67" cy="58" r="3.2" fill={INK} />
      <path d="M55 65q5 4 10 0" {...line} />
    </>
  ),
  confuso: (
    <>
      <circle cx="53" cy="59" r="3.2" fill={INK} />
      <circle cx="67" cy="58" r="2.2" fill={INK} />
      <path d="M63 51l7-2" {...line} />
      <path d="M53 67q2.5-3 5 0t5 0t4 0" {...line} />
      <path d="M95 22q0-8 7.5-8t7.5 8q0 5-6 7.5v4" {...line} strokeWidth={4} stroke="#5b6cd6" />
      <circle cx="104" cy="41" r="2.4" fill="#5b6cd6" />
    </>
  ),
  dispiaciuto: (
    <>
      <path d="M48 52l7-3M72 52l-7-3" {...line} />
      <circle cx="53" cy="59" r="3.2" fill={INK} />
      <circle cx="67" cy="59" r="3.2" fill={INK} />
      <path d="M55 68q5-4 10 0" {...line} />
    </>
  ),
  ko: (
    <>
      <path d="M49.5 54.5l7 7M56.5 54.5l-7 7M63.5 54.5l7 7M70.5 54.5l-7 7" {...line} />
      <circle cx="60" cy="68" r="2.6" {...line} />
      <path d="M96 16l2 5 5 2-5 2-2 5-2-5-5-2 5-2zM18 92l1.5 3.5 3.5 1.5-3.5 1.5-1.5 3.5-1.5-3.5-3.5-1.5 3.5-1.5z" fill="#8f9cf0" />
    </>
  ),
  addormentato: (
    <>
      <path d="M49 58q4 3 8 0M63 58q4 3 8 0" {...line} />
      <path d="M58 66h4" {...line} />
      <path d="M92 28h9l-9 10h9M105 12h7l-7 8h7" {...line} strokeWidth={3} stroke="#5b6cd6" />
    </>
  ),
  attento: (
    <>
      <path d="M48 51h8M64 51h8" {...line} />
      <circle cx="53" cy="58" r="3.2" fill={INK} />
      <circle cx="67" cy="58" r="3.2" fill={INK} />
      <path d="M55 66h10" {...line} />
    </>
  ),
};

/** Decorativo: il testo accanto dice già cosa succede, quindi è nascosto ai lettori di schermo. */
export function Ordi({ mood, size = 96, className }: { mood: OrdiMood; size?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 120 120"
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
      focusable="false"
      data-mood={mood}
    >
      <g transform={mood === "ko" ? "rotate(-8 60 60)" : undefined}>
        {SPICCHI.map((s) => (
          <circle
            key={s.start}
            cx="60"
            cy="60"
            r="32"
            fill="none"
            stroke={s.color}
            strokeWidth="18"
            strokeDasharray={`${s.len * K} ${C}`}
            strokeDashoffset={-s.start * K}
            transform="rotate(-90 60 60)"
          />
        ))}
        <circle cx="60" cy="60" r="23" fill="#fff" />
        {FACES[mood]}
      </g>
    </svg>
  );
}
