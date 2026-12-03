import http from "node:http";
import path from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import compression from "compression";
import express from "express";
import { Server } from "socket.io";
import type { PingAck } from "@holdem/shared";
import {
  installLatencySimulation,
  readLatencySimFromEnv,
  type LatencySimOptions,
} from "./net/latencySim.js";
import { RoomManager, type RoomManagerOptions } from "./rooms/RoomManager.js";
import { RoomLedgerStore } from "./storage/ledger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? "0.0.0.0";

export async function createAppServer(
  options?: {
    dataDir?: string;
    serveClient?: boolean;
    /** Development/test only: simulate a high-latency link. */
    simulateLatency?: LatencySimOptions;
  } & RoomManagerOptions,
) {
  const app = express();
  app.disable("x-powered-by");
  app.use(compression());
  app.use(express.json({ limit: "64kb" }));

  const ledger = new RoomLedgerStore(options?.dataDir);
  await ledger.init();

  const server = http.createServer(app);
  const io = new Server(server, {
    cors:
      process.env.NODE_ENV === "production"
        ? undefined
        : { origin: "*", methods: ["GET", "POST"] },
    // Server-side liveness: a vanished client is marked offline within ~25s. Fast detection on the
    // client side is done by the app-level net:ping heartbeat (see client/src/net.ts), which forces
    // a reconnect after two missed pings; recovery makes such reconnects cheap.
    pingInterval: 10000,
    pingTimeout: 15000,
    connectTimeout: 45000,
    connectionStateRecovery: {
      maxDisconnectionDuration: 2 * 60 * 1000,
      skipMiddlewares: true,
    },
    perMessageDeflate: false, // saves CPU/RAM on 2C2G servers
  });

  const simulateLatency =
    options?.simulateLatency ??
    (process.env.NODE_ENV === "production" ? undefined : readLatencySimFromEnv());
  if (simulateLatency) {
    installLatencySimulation(io, simulateLatency);
  }

  const roomManager = new RoomManager(io, ledger, {
    botDelayMs: options?.botDelayMs,
    turnGraceMs: options?.turnGraceMs,
    preActionDelayMs: options?.preActionDelayMs,
  });
  io.on("connection", (socket) => {
    // Heartbeat + clock sync: the client estimates its offset to the server clock from the
    // lowest-RTT samples, so turn countdowns don't depend on the player's device clock.
    socket.on("net:ping", (cb?: (ack: PingAck) => void) => {
      if (typeof cb === "function") cb({ t: Date.now() });
    });
    roomManager.registerSocket(socket);
  });

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      rooms: roomManager.getRoomCount(),
      uptimeSec: Math.round(process.uptime()),
      memMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    });
  });

  // Serve built Vite frontend in production
  const clientDistDir = path.resolve(__dirname, "../../client/dist");
  if ((options?.serveClient ?? true) && existsSync(clientDistDir)) {
    app.use(
      express.static(clientDistDir, {
        maxAge: "7d",
        etag: true,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith(".html")) {
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      }),
    );

    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api") || req.path.startsWith("/socket.io")) {
        return next();
      }
      res.sendFile(path.join(clientDistDir, "index.html"));
    });
  }

  return { app, server, io, roomManager, ledger };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  createAppServer()
    .then(({ server, roomManager }) => {
      server.listen(PORT, HOST, () => {
        console.log(
          `[Holdem Server] listening on http://${HOST}:${PORT} (NODE_ENV=${process.env.NODE_ENV ?? "development"})`,
        );
      });

      const shutdown = () => {
        roomManager.destroy();
        server.close(() => process.exit(0));
      };
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
    })
    .catch((err) => {
      console.error("Failed to start server:", err);
      process.exit(1);
    });
}
