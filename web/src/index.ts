// Stellaris Lottery: API for lottery sessions, backed by D1.
//
// Everyone signs in with Discord (see auth.ts). A session belongs to the account
// that opened it; that account can change it but never sees anyone's lot. Each
// account gets one seat per session and sees only its own lot.
//
// A session's life:
//   draw_at        first draw: everyone who joined so far gets a lot
//   reveal_at      players see their lot and can lock in one ethic option + one origin;
//                  the rest of a locked-in lot goes back into the pool
//   leftover_at    optional second draw: people who joined after the first draw get
//                  lots from the pool. Sign-ups stay open until then.
// The host can forfeit a player's lot after the first draw (for dropouts): the
// player leaves and their whole lot goes back into the pool.
//
// Co-op: every player has a secret link to invite up to three partners, who share their
// seat, lot and lock-in (see coop.ts). Partners take no seat and no lot of their
// own, so the draws only ever see players.
//
// Routes:
//   GET    /api/meta
//   GET    /api/auth/login?return=…   GET /api/auth/callback   POST /api/auth/logout
//   GET    /api/me                               who am I, my sessions, my limit
//   POST   /api/sessions                         open a session (max N open per host)
//   GET    /api/sessions/:id                     session page data (roster only when signed in)
//   PATCH  /api/sessions/:id                     host: change name, dates, settings
//   DELETE /api/sessions/:id                     host: delete
//   POST   /api/sessions/:id/draw                host: first draw now
//   POST   /api/sessions/:id/reveal              host: reveal now
//   POST   /api/sessions/:id/leftover-draw       host: leftover draw now
//   POST   /api/sessions/:id/players             join
//   GET    /api/sessions/:id/coop/:token         what a co-op link is for
//   POST   /api/sessions/:id/coop/:token         become that player's co-op partner
//   POST   /api/sessions/:id/pick                lock in an ethic option and an origin
//   DELETE /api/sessions/:id/players/:userId     leave, host removes someone, or host forfeits a lot;
//                                                for a partner: ends the co-op, the player stays
import { avatarUrl, callback, currentLogin, login, logout, type User } from "./auth.ts";
import { coopState, MAX_PARTNERS, type CoopState } from "./coop.ts";
import { ORIGINS, RULESETS, type Ruleset, type RulesetId } from "./data.ts";
import { HttpError, assertSameOrigin, json, log, randomId, readJson } from "./http.ts";
import {
  countGestalts,
  dealFromPool,
  draftCombos,
  firstPool,
  leftoverPool,
  MAX_PLAYERS,
  maxPlayers,
  rulesetEthics,
  type Holding,
  type Lot,
  type Settings,
} from "./lottery.ts";

const MAX_OPTIONS = 6;
const MAX_LEAD_TIME_MS = 366 * 24 * 60 * 60 * 1000;

interface SessionRow {
  id: string;
  host_id: string;
  host_name: string;
  host_avatar: string | null;
  name: string;
  draw_at: number;
  reveal_at: number;
  leftover_at: number | null;
  ruleset: string;
  options_per_player: number;
  gestalt_min: number;
  gestalt_max: number;
  ethics: string | null; // JSON
  excluded_origins: string | null; // JSON
  drawn_at: number | null;
  leftover_drawn_at: number | null;
  gestalt_count: number | null; // Gestalt options the first draw put in play
  created_at: number;
}

interface PersonRow {
  user_id: string;
  display_name: string;
  avatar: string | null;
}

interface PlayerRow extends PersonRow {
  joined_at: number;
  round: number;
  lot: string | null;
  seen_at: number | null;
  pick_ethic: number | null;
  pick_origin: string | null;
  locked_at: number | null;
  coop_token: string | null; // only ever sent to the player themselves
  partners: PersonRow[]; // co-op partners sharing this seat, in join order
}

interface Ctx {
  db: D1Database;
  env: Env;
  now: number;
  user: User | null;
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    try {
      return await route(request, url, env);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      console.error(
        JSON.stringify({
          message: "unhandled error",
          method: request.method,
          path: url.pathname,
          error: err instanceof Error ? (err.stack ?? err.message) : String(err),
        }),
      );
      return json({ error: "Something went wrong on our side. Please try again." }, 500);
    }
  },
} satisfies ExportedHandler<Env>;

async function route(request: Request, url: URL, env: Env): Promise<Response> {
  const parts = url.pathname.replace(/\/+$/, "").split("/").slice(2); // drop "", "api"
  const [a, b] = parts;
  const depth = parts.length;
  const method = request.method;
  const db = env.DB;

  if (method !== "GET" && method !== "HEAD") assertSameOrigin(request, url);

  if (a === "auth" && depth === 2) {
    if (b === "login" && method === "GET") return login(url, env);
    if (b === "callback" && method === "GET") return callback(request, url, env, db);
    if (b === "logout" && method === "POST") return logout(request, url, env, db);
  }
  if (a === "meta" && depth === 1 && method === "GET") return meta(env);

  const now = Date.now();
  const visitor = await currentLogin(request, url, env, db, now);
  const response = await signedInRoute({ db, env, now, user: visitor.user }, request, method, parts);
  for (const cookie of visitor.cookies) response.headers.append("set-cookie", cookie);
  return response;
}

