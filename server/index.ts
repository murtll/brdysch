import { buildApp } from "./app";
import { startSessionSweeper } from "./auth/session";
import { config } from "./lib/config";
import { logMailMode } from "./lib/mailer";
import { closeRedis } from "./lib/redis";
import { closeIo, createIo } from "./realtime/io";
import { closePresence } from "./realtime/presence";

const app = await buildApp();
logMailMode();
startSessionSweeper();
createIo(app);

try {
  await app.listen({ port: config.port, host: "0.0.0.0" });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}

let closing = false;

const SHUTDOWN_TIMEOUT_MS = 20_000;

/**
 * Rolling deploys depend on this being quick: sockets are closed (clients reconnect to another
 * replica with `sinceRev` and get a delta), this node's presence is dropped, then HTTP drains.
 * A stuck connection must never block the rollout, hence the bounded wait.
 */
async function shutdown(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  app.log.info(`${signal} received, draining`);
  const timer = setTimeout(() => {
    app.log.error("shutdown timed out, exiting");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  timer.unref();
  await closeIo().catch(() => undefined);
  await closePresence().catch(() => undefined);
  await app.close();
  await closeRedis().catch(() => undefined);
  process.exit(0);
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
