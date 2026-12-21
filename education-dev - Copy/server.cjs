const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const { createMemoryRoster } = require("./memory-roster.cjs");

const lanAddress = process.env.EDUCATION_DEV_ADDRESS;
const addresses = Object.values(os.networkInterfaces()).flat().filter(Boolean);
if (!lanAddress || !/^192\.168\.\d{1,3}\.\d{1,3}$/.test(lanAddress) ||
    !addresses.some(item => item.family === "IPv4" && item.address === lanAddress)) {
  throw new Error("Set EDUCATION_DEV_ADDRESS to this computer's trusted Wi-Fi IPv4 address (192.168.x.x).");
}
const stack = "C:\\Users\\Benjamin\\.copilot\\session-state\\b9927761-5520-4eb7-9d87-2441a02fb821\\files\\education-local-supabase";
const cli = "C:\\Users\\Benjamin\\scoop\\shims\\supabase.exe";
const status = spawnSync(cli, ["status", "--workdir", stack, "-o", "env"], { encoding: "utf8" });
if (status.status !== 0) throw new Error("Local Supabase is not running. Start the isolated test stack first.");
const vars = {};
for (const line of status.stdout.split(/\r?\n/)) {
  const match = line.match(/^([A-Z_]+)="([^"]*)"$/);
  if (match) vars[match[1]] = match[2];
}
if (vars.API_URL !== "http://127.0.0.1:54321" || !vars.ANON_KEY || !vars.SERVICE_ROLE_KEY) {
  throw new Error("Refusing to start: expected the isolated local Supabase connection.");
}
const roster = createMemoryRoster({ api: vars.API_URL, anonKey: vars.ANON_KEY, serviceKey: vars.SERVICE_ROLE_KEY });
let ready = false;
const files = {
  "/": [path.join(__dirname, "index.html"), "text/html; charset=utf-8"],
  "/education.html": [path.join(__dirname, "home.html"), "text/html; charset=utf-8"],
  "/player.html": [path.join(__dirname, "player.html"), "text/html; charset=utf-8"],
  "/education-terms.html": [path.join(__dirname, "education-terms.html"), "text/html; charset=utf-8"],
  "/app.js": [path.join(__dirname, "app.js"), "text/javascript; charset=utf-8"],
  "/symbols.js": [path.join(__dirname, "symbols.js"), "text/javascript; charset=utf-8"],
  "/classroom-code.js": [path.join(__dirname, "classroom-code.js"), "text/javascript; charset=utf-8"],
  "/player.js": [path.join(__dirname, "player.js"), "text/javascript; charset=utf-8"],
  "/dev.css": [path.join(__dirname, "dev.css"), "text/css; charset=utf-8"],
  "/styles.css": [path.join(__dirname, "..", "styles.css"), "text/css; charset=utf-8"],
  "/education-preview.css": [path.join(__dirname, "..", "education-preview.css"), "text/css; charset=utf-8"],
  "/terms.html": [path.join(__dirname, "..", "terms.html"), "text/html; charset=utf-8"],
  "/guide.css": [path.join(__dirname, "..", "guide.css"), "text/css; charset=utf-8"],
  "/device-guard.css": [path.join(__dirname, "..", "device-guard.css"), "text/css; charset=utf-8"],
  "/storybridge-mark.svg": [path.join(__dirname, "..", "storybridge-mark.svg"), "image/svg+xml"],
  "/images/storybridge-education.jpg": [path.join(__dirname, "..", "images", "storybridge-education.jpg"), "image/jpeg"],
  "/js/device-guard.js": [path.join(__dirname, "..", "js", "device-guard.js"), "text/javascript; charset=utf-8"],
  "/js/service-status.js": [path.join(__dirname, "..", "js", "service-status.js"), "text/javascript; charset=utf-8"],
  "/js/reference-page.js": [path.join(__dirname, "..", "js", "reference-page.js"), "text/javascript; charset=utf-8"]
};
async function serve(request, response) {
  const host = request.headers.host;
  if (host !== "127.0.0.1:4399" && host !== "localhost:4399" && host !== `${lanAddress}:4399`) {
    response.writeHead(400).end("Invalid host"); return;
  }
  const route = new URL(request.url, "http://127.0.0.1:4399").pathname;
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  if (!ready) { response.writeHead(503).end("Local classroom service is starting."); return; }
  if (route.startsWith("/classroom/")) {
    if (request.method !== "POST") { response.writeHead(405, { Allow: "POST" }).end(); return; }
    if (request.headers.origin !== "http://" + host || !/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"] || "")) {
      response.writeHead(403).end("Same-origin JSON requests only."); return;
    }
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 8192) throw new Error("Request is too large.");
        chunks.push(chunk);
      }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new Error("Invalid JSON request."); }
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid request.");
      const authorization = request.headers.authorization || "";
      const bearer = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
      const handlers = {
        "/classroom/join": () => roster.join(body),
        "/classroom/player": () => roster.playerSnapshot(body),
        "/classroom/leave": () => roster.leave(body),
        "/classroom/host": () => roster.hostSnapshot(body, bearer),
        "/classroom/action": () => roster.hostAction(body, bearer)
      };
      if (!handlers[route]) { response.writeHead(404).end("Not found"); return; }
      const data = await handlers[route]();
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" }).end(JSON.stringify(data));
    } catch (error) {
      console.error("Local classroom request failed:", error.message);
      response.writeHead(400, { "Content-Type": "application/json; charset=utf-8" })
        .end(JSON.stringify({ error: error.message }));
    }
    return;
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" }).end(); return;
  }
  if (route === "/local-config.js") {
    const apiHost = host === `${lanAddress}:4399` ? lanAddress : "127.0.0.1";
    response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
    response.end(request.method === "HEAD" ? "" :
      `window.EDUCATION_LOCAL_CONFIG=${JSON.stringify({ url: `http://${apiHost}:54321`, playerOrigin: `http://${lanAddress}:4399`, key: vars.ANON_KEY })};`);
    return;
  }
  const file = files[route];
  if (!file) { response.writeHead(404).end("Not found"); return; }
  fs.readFile(file[0], (error, content) => {
    if (error) {
      console.error("Could not read development file:", error.message);
      response.writeHead(500).end("Development file unavailable"); return;
    }
    response.writeHead(200, { "Content-Type": file[1] });
    if (route === "/" || route === "/player.html") {
      content = content.toString("utf8").replace("__EDUCATION_API_ORIGIN__", `http://${lanAddress}:54321`);
    }
    response.end(request.method === "HEAD" ? "" : content);
  });
}
async function start() {
  const servers = [http.createServer(serve), http.createServer(serve)];
  try {
    for (const [index, address] of ["127.0.0.1", lanAddress].entries()) {
      await new Promise((resolve, reject) => {
        servers[index].once("error", reject);
        servers[index].listen(4399, address, resolve);
      });
    }
    await roster.reset();
    ready = true;
    console.log(`Educational development: http://127.0.0.1:4399/ (player address: http://${lanAddress}:4399/)`);
  } catch (error) {
    for (const server of servers) if (server.listening) server.close();
    throw error;
  }
}
start().catch(error => { console.error("Could not start Educational development:", error.message); process.exitCode = 1; });