/** Routes that depend on who is signed in. */
async function signedInRoute(ctx: Ctx, request: Request, method: string, parts: string[]): Promise<Response> {
  const [a, b, c, d] = parts;
  const depth = parts.length;
  const db = ctx.db;

  if (a === "me" && depth === 1 && method === "GET") return me(ctx);
  if (a === "sessions") {
    if (depth === 1 && method === "POST") return createSession(ctx, await readJson(request));
    if (depth >= 2) {
      const session = await ensureDrawn(ctx, await findSession(db, b));
      if (depth === 2 && method === "GET") return sessionResponse(ctx, session);
      if (depth === 2 && method === "PATCH") return updateSession(ctx, session, await readJson(request));
      if (depth === 2 && method === "DELETE") return deleteSession(ctx, session);
      if (depth === 3 && c === "draw" && method === "POST") return drawNow(ctx, session);
      if (depth === 3 && c === "reveal" && method === "POST") return revealNow(ctx, session);
      if (depth === 3 && c === "leftover-draw" && method === "POST") return leftoverDrawNow(ctx, session);
      if (depth === 3 && c === "players" && method === "POST") return join(ctx, session);
      if (depth === 4 && c === "coop" && method === "GET") return coopInvite(ctx, session, d);
      if (depth === 4 && c === "coop" && method === "POST") return joinCoop(ctx, session, d);
      if (depth === 3 && c === "pick" && method === "POST") return lockIn(ctx, session, await readJson(request));
      if (depth === 4 && c === "players" && method === "DELETE") return removePlayer(ctx, session, d);
    }
  }

  throw new HttpError(404, "No such API route.");
}

// ---------------------------------------------------------------- access and phases

function requireUser(ctx: Ctx): User {
  if (!ctx.user) throw new HttpError(401, "Sign in with Discord first.");
  return ctx.user;
}

function requireHost(ctx: Ctx, session: SessionRow): User {
  const user = requireUser(ctx);
  if (user.id !== session.host_id) throw new HttpError(403, "Only the host can do that.");
  return user;
}

const openSessionLimit = (env: Env) => Math.max(1, Number(env.MAX_OPEN_SESSIONS) || 10);

/**
 * SQL condition for "sign-ups are still open" on a sessions row, `now` being the
 * given parameter. That is before the first draw, or, with a leftover draw, until
 * that one. A draw date that passed counts as drawn even if nobody opened the
 * session since. This is also what counts toward the open-sessions limit.
 */
const signupsOpenSql = (now: string, s = "") =>
  `((${s}drawn_at IS NULL AND ${s}draw_at > ${now}) OR ` +
  `(${s}leftover_at IS NOT NULL AND ${s}leftover_drawn_at IS NULL AND ${s}leftover_at > ${now}))`;

function signupsOpen(s: SessionRow, now: number): boolean {
  if (s.drawn_at === null && now < s.draw_at) return true;
  return s.leftover_at !== null && s.leftover_drawn_at === null && now < s.leftover_at;
}

const isRevealed = (s: SessionRow, now: number) => s.drawn_at !== null && now >= s.reveal_at;

// ---------------------------------------------------------------- handlers

function meta(env: Env): Response {
  return json({
    // Axes and points let the page count the combinations an ethics filter leaves while the host edits it.
    rulesets: Object.entries(RULESETS).map(([id, r]) => ({ id, label: r.label, axes: r.axes, ethicPoints: r.ethicPoints })),
    origins: Object.keys(ORIGINS),
    maxPlayers: MAX_PLAYERS,
    maxOptions: MAX_OPTIONS,
    maxPartners: MAX_PARTNERS,
    maxOpenSessions: openSessionLimit(env),
  });
}

async function me(ctx: Ctx): Promise<Response> {
  const { db, user, now } = ctx;
  if (!user) return json({ user: null, now });
  const columns = "s.id, s.name, s.draw_at, s.reveal_at, s.leftover_at, s.drawn_at, s.leftover_drawn_at, h.display_name AS host_name";
  const [open, hosted, joined] = await db.batch([
    db.prepare(`SELECT COUNT(*) AS n FROM sessions WHERE host_id = ?1 AND ${signupsOpenSql("?2")}`).bind(user.id, now),
    db
      .prepare(`SELECT ${columns} FROM sessions s JOIN users h ON h.id = s.host_id WHERE s.host_id = ? ORDER BY s.draw_at DESC LIMIT 50`)
      .bind(user.id),
    db
      .prepare(
        `SELECT ${columns} FROM sessions s JOIN users h ON h.id = s.host_id
         WHERE s.id IN (SELECT session_id FROM players WHERE user_id = ?1 UNION SELECT session_id FROM partners WHERE user_id = ?1)
         ORDER BY s.draw_at DESC LIMIT 50`,
      )
      .bind(user.id),
  ]);
  type ListRow = Pick<SessionRow, "id" | "name" | "draw_at" | "reveal_at" | "leftover_at" | "drawn_at" | "leftover_drawn_at" | "host_name">;
  const summary = (s: ListRow) => {
    const firstDone = s.drawn_at !== null || now >= s.draw_at;
    const lateOpen = s.leftover_at !== null && s.leftover_drawn_at === null && now < s.leftover_at;
    return {
      id: s.id,
      name: s.name,
      hostName: s.host_name,
      drawAt: s.draw_at,
      revealAt: s.reveal_at,
      leftoverAt: s.leftover_at,
      status: !firstDone ? "open" : now < s.reveal_at ? "drawn" : lateOpen ? "late" : "revealed",
    };
  };
  return json({
    user: publicUser(user),
    openSessions: (open.results[0] as { n: number }).n,
    maxOpenSessions: openSessionLimit(ctx.env),
    hosted: (hosted.results as ListRow[]).map(summary),
    joined: (joined.results as ListRow[]).map(summary),
    now,
  });
}

