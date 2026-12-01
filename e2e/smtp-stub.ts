/**
 * Server SMTP finto per le prove del mailer (src/modules/mailer).
 *
 * Parla il minimo di SMTP: 220 al saluto, 250 a EHLO (annuncia AUTH PLAIN LOGIN,
 * non STARTTLS), 235 ad AUTH, 250 a MAIL FROM e RCPT TO, 354 a DATA, poi legge
 * fino a "\r\n.\r\n", scrive il messaggio in `dir/<n>.eml` e risponde 250, 221 a QUIT.
 * Modo "silent": accetta la connessione e non dice nulla. Modo "close": chiude subito.
 * Lo avvia e lo chiude il test che lo usa; nessun processo resta acceso.
 */
import { writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";

export type SmtpStubMode = "ok" | "silent" | "close";

export interface SmtpStub {
  port: number;
  close(): Promise<void>;
}

export function startSmtpStub(options: { dir: string; port?: number; mode?: SmtpStubMode }): Promise<SmtpStub> {
  const mode = options.mode ?? "ok";
  const sockets = new Set<Socket>();
  let counter = 0;

  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    if (mode === "close") {
      socket.destroy();
      return;
    }
    if (mode === "silent") return;

    socket.write("220 smtp-stub pronto\r\n");
    let buffer = "";
    let inData = false;
    let data = "";

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        if (inData) {
          data += buffer;
          buffer = "";
          const end = data.indexOf("\r\n.\r\n");
          if (end === -1) return;
          const message = data.slice(0, end + 2);
          const rest = data.slice(end + 5);
          data = "";
          inData = false;
          counter += 1;
          writeFileSync(join(options.dir, `${counter}.eml`), message, "utf8");
          socket.write("250 ricevuto\r\n");
          buffer = rest;
          continue;
        }
        const eol = buffer.indexOf("\r\n");
        if (eol === -1) return;
        const line = buffer.slice(0, eol);
        buffer = buffer.slice(eol + 2);
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === "EHLO" || verb === "HELO") socket.write("250-smtp-stub\r\n250 AUTH PLAIN LOGIN\r\n");
        else if (verb === "AUTH") socket.write("235 2.7.0 autenticato\r\n");
        else if (verb === "MAIL" || verb === "RCPT" || verb === "RSET" || verb === "NOOP") socket.write("250 ok\r\n");
        else if (verb === "DATA") {
          inData = true;
          socket.write("354 avanti\r\n");
        } else if (verb === "QUIT") {
          socket.write("221 ciao\r\n");
          socket.end();
          return;
        } else socket.write("500 comando sconosciuto\r\n");
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") return reject(new Error("stub SMTP: porta non disponibile"));
      resolve({
        port: address.port,
        close: () =>
          new Promise<void>((done) => {
            for (const s of sockets) s.destroy();
            server.close(() => done());
          }),
      });
    });
  });
}
