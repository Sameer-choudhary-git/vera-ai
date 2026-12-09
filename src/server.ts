// Process entry point: start the HTTP app and shut down cleanly on SIGTERM/SIGINT
// (docker stop, Ctrl+C) so in-flight judge requests finish first.

import { createApp } from "./app.ts";

const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? "0.0.0.0";

const server = createApp();
server.listen(PORT, HOST, () => console.log(`vera-bot listening on ${HOST}:${PORT}`));

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    console.log(`${signal} received, closing`);
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 5_000).unref();
  });
}