async function createSession(ctx: Ctx, body: Record<string, unknown>): Promise<Response> {
  const { db, now } = ctx;
  const user = requireUser(ctx);
  const name = cleanText(body.name, "Session name", 80);
  const settings = readSettings(body, {
    ruleset: "vanilla",
    optionsPerPlayer: 3,
    gestaltMin: 0,
    gestaltMax: 1,
    ethics: null,
    excludedOrigins: [],
  });
  const drawAt = readTime(body.drawAt, "Draw date");
  const revealAt = body.revealAt === undefined || body.revealAt === null ? drawAt : readTime(body.revealAt, "Reveal date");
  const leftoverAt = body.leftoverAt === undefined || body.leftoverAt === null ? null : readTime(body.leftoverAt, "Leftover draw date");
  checkDates(drawAt, revealAt, leftoverAt, now);

  const limit = openSessionLimit(ctx.env);
  const id = randomId(10);
  // The limit check and the insert are one statement, so two quick clicks can't both squeeze in.
  const result = await db
    .prepare(
      `INSERT INTO sessions (id, host_id, name, draw_at, reveal_at, leftover_at, ruleset, options_per_player,
         gestalt_min, gestalt_max, ethics, excluded_origins, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13
       WHERE (SELECT COUNT(*) FROM sessions WHERE host_id = ?2 AND ${signupsOpenSql("?13")}) < ?14`,
    )
    .bind(id, user.id, name, drawAt, revealAt, leftoverAt, settings.ruleset, settings.optionsPerPlayer,
      settings.gestaltMin, settings.gestaltMax, ...filterColumns(settings), now, limit)
    .run();
  if (result.meta.changes === 0)
    throw new HttpError(
      409,
      `You already host ${limit} open sessions, the most one account can have. Wait for one to finish its last draw, or delete one.`,
    );

  log("session created", { session: id, host: user.id });
  return json({ id }, 201);
}

async function sessionResponse(ctx: Ctx, session: SessionRow): Promise<Response> {
  const { db, user, now } = ctx;
  const players = await listPlayers(db, session.id);
  const isHost = user?.id === session.host_id;
  const mine = user ? seatOf(players, user.id) : undefined;
  const revealed = isRevealed(session, now);

  let lot: Lot | null = null;
  if (mine && revealed && mine.lot) {
    lot = JSON.parse(mine.lot) as Lot;
    if (mine.seen_at === null) {
      await db
        .prepare("UPDATE players SET seen_at = ? WHERE session_id = ? AND user_id = ? AND seen_at IS NULL")
        .bind(now, session.id, mine.user_id)
        .run();
    }
  }

  // How much is back in the pool, for everyone waiting on the leftover draw. Counts only, never names.
  let pool: { ethics: number; origins: number } | null = null;
  if (user && session.drawn_at !== null && session.leftover_at !== null && session.leftover_drawn_at === null) {
    const p = leftoverPool(settingsOf(session), gestaltCountOf(session, players), holdingsOf(players));
    pool = { ethics: p.ethics.length, origins: p.origins.length };
  }

  return json({
    session: { ...publicSession(session, now), playerCount: players.length, pool },
    viewer: user
      ? {
          id: user.id,
          isHost,
          joined: mine !== undefined,
          late: mine?.round === 2,
          lot,
          pick: mine && mine.locked_at !== null ? { ethic: (mine.pick_ethic ?? 0) + 1, origin: mine.pick_origin } : null,
          coop: !mine
            ? null
            : mine.user_id === user.id
              ? { role: "captain", token: await coopTokenOf(db, session.id, mine), captain: person(mine), partners: mine.partners.map(person) }
              : { role: "partner", captain: person(mine), partners: mine.partners.map(person) },
        }
      : null,
    // Names are only shown to signed-in Discord users. Whether someone locked in is
    // public; what they picked is not.
    players: user
      ? players.map((p) => ({
          ...person(p),
          partners: p.partners.map(person),
          late: p.round === 2,
          locked: p.locked_at !== null,
          ...(isHost && revealed ? { seen: p.seen_at !== null } : {}),
        }))
      : null,
    now,
  });
}

async function join(ctx: Ctx, session: SessionRow): Promise<Response> {
  const { db, now } = ctx;
  const user = requireUser(ctx);
  if (!signupsOpen(session, now)) throw new HttpError(409, "Sign-ups for this session are closed.");
  const limit = maxPlayers(settingsOf(session));

  // Only insert while sign-ups are open and there is room, checked in the same
  // statement as the insert. Someone who joins after the first draw is in round 2
  // and gets a lot from the leftover draw.
  const result = await db
    .prepare(
      `INSERT INTO players (session_id, user_id, joined_at, round)
       SELECT ?1, ?2, ?3, CASE WHEN s.drawn_at IS NULL AND s.draw_at > ?3 THEN 1 ELSE 2 END
       FROM sessions s
       WHERE s.id = ?1 AND ${signupsOpenSql("?3", "s.")}
         AND (SELECT COUNT(*) FROM players WHERE session_id = ?1) < ?4
         AND NOT EXISTS (SELECT 1 FROM partners WHERE session_id = ?1 AND user_id = ?2)
       ON CONFLICT (session_id, user_id) DO NOTHING`,
    )
    .bind(session.id, user.id, now, limit)
    .run();
  if (result.meta.changes === 0) {
    const players = await listPlayers(db, session.id);
    const seat = seatOf(players, user.id);
    if (seat && seat.user_id !== user.id)
      throw new HttpError(409, `You're already in as ${seat.display_name}'s co-op partner. Leave that first to get a lot of your own.`);
    if (!seat) {
      if (players.length >= limit) throw new HttpError(409, `This session is full (${limit} players).`);
      throw new HttpError(409, "Sign-ups for this session are closed.");
    }
  } else {
    log("player joined", { session: session.id, player: user.id, late: session.drawn_at !== null });
  }
  return sessionResponse(ctx, session);
}

// ---------------------------------------------------------------- co-op

function findCaptain(players: PlayerRow[], token: string): PlayerRow {
  const captain = players.find((p) => p.coop_token !== null && p.coop_token === token);
  if (!captain) throw new HttpError(404, "This co-op link doesn't work any more. Ask the player who sent it for a new one.");
  return captain;
}

