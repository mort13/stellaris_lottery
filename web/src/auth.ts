// Sign-in with Discord (OAuth2 authorization code flow, `identify` scope only).
//
//   GET  /api/auth/login?return=/s/abc   -> redirect to Discord's consent page
//   GET  /api/auth/callback              <- Discord sends the user back here
//   POST /api/auth/logout
//
// After the callback, the browser holds a random login token in an HttpOnly
// cookie; D1 stores only its hash. The Discord access token is used once to read
// the user's id and name, then dropped.
//
// The login cookie belongs to LOGIN_COOKIE_DOMAIN, so it works on both addresses
// (stellaris and stellarris): signing in or out on one does it on both.
import { HttpError, clearCookie, getCookie, log, randomToken, redirect, secretsEqual, setCookie, sha256 } from "./http.ts";

const LOGIN_COOKIE = "sl_auth";
// Logins from before the two addresses shared one: the cookie stayed on the address that set it.
// The first request that brings one moves the login into LOGIN_COOKIE.
const OLD_LOGIN_COOKIE = "sl_login";
const STATE_COOKIE = "sl_oauth";
const LOGIN_TTL_S = 30 * 24 * 60 * 60;
const STATE_TTL_S = 10 * 60;

export interface User {
  id: string;
  username: string;
  display_name: string;
  avatar: string | null;
}

interface DiscordUser {
  id: string;
  username: string;
  global_name?: string | null;
  avatar?: string | null;
}

const callbackUrl = (url: URL) => `${url.origin}/api/auth/callback`;

/** The domain the login cookie is shared under, when this address is part of it; otherwise (localhost) null. */
export function loginCookieDomain(hostname: string, configured: string | undefined): string | null {
  const domain = configured?.trim().toLowerCase();
  if (!domain) return null;
  return hostname === domain || hostname.endsWith(`.${domain}`) ? domain : null;
}

const loginCookie = (token: string, maxAgeSeconds: number, url: URL, env: Env) =>
  setCookie(LOGIN_COOKIE, token, maxAgeSeconds, "/", loginCookieDomain(url.hostname, env.LOGIN_COOKIE_DOMAIN));

/** Only same-site paths, so the login can't be used to bounce people to other sites. */
function safeReturnPath(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/";
  return value;
}

export function login(url: URL, env: Env): Response {
  if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET)
    throw new HttpError(503, "Discord sign-in isn't set up on this server yet.");
  const state = randomToken();
  const returnTo = safeReturnPath(url.searchParams.get("return"));
  const authorize = new URL("/oauth2/authorize", env.DISCORD_BASE_URL);
  authorize.search = new URLSearchParams({
    client_id: env.DISCORD_CLIENT_ID,
    response_type: "code",
    redirect_uri: callbackUrl(url),
    scope: "identify",
    state,
    prompt: "none", // skip the consent screen for people who already allowed it
  }).toString();
  return redirect(authorize.toString(), [
    setCookie(STATE_COOKIE, `${state}.${encodeURIComponent(returnTo)}`, STATE_TTL_S, "/api/auth"),
  ]);
}

export async function callback(request: Request, url: URL, env: Env, db: D1Database): Promise<Response> {
  const clearState = clearCookie(STATE_COOKIE, "/api/auth");
  const stored = getCookie(request, STATE_COOKIE) ?? "";
  const dot = stored.indexOf(".");
  const expectedState = dot === -1 ? "" : stored.slice(0, dot);
  let returnTo = "/";
  try {
    if (dot !== -1) returnTo = safeReturnPath(decodeURIComponent(stored.slice(dot + 1)));
  } catch {
    /* malformed cookie: go to the start page */
  }
  const fail = (code: string) => redirect(`/?login=${code}`, [clearState]);

  if (url.searchParams.get("error")) return fail("cancelled");
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state || !expectedState || !(await secretsEqual(state, expectedState))) return fail("expired");

  let discordUser: DiscordUser;
  try {
    discordUser = await fetchDiscordUser(code, url, env);
  } catch (err) {
    console.error(JSON.stringify({ message: "discord sign-in failed", error: err instanceof Error ? err.message : String(err) }));
    return fail("failed");
  }

  const now = Date.now();
  const token = randomToken();
  const displayName = (discordUser.global_name || discordUser.username).slice(0, 64);
  await db.batch([
    db
      .prepare(
        `INSERT INTO users (id, username, display_name, avatar, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)
         ON CONFLICT(id) DO UPDATE SET username = excluded.username, display_name = excluded.display_name,
           avatar = excluded.avatar, updated_at = excluded.updated_at`,
      )
      .bind(discordUser.id, discordUser.username.slice(0, 64), displayName, discordUser.avatar ?? null, now),
    db
      .prepare("INSERT INTO logins (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
      .bind(await sha256(token), discordUser.id, now, now + LOGIN_TTL_S * 1000),
    db.prepare("DELETE FROM logins WHERE expires_at < ?").bind(now),
  ]);
  log("signed in", { user: discordUser.id });
  return redirect(returnTo, [clearState, loginCookie(token, LOGIN_TTL_S, url, env), clearCookie(OLD_LOGIN_COOKIE)]);
}

