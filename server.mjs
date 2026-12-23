// Thin HTTP server around Next.js. It exists so the app can trust the client
// address: rate limits and MCP IP allowlists rely on "x-homelab-ip", which is
// always overwritten here and can never be supplied by a caller.
import "dotenv/config";
import http from "node:http";
import next from "next";

const dev = process.argv.includes("--dev");
process.env.NODE_ENV = dev ? "development" : "production";

const port = Number(process.env.PORT || 3000);
const hostname = process.env.HOST || "0.0.0.0";
const trustProxy = process.env.TRUST_PROXY === "true";

function clientIp(req) {
  const socketIp = (req.socket.remoteAddress || "").replace(/^::ffff:/, "");
  if (!trustProxy) return socketIp;
  // The right-most entry is the one our own reverse proxy appended.
  const chain = String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
  return chain.at(-1) || socketIp;
}

const server = http.createServer();
const app = next({ dev, hostname, port, httpServer: server });
await app.prepare();
const handle = app.getRequestHandler();

server.on("request", (req, res) => {
  req.headers["x-homelab-ip"] = clientIp(req);
  if (!trustProxy) {
    for (const h of ["x-forwarded-for", "x-forwarded-proto", "x-forwarded-host"]) delete req.headers[h];
  }
  handle(req, res);
});

server.listen(port, hostname, () => console.log(`HomeLab listening on http://${hostname}:${port}`));

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
}