/** What someone sees when they open a co-op link. Never anything about the lot. */
async function coopInvite(ctx: Ctx, session: SessionRow, token: string): Promise<Response> {
  const { db, user, now } = ctx;
  const players = await listPlayers(db, session.id);
  const captain = findCaptain(players, token);
  const state = coopState(players, captain, user?.id ?? null);
  return json({
    session: publicSession(session, now),
    signedIn: user !== null,
    // Like the roster: names are for signed-in users.
    captain: user ? person(captain) : null,
    partners: user ? captain.partners.map(person) : null,
    state,
    refusal: refusalFor(state),
    now,
  });
}

const COOP_REFUSALS: Partial<Record<CoopState, string>> = {
  "own-link": "This is your own co-op link. Send it to the players you want as your partners.",
  full: `This empire already has ${MAX_PARTNERS} co-op partners, the most it can have.`,
  elsewhere: "You're already another player's co-op partner in this session. Leave that first.",
  "has-partner": "You have co-op partners of your own. Remove them first if you want to join someone else.",
  "has-lot": "You already have a lot of your own in this session.",
};
const refusalFor = (state: CoopState): string | null => COOP_REFUSALS[state] ?? null;

/**
 * Become a player's co-op partner. This works at any time, also after the draws:
 * a partner needs no lot of their own. Someone who has a seat but no lot yet gives
 * up that seat. Both steps are one transaction and check the same conditions, so
 * nobody loses their seat without getting a partner's.
 */
async function joinCoop(ctx: Ctx, session: SessionRow, token: string): Promise<Response> {
  const { db, now } = ctx;
  const user = requireUser(ctx);
  const players = await listPlayers(db, session.id);
  const captain = findCaptain(players, token);
  const refuse = (state: CoopState) => {
    const refusal = refusalFor(state);
    if (refusal) throw new HttpError(409, refusal);
  };
  const state = coopState(players, captain, user.id);
  refuse(state);
  if (state === "joined") return json({ ok: true });

  const roomForUser = `EXISTS (SELECT 1 FROM players WHERE session_id = ?1 AND user_id = ?3 AND coop_token = ?4)
    AND (SELECT COUNT(*) FROM partners WHERE session_id = ?1 AND captain_id = ?3) < ${MAX_PARTNERS}
    AND NOT EXISTS (SELECT 1 FROM partners WHERE session_id = ?1 AND captain_id = ?2)`;
  const results = await db.batch([
    db
      .prepare(`DELETE FROM players WHERE session_id = ?1 AND user_id = ?2 AND lot IS NULL AND ${roomForUser}`)
      .bind(session.id, user.id, captain.user_id, token),
    db
      .prepare(
        `INSERT INTO partners (session_id, user_id, captain_id, joined_at)
         SELECT ?1, ?2, ?3, ?5
         WHERE ${roomForUser} AND NOT EXISTS (SELECT 1 FROM players WHERE session_id = ?1 AND user_id = ?2)
         ON CONFLICT DO NOTHING`,
      )
      .bind(session.id, user.id, captain.user_id, token, now),
  ]);
  if (results[1].meta.changes === 0) {
    // Something changed since we looked: say what it was.
    const latest = await listPlayers(db, session.id);
    const latestState = coopState(latest, findCaptain(latest, token), user.id);
    refuse(latestState);
    if (latestState !== "joined") throw new HttpError(409, "Couldn't join. Reload the page and try again.");
  } else {
    log("co-op partner joined", { session: session.id, player: captain.user_id, partner: user.id, gaveUpSeat: state === "switch" });
  }
  return json({ ok: true });
}

/**
 * Takes one partner out of a co-op; the player keeps their seat and lot, and other partners stay.
 * When the partner was removed rather than left, the old link stops working.
 */
async function removePartner(ctx: Ctx, session: SessionRow, seat: PlayerRow, partnerId: string): Promise<Response> {
  const { db } = ctx;
  const user = requireUser(ctx);
  if (![partnerId, seat.user_id, session.host_id].includes(user.id)) throw new HttpError(403, "Only the host or the player can do that.");
  const statements = [
    db.prepare("DELETE FROM partners WHERE session_id = ? AND user_id = ? AND captain_id = ?").bind(session.id, partnerId, seat.user_id),
  ];
  if (user.id !== partnerId)
    statements.push(db.prepare("UPDATE players SET coop_token = NULL WHERE session_id = ? AND user_id = ?").bind(session.id, seat.user_id));
  await db.batch(statements);
  log(user.id === partnerId ? "co-op partner left" : "co-op partner removed", { session: session.id, player: seat.user_id, partner: partnerId });
  return sessionResponse(ctx, session);
}

/** The player's co-op token, made the first time they look at a session they're in. */
async function coopTokenOf(db: D1Database, sessionId: string, seat: PlayerRow): Promise<string | null> {
  if (seat.coop_token !== null) return seat.coop_token;
  return db
    .prepare("UPDATE players SET coop_token = COALESCE(coop_token, ?) WHERE session_id = ? AND user_id = ? RETURNING coop_token")
    .bind(randomId(20), sessionId, seat.user_id)
    .first<string>("coop_token");
}