async function fetchDiscordUser(code: string, url: URL, env: Env): Promise<DiscordUser> {
  const tokenRes = await fetch(new URL("/api/oauth2/token", env.DISCORD_BASE_URL), {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Basic ${btoa(`${env.DISCORD_CLIENT_ID}:${env.DISCORD_CLIENT_SECRET}`)}`,
    },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: callbackUrl(url) }),
  });
  if (!tokenRes.ok) throw new Error(`token exchange returned ${tokenRes.status}: ${(await tokenRes.text()).slice(0, 200)}`);
  const { access_token: accessToken } = (await tokenRes.json()) as { access_token?: string };
  if (!accessToken) throw new Error("token exchange returned no access_token");

  const userRes = await fetch(new URL("/api/v10/users/@me", env.DISCORD_BASE_URL), {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (!userRes.ok) throw new Error(`users/@me returned ${userRes.status}`);
  const user = (await userRes.json()) as DiscordUser;
  if (typeof user.id !== "string" || !/^\d{1,25}$/.test(user.id) || typeof user.username !== "string")
    throw new Error("users/@me returned an unexpected body");
  return user;
}

const isToken = (value: string | null): value is string => value !== null && /^[A-Za-z0-9_-]{16,128}$/.test(value);

/** Signs out on both addresses: the cookie is shared, and its token stops working. */
export async function logout(request: Request, url: URL, env: Env, db: D1Database): Promise<Response> {
  const tokens = [getCookie(request, LOGIN_COOKIE), getCookie(request, OLD_LOGIN_COOKIE)].filter(isToken);
  for (const token of tokens) await db.prepare("DELETE FROM logins WHERE token_hash = ?").bind(await sha256(token)).run();
  const headers = new Headers({ "content-type": "application/json", "cache-control": "no-store" });
  headers.append("set-cookie", loginCookie("", 0, url, env));
  headers.append("set-cookie", clearCookie(OLD_LOGIN_COOKIE));
  return new Response(JSON.stringify({ ok: true }), { headers });
}

/**
 * The signed-in user, or null, and cookies to send back with the answer: a login that still
 * sits in the old per-address cookie moves into the shared one, so it works on both addresses.
 */
export async function currentLogin(request: Request, url: URL, env: Env, db: D1Database, now: number): Promise<{ user: User | null; cookies: string[] }> {
  const shared = getCookie(request, LOGIN_COOKIE);
  const old = getCookie(request, OLD_LOGIN_COOKIE);
  const cookies = old === null ? [] : [clearCookie(OLD_LOGIN_COOKIE)];
  for (const token of [shared, old]) {
    if (!isToken(token)) continue;
    const row = await db
      .prepare(
        `SELECT u.id, u.username, u.display_name, u.avatar, l.expires_at FROM logins l JOIN users u ON u.id = l.user_id
         WHERE l.token_hash = ? AND l.expires_at > ?`,
      )
      .bind(await sha256(token), now)
      .first<User & { expires_at: number }>();
    if (!row) continue;
    if (token === old && token !== shared) cookies.push(loginCookie(token, Math.floor((row.expires_at - now) / 1000), url, env));
    return { user: { id: row.id, username: row.username, display_name: row.display_name, avatar: row.avatar }, cookies };
  }
  return { user: null, cookies };
}

export function avatarUrl(userId: string, avatar: string | null): string | null {
  return avatar && /^[a-z0-9_]+$/i.test(avatar) ? `https://cdn.discordapp.com/avatars/${userId}/${avatar}.png?size=64` : null;
}
