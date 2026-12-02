// A stand-in for Discord's OAuth2 endpoints, for local development and tests.
// Point the Worker at it with DISCORD_BASE_URL=http://localhost:8788 in .dev.vars.
// The "consent page" just asks which name to sign in as, so you can try the
// site as several different players.
//
//   node scripts/fake-discord.mjs [port]
import { createHash } from "node:crypto";
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 8788);

/** A stable, Discord-like numeric id for a name. */
const idFor = (name) => String(BigInt("0x" + createHash("sha256").update(name.toLowerCase()).digest("hex").slice(0, 15)));
const escape = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const encode = (name) => Buffer.from(name, "utf8").toString("base64url");
const decode = (code) => Buffer.from(code, "base64url").toString("utf8");

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const send = (status, body, type = "application/json") => {
    res.writeHead(status, { "content-type": type });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  };

  if (req.method === "GET" && url.pathname === "/oauth2/authorize") {
    const p = url.searchParams;
    if (p.get("response_type") !== "code" || !p.get("redirect_uri") || !p.get("state")) return send(400, { error: "invalid_request" });
    const hidden = ["redirect_uri", "state"].map((k) => `<input type="hidden" name="${k}" value="${escape(p.get(k))}">`).join("");
    return send(200, `<!doctype html><meta charset="utf-8"><title>Fake Discord</title>
      <body style="font:16px system-ui;background:#313338;color:#fff;display:grid;place-items:center;height:100vh;margin:0">
      <form action="/approve" method="get" style="background:#2b2d31;padding:24px;border-radius:8px;display:grid;gap:12px">
        <strong>Fake Discord sign-in</strong>
        <label>Sign in as <input name="username" value="Mo" required autofocus></label>
        ${hidden}
        <button>Authorize</button>
        <a href="/approve?error=1&amp;${new URLSearchParams({ redirect_uri: p.get("redirect_uri"), state: p.get("state") })}" style="color:#aaa">Cancel</a>
      </form></body>`, "text/html; charset=utf-8");
  }

  if (req.method === "GET" && url.pathname === "/approve") {
    const back = new URL(url.searchParams.get("redirect_uri"));
    back.searchParams.set("state", url.searchParams.get("state"));
    if (url.searchParams.has("error")) back.searchParams.set("error", "access_denied");
    else back.searchParams.set("code", encode(url.searchParams.get("username") || "Mo"));
    res.writeHead(302, { location: back.toString() });
    return res.end();
  }

  if (req.method === "POST" && url.pathname === "/api/oauth2/token") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const form = new URLSearchParams(body);
    if (!req.headers.authorization?.startsWith("Basic ")) return send(401, { error: "invalid_client" });
    if (form.get("grant_type") !== "authorization_code" || !form.get("code")) return send(400, { error: "invalid_grant" });
    return send(200, { access_token: form.get("code"), token_type: "Bearer", expires_in: 604800, scope: "identify" });
  }

  if (req.method === "GET" && url.pathname === "/api/v10/users/@me") {
    const token = req.headers.authorization?.replace(/^Bearer /, "");
    if (!token) return send(401, { message: "401: Unauthorized" });
    const name = decode(token);
    return send(200, { id: idFor(name), username: name.toLowerCase().replace(/[^a-z0-9_.]/g, ""), global_name: name, avatar: null });
  }

  send(404, { message: "404: Not Found" });
}).listen(port, () => console.log(`fake Discord listening on http://localhost:${port}`));