async function lockIn(ctx: Ctx, session: SessionRow, body: Record<string, unknown>): Promise<Response> {
  const { db, now } = ctx;
  const user = requireUser(ctx);
  const mine = seatOf(await listPlayers(db, session.id), user.id); // a co-op partner locks in for both
  if (!mine) throw new HttpError(409, "You're not in this session.");
  if (!mine.lot || !isRevealed(session, now)) throw new HttpError(409, "Your lot isn't revealed yet.");
  if (mine.locked_at !== null) throw new HttpError(409, "You've already locked in.");

  const lot = JSON.parse(mine.lot) as Lot;
  const option = body.ethic;
  if (typeof option !== "number" || !Number.isInteger(option) || option < 1 || option > lot.ethics.length)
    throw new HttpError(400, "Pick one of your ethic options.");
  let origin: string | null = null;
  if (lot.origins.length > 0) {
    const drawn = lot.origins.find((o) => o.name === body.origin);
    if (!drawn) throw new HttpError(400, "Pick one of your origins.");
    if (!drawn.fits.includes(option)) throw new HttpError(400, `${drawn.name} doesn't work with ethic option ${option}.`);
    origin = drawn.name;
  }

  const result = await db
    .prepare(
      `UPDATE players SET pick_ethic = ?, pick_origin = ?, locked_at = ?
       WHERE session_id = ? AND user_id = ? AND locked_at IS NULL AND lot IS NOT NULL`,
    )
    .bind(option - 1, origin, now, session.id, mine.user_id)
    .run();
  if (result.meta.changes === 0) throw new HttpError(409, "Couldn't lock in. Reload the page and try again.");
  log("player locked in", { session: session.id, player: mine.user_id, by: user.id });
  return sessionResponse(ctx, session);
}

async function removePlayer(ctx: Ctx, session: SessionRow, userId: string): Promise<Response> {
  const { db } = ctx;
  const user = requireUser(ctx);
  const seat = seatOf(await listPlayers(db, session.id), userId);
  if (seat && seat.user_id !== userId) return removePartner(ctx, session, seat, userId);
  const isHost = user.id === session.host_id;
  if (userId !== user.id && !isHost) throw new HttpError(403, "Only the host can do that.");

  // The host can remove anyone: before the first draw that's just taking them off
  // the roster, after it it forfeits their lot. Players can leave only while they
  // hold nothing yet. Co-op partners go with them (ON DELETE CASCADE).
  const result = isHost
    ? await db.prepare("DELETE FROM players WHERE session_id = ? AND user_id = ?").bind(session.id, userId).run()
    : await db
        .prepare(
          `DELETE FROM players WHERE session_id = ?1 AND user_id = ?2 AND lot IS NULL
             AND EXISTS (SELECT 1 FROM sessions WHERE id = ?1 AND (drawn_at IS NULL OR leftover_drawn_at IS NULL))`,
        )
        .bind(session.id, userId)
        .run();
  if (result.meta.changes === 0) {
    const stillThere = (await listPlayers(db, session.id)).some((p) => p.user_id === userId);
    if (stillThere) throw new HttpError(409, "Your lot has been drawn, so you can't leave any more. Ask the host to forfeit it.");
    throw new HttpError(404, "That player isn't in this session.");
  }
  const action = userId === user.id && !isHost ? "player left" : session.drawn_at === null ? "player removed" : "lot forfeited";
  log(action, { session: session.id, player: userId });
  return sessionResponse(ctx, session);
}

async function updateSession(ctx: Ctx, session: SessionRow, body: Record<string, unknown>): Promise<Response> {
  const { db, now } = ctx;
  requireHost(ctx, session);
  const name = body.name === undefined ? session.name : cleanText(body.name, "Session name", 80);
  const wantsLeftover = body.leftoverAt !== undefined;
  const leftoverIn = body.leftoverAt === null ? null : wantsLeftover ? readTime(body.leftoverAt, "Leftover draw date") : session.leftover_at;

  if (session.drawn_at === null) {
    const settings = readSettings(body, settingsOf(session));
    const drawAt = body.drawAt === undefined ? session.draw_at : readTime(body.drawAt, "Draw date");
    // A reveal date equal to the draw date means "reveal at the draw", so it moves along.
    const tied = session.reveal_at === session.draw_at;
    const revealAt =
      body.revealAt === undefined ? (tied ? drawAt : Math.max(session.reveal_at, drawAt)) : readTime(body.revealAt, "Reveal date");
    checkDates(drawAt, revealAt, leftoverIn, now);
    const count = (await listPlayers(db, session.id)).length;
    const limit = maxPlayers(settings);
    if (count > limit)
      throw new HttpError(409, `With these settings only ${limit} player${limit === 1 ? "" : "s"} fit, but ${count} have joined.`);

    const result = await db
      .prepare(
        `UPDATE sessions SET name = ?, draw_at = ?, reveal_at = ?, leftover_at = ?, ruleset = ?, options_per_player = ?,
           gestalt_min = ?, gestalt_max = ?, ethics = ?, excluded_origins = ?
         WHERE id = ? AND drawn_at IS NULL`,
      )
      .bind(name, drawAt, revealAt, leftoverIn, settings.ruleset, settings.optionsPerPlayer,
        settings.gestaltMin, settings.gestaltMax, ...filterColumns(settings), session.id)
      .run();
    if (result.meta.changes === 0) throw new HttpError(409, "The lots were drawn in the meantime. Reload the page.");
    return sessionResponse(ctx, await findSession(db, session.id));
  }

  // After the first draw: the draw date and lottery settings are fixed.
  const settings = settingsOf(session);
  const fixed: Record<string, unknown> = { drawAt: session.draw_at, ...settings };
  for (const key of Object.keys(fixed)) {
    if (body[key] !== undefined && JSON.stringify(body[key]) !== JSON.stringify(fixed[key]))
      throw new HttpError(409, "The lots have been drawn, so the draw date and lottery settings are fixed.");
  }

  let revealAt = session.reveal_at;
  if (body.revealAt !== undefined && body.revealAt !== session.reveal_at) {
    if (now >= session.reveal_at) throw new HttpError(409, "The lots are already revealed.");
    revealAt = Math.max(readTime(body.revealAt, "Reveal date"), session.drawn_at);
  }

  let leftoverAt = session.leftover_at;
  if (wantsLeftover && leftoverIn !== session.leftover_at) {
    if (session.leftover_drawn_at !== null) throw new HttpError(409, "The leftover draw has already happened.");
    if (leftoverIn === null) {
      const late = (await listPlayers(db, session.id)).filter((p) => p.round === 2).length;
      if (late > 0) throw new HttpError(409, `${late} player(s) joined late and are waiting for the leftover draw, so it can't be cancelled.`);
    } else if (leftoverIn < now - 60_000) {
      throw new HttpError(400, "The leftover draw date must be in the future.");
    }
    leftoverAt = leftoverIn;
  }
  if (leftoverAt !== null && leftoverAt < revealAt) throw new HttpError(400, "The leftover draw can't be before the reveal.");
  if (leftoverAt !== null && leftoverAt > session.draw_at + MAX_LEAD_TIME_MS) throw new HttpError(400, "The leftover draw is too far after the first draw.");

  const result = await db
    .prepare("UPDATE sessions SET name = ?, reveal_at = ?, leftover_at = ? WHERE id = ? AND leftover_drawn_at IS NULL")
    .bind(name, revealAt, leftoverAt, session.id)
    .run();
  if (result.meta.changes === 0) {
    // Only the name can still change once the leftover draw ran.
    await db.prepare("UPDATE sessions SET name = ? WHERE id = ?").bind(name, session.id).run();
  }
  return sessionResponse(ctx, await findSession(db, session.id));
}

