import http from "node:http";
import path from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import compression from "compression";
import express from "express";
import { Server } from "socket.io";
import { RoomManager } from "./rooms/RoomManager.js";
import { RoomLedgerStore } from "./storage/ledger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? "0.0.0.0";

export async function createAppServer(options?: {
  dataDir?: string;
  serveClient?: boolean;
  botDelayMs?: number;
}) {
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
    pingInterval: 25000,
    pingTimeout: 60000,
    connectTimeout: 45000,
    connectionStateRecovery: {
      maxDisconnectionDuration: 2 * 60 * 1000,
      skipMiddlewares: true,
    },
    perMessageDeflate: false, // saves CPU/RAM on 2C2G servers
  });

  const roomManager = new RoomManager(io, ledger, options?.botDelayMs);
  io.on("connection", (socket) => {
    socket.on("net:ping", (cb?: () => void) => {
      cb?.();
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
