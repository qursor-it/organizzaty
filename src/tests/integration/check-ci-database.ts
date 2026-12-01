import { Client } from "pg";

export default async function checkCiDatabase(): Promise<void> {
  if (!process.env.CI) return;

  const connections = [
    ["DATABASE_URL", undefined],
    ["DATABASE_URL_APP", "hub_app"],
    ["DATABASE_URL_PLATFORM", "hub_platform"],
    ["DATABASE_URL_EXPORT", "hub_export"],
  ] as const;
  const ownerUrl = process.env.DATABASE_URL?.trim();
  if (!ownerUrl) throw new Error("In CI è obbligatorio DATABASE_URL del database di prova.");
  const owner = new URL(ownerUrl);

  for (const [key, role] of connections) {
    const url = process.env[key]?.trim();
    if (!url) throw new Error(`In CI è obbligatorio ${key} del database di prova.`);
    const target = new URL(url);
    if (target.host !== owner.host || target.pathname !== owner.pathname) {
      throw new Error(`${key} deve puntare allo stesso database di prova di DATABASE_URL.`);
    }
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 5_000 });
    try {
      await client.connect();
      const { rows } = await client.query<{ role: string }>("SELECT current_user AS role");
      if (role && rows[0]?.role !== role) throw new Error(`${key} deve connettersi come ${role}.`);
      if (!role && connections.some(([, reservedRole]) => reservedRole === rows[0]?.role)) {
        throw new Error("DATABASE_URL deve usare il proprietario del database di prova.");
      }
    } finally {
      await client.end();
    }
  }
}