async function drawNow(ctx: Ctx, session: SessionRow): Promise<Response> {
  const { db, now } = ctx;
  requireHost(ctx, session);
  if (session.drawn_at === null) {
    await db
      .prepare(
        `UPDATE sessions SET reveal_at = CASE WHEN reveal_at = draw_at THEN ?1 ELSE reveal_at END, draw_at = ?1
         WHERE id = ?2 AND drawn_at IS NULL`,
      )
      .bind(now, session.id)
      .run();
    session = await ensureDrawn(ctx, await findSession(db, session.id));
  }
  return sessionResponse(ctx, session);
}

async function revealNow(ctx: Ctx, session: SessionRow): Promise<Response> {
  const { db, now } = ctx;
  requireHost(ctx, session);
  if (session.drawn_at === null) throw new HttpError(409, "Draw the lots first.");
  await db.prepare("UPDATE sessions SET reveal_at = ? WHERE id = ? AND reveal_at > ?").bind(now, session.id, now).run();
  log("lots revealed early", { session: session.id });
  return sessionResponse(ctx, await findSession(db, session.id));
}

async function leftoverDrawNow(ctx: Ctx, session: SessionRow): Promise<Response> {
  const { db, now } = ctx;
  requireHost(ctx, session);
  if (session.leftover_at === null) throw new HttpError(409, "This session has no leftover draw.");
  if (session.leftover_drawn_at === null) {
    if (!isRevealed(session, now)) throw new HttpError(409, "Reveal the first lots before the leftover draw.");
    await db.prepare("UPDATE sessions SET leftover_at = ? WHERE id = ? AND leftover_drawn_at IS NULL").bind(now, session.id).run();
    session = await ensureDrawn(ctx, await findSession(db, session.id));
  }
  return sessionResponse(ctx, session);
}

async function deleteSession(ctx: Ctx, session: SessionRow): Promise<Response> {
  const { db } = ctx;
  requireHost(ctx, session);
  await db.batch([
    db.prepare("DELETE FROM players WHERE session_id = ?").bind(session.id),
    db.prepare("DELETE FROM sessions WHERE id = ?").bind(session.id),
  ]);
  log("session deleted", { session: session.id });
  return json({ ok: true });
}

// ---------------------------------------------------------------- the draws

/** Runs whichever draws are due. Called on every session request, so no cron job is needed. */
async function ensureDrawn(ctx: Ctx, session: SessionRow): Promise<SessionRow> {
  return ensureLeftoverDraw(ctx, await ensureFirstDraw(ctx, session));
}

/**
 * The first draw, for everyone who joined before the draw date. The whole draw is
 * one D1 batch (a transaction), and the session is only claimed if the round-1
 * roster is still the one the lots were drawn for, so concurrent requests can't
 * draw twice or leave someone without a lot.
 */
async function ensureFirstDraw(ctx: Ctx, session: SessionRow): Promise<SessionRow> {
  const { db, now } = ctx;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (session.drawn_at !== null || now < session.draw_at) return session;

    const ids = (await listPlayers(db, session.id)).filter((p) => p.round === 1).map((p) => p.user_id);
    const settings = settingsOf(session);
    const pool = firstPool(settings);
    const gestaltCount = countGestalts(pool.ethics);
    const lots = dealFromPool(ids, pool, settings.optionsPerPlayer);
    const results = await db.batch([
      db
        .prepare(
          `UPDATE sessions SET drawn_at = ?1, gestalt_count = ?4
           WHERE id = ?2 AND drawn_at IS NULL AND (SELECT COUNT(*) FROM players WHERE session_id = ?2 AND round = 1) = ?3`,
        )
        .bind(now, session.id, ids.length, gestaltCount),
      ...ids.map((uid) =>
        db
          .prepare(
            `UPDATE players SET lot = ?1
             WHERE session_id = ?2 AND user_id = ?3 AND lot IS NULL AND (SELECT drawn_at FROM sessions WHERE id = ?2) = ?4`,
          )
          .bind(JSON.stringify(lots.get(uid)), session.id, uid, now),
      ),
    ]);
    if (results[0].meta.changes === 1) {
      log("lots drawn", { session: session.id, players: ids.length });
      return { ...session, drawn_at: now, gestalt_count: gestaltCount };
    }
    session = await findSession(db, session.id); // someone else drew, or the roster changed
  }
  throw new HttpError(503, "The draw is busy. Please try again in a moment.");
}

