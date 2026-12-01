"use client";

import { useEffect } from "react";
import { Ordi } from "@/components/ordi";
import { reloadIfStaleDeployment } from "@/lib/stale-deployment";

/**
 * Ultima rete: sostituisce anche il root layout, quindi porta con sé `<html>`
 * e `<body>` e usa stili inline (il CSS dell'app potrebbe non esserci).
 */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    console.error(error);
    reloadIfStaleDeployment(error);
  }, [error]);

  return (
    <html lang="it">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 16,
          fontFamily: "system-ui, sans-serif",
          textAlign: "center",
          padding: 24,
        }}
      >
        <Ordi mood="ko" />
        <p style={{ margin: 0, fontSize: 16, fontWeight: 500 }}>Qualcosa non ha funzionato</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{ padding: "8px 16px", fontSize: 14, borderRadius: 6, border: "1px solid #d4d4d8", background: "#fff", cursor: "pointer" }}
        >
          Ricarica la pagina
        </button>
      </body>
    </html>
  );
}