/**
 * The leftover draw, for everyone who joined after the first draw. Deals from
 * what nobody holds: undealt options, the unpicked rest of locked-in lots, and
 * forfeited lots. Players who haven't locked in keep their whole lot.
 *
 * Reading the pool and writing the lots aren't one transaction, but the pool can
 * only grow in between (a lock-in or a forfeit returns things), so a slightly
 * stale pool never deals something twice.
 */
async function ensureLeftoverDraw(ctx: Ctx, session: SessionRow): Promise<SessionRow> {
  const { db, now } = ctx;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (session.drawn_at === null || session.leftover_at === null || session.leftover_drawn_at !== null || now < session.leftover_at)
      return session;

    const players = await listPlayers(db, session.id);
    const late = players.filter((p) => p.round === 2).map((p) => p.user_id);
    const settings = settingsOf(session);
    const pool = leftoverPool(settings, gestaltCountOf(session, players), holdingsOf(players));
    const lots = dealFromPool(late, pool, settings.optionsPerPlayer);
    const results = await db.batch([
      db
        .prepare(
          `UPDATE sessions SET leftover_drawn_at = ?1
           WHERE id = ?2 AND drawn_at IS NOT NULL AND leftover_drawn_at IS NULL
             AND (SELECT COUNT(*) FROM players WHERE session_id = ?2 AND round = 2) = ?3`,
        )
        .bind(now, session.id, late.length),
      ...late.map((uid) =>
        db
          .prepare(
            `UPDATE players SET lot = ?1
             WHERE session_id = ?2 AND user_id = ?3 AND lot IS NULL AND (SELECT leftover_drawn_at FROM sessions WHERE id = ?2) = ?4`,
          )
          .bind(JSON.stringify(lots.get(uid)), session.id, uid, now),
      ),
    ]);
    if (results[0].meta.changes === 1) {
      log("leftovers drawn", { session: session.id, players: late.length, poolEthics: pool.ethics.length, poolOrigins: pool.origins.length });
      return { ...session, leftover_drawn_at: now };
    }
    session = await findSession(db, session.id);
  }
  throw new HttpError(503, "The draw is busy. Please try again in a moment.");
}

function holdingsOf(players: PlayerRow[]): Holding[] {
  return players
    .filter((p) => p.lot !== null)
    .map((p) => ({
      lot: JSON.parse(p.lot!) as Lot,
      pick: p.locked_at !== null ? { ethic: p.pick_ethic ?? 0, origin: p.pick_origin } : undefined,
    }));
}

/**
 * How many Gestalt options the first draw put in play. The migration fills this in
 * for sessions drawn before it was recorded; one drawn by the old code between the
 * migration and the deploy falls back to counting the lots.
 */
function gestaltCountOf(session: SessionRow, players: PlayerRow[]): number {
  if (session.gestalt_count !== null) return session.gestalt_count;
  return players.reduce((n, p) => n + (p.lot ? countGestalts((JSON.parse(p.lot) as Lot).ethics) : 0), 0);
}

// ---------------------------------------------------------------- data access and views

async function findSession(db: D1Database, id: string): Promise<SessionRow> {
  const row = await db
    .prepare(
      `SELECT s.*, u.display_name AS host_name, u.avatar AS host_avatar
       FROM sessions s JOIN users u ON u.id = s.host_id WHERE s.id = ?`,
    )
    .bind(id)
    .first<SessionRow>();
  if (!row) throw new HttpError(404, "This session doesn't exist (any more).");
  return row;
}

async function listPlayers(db: D1Database, sessionId: string): Promise<PlayerRow[]> {
  // One batch, so the partners belong to exactly these players.
  const [players, partners] = await db.batch([
    db
      .prepare(
        `SELECT p.user_id, u.display_name, u.avatar, p.joined_at, p.round, p.lot, p.seen_at, p.pick_ethic, p.pick_origin, p.locked_at, p.coop_token
         FROM players p JOIN users u ON u.id = p.user_id
         WHERE p.session_id = ? ORDER BY p.round, p.joined_at, u.display_name`,
      )
      .bind(sessionId),
    db
      .prepare(
        `SELECT c.captain_id, c.user_id, u.display_name, u.avatar FROM partners c JOIN users u ON u.id = c.user_id
         WHERE c.session_id = ? ORDER BY c.joined_at, u.display_name`,
      )
      .bind(sessionId),
  ]);
  const partnerRows = partners.results as (PersonRow & { captain_id: string })[];
  return (players.results as Omit<PlayerRow, "partners">[]).map((p) => ({
    ...p,
    partners: partnerRows.filter((c) => c.captain_id === p.user_id),
  }));
}

/** The seat someone plays from: their own, or the one they share as a co-op partner. */
const seatOf = (players: PlayerRow[], userId: string) => players.find((p) => p.user_id === userId || p.partners.some((c) => c.user_id === userId));

const person = (p: PersonRow) => ({ id: p.user_id, name: p.display_name, avatarUrl: avatarUrl(p.user_id, p.avatar) });

/** What anyone with a link may know about a session. */
function publicSession(s: SessionRow, now: number) {
  const settings = settingsOf(s);
  return {
    id: s.id,
    name: s.name,
    host: { id: s.host_id, name: s.host_name, avatarUrl: avatarUrl(s.host_id, s.host_avatar) },
    drawAt: s.draw_at,
    revealAt: s.reveal_at,
    leftoverAt: s.leftover_at,
    drawn: s.drawn_at !== null,
    revealed: isRevealed(s, now),
    leftoverDrawn: s.leftover_drawn_at !== null,
    open: signupsOpen(s, now),
    settings,
    rulesetLabel: RULESETS[settings.ruleset].label,
    maxPlayers: maxPlayers(settings),
  };
}

function settingsOf(s: SessionRow): Settings {
  return {
    ruleset: s.ruleset as RulesetId,
    optionsPerPlayer: s.options_per_player,
    gestaltMin: s.gestalt_min,
    gestaltMax: s.gestalt_max,
    ethics: s.ethics === null ? null : (JSON.parse(s.ethics) as string[]),
    excludedOrigins: s.excluded_origins === null ? [] : (JSON.parse(s.excluded_origins) as string[]),
  };
}

/** The ethics and excluded_origins column values; NULL when nothing is filtered. */
function filterColumns(settings: Settings): [string | null, string | null] {
  return [
    settings.ethics === null ? null : JSON.stringify(settings.ethics),
    settings.excludedOrigins.length === 0 ? null : JSON.stringify(settings.excludedOrigins),
  ];
}

function publicUser(u: User) {
  return { id: u.id, name: u.display_name, username: u.username, avatarUrl: avatarUrl(u.id, u.avatar) };
}

// ---------------------------------------------------------------- input

function cleanText(value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw new HttpError(400, `${field} is required.`);
  // Drop control characters, collapse runs of whitespace.
  const text = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!text) throw new HttpError(400, `${field} is required.`);
  if (text.length > max) throw new HttpError(400, `${field} can be at most ${max} characters.`);
  return text;
}

function readTime(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new HttpError(400, `${field} is missing or invalid.`);
  return Math.round(value);
}

function checkDates(drawAt: number, revealAt: number, leftoverAt: number | null, now: number): void {
  if (drawAt < now - 60_000) throw new HttpError(400, "The draw date must be in the future.");
  if (drawAt > now + MAX_LEAD_TIME_MS) throw new HttpError(400, "The draw date can be at most a year away.");
  if (revealAt < drawAt) throw new HttpError(400, "The reveal date can't be before the draw date.");
  if (revealAt > drawAt + MAX_LEAD_TIME_MS) throw new HttpError(400, "The reveal date is too far after the draw.");
  if (leftoverAt !== null && leftoverAt < revealAt) throw new HttpError(400, "The leftover draw can't be before the reveal.");
  if (leftoverAt !== null && leftoverAt > drawAt + MAX_LEAD_TIME_MS) throw new HttpError(400, "The leftover draw is too far after the first draw.");
}

function readSettings(body: Record<string, unknown>, base: Settings): Settings {
  const ruleset = body.ruleset ?? base.ruleset;
  if (typeof ruleset !== "string" || !(ruleset in RULESETS)) throw new HttpError(400, "Unknown ruleset.");
  const options = body.optionsPerPlayer ?? base.optionsPerPlayer;
  if (typeof options !== "number" || !Number.isInteger(options) || options < 1 || options > MAX_OPTIONS)
    throw new HttpError(400, `Ethic options per player must be between 1 and ${MAX_OPTIONS}.`);
  const rules = RULESETS[ruleset as RulesetId];

  // A ruleset change without a new ethics list drafts all of the new ruleset's ethics.
  const ethics = readEthics(body.ethics !== undefined ? body.ethics : ruleset === base.ruleset ? base.ethics : null, rules);
  const excludedOrigins = readExcludedOrigins(body.excludedOrigins ?? base.excludedOrigins);
  const combos = draftCombos({ ruleset: ruleset as RulesetId, ethics }).length;
  if (combos < options)
    throw new HttpError(
      400,
      `The ethics you picked make ${combos === 0 ? "no" : `only ${combos}`} legal combination${combos === 1 ? "" : "s"} ` +
        `(${rules.ethicPoints} ethic points each), but every player needs ${options}. Allow more ethics, or give players fewer options.`,
    );

  const gestaltMin = body.gestaltMin ?? base.gestaltMin;
  const gestaltMax = body.gestaltMax ?? base.gestaltMax;
  const limit = maxPlayers({ ruleset: ruleset as RulesetId, optionsPerPlayer: options, ethics });
  for (const value of [gestaltMin, gestaltMax]) {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > limit)
      throw new HttpError(400, `Gestalt slots must be whole numbers from 0 to ${limit} (the player limit with these settings).`);
  }
  if ((gestaltMin as number) > (gestaltMax as number)) throw new HttpError(400, "The fewest Gestalt slots can't be more than the most.");
  return {
    ruleset: ruleset as RulesetId,
    optionsPerPlayer: options,
    gestaltMin: gestaltMin as number,
    gestaltMax: gestaltMax as number,
    ethics,
    excludedOrigins,
  };
}

/** The allowed ethics in the ruleset's order, or null when that's all of them. */
function readEthics(value: unknown, rules: Ruleset): string[] | null {
  if (value === null) return null;
  const all = rulesetEthics(rules);
  if (!Array.isArray(value) || value.length > all.length * 2 || value.some((e) => typeof e !== "string"))
    throw new HttpError(400, "The ethics to draft must be a list of ethic names.");
  const unknown = value.find((e) => !all.includes(e));
  if (unknown !== undefined) throw new HttpError(400, `${unknown} isn't an ethic in this ruleset.`);
  const allowed = all.filter((e) => value.includes(e));
  return allowed.length === all.length ? null : allowed;
}

/** The excluded origins in the game data's order. */
function readExcludedOrigins(value: unknown): string[] {
  const all = Object.keys(ORIGINS);
  if (!Array.isArray(value) || value.length > all.length * 2 || value.some((o) => typeof o !== "string"))
    throw new HttpError(400, "The excluded origins must be a list of origin names.");
  const unknown = value.find((o) => !all.includes(o));
  if (unknown !== undefined) throw new HttpError(400, `${unknown} isn't a known origin.`);
  return all.filter((o) => value.includes(o));
}
