// Stellaris Lottery front end: one small page that renders one of three views.
//   /          sign in, open a session, list your sessions
//   /s/<id>    a session: join it, see your lot, and (for the host) manage it
//   /s/<id>/coop/<token>   an invite to become a player's co-op partner
// Everyone signs in with Discord; the login lives in an HttpOnly cookie.

const app = document.getElementById("app");
const account = document.getElementById("account");
let clockOffset = 0; // server time minus local time
let ticker = null;
let onDeadline = null;

// ------------------------------------------------------------------ helpers

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* empty or non-JSON body */
  }
  if (!res.ok) throw new ApiError(data?.error ?? `Request failed (${res.status}).`, res.status);
  if (typeof data?.now === "number") clockOffset = data.now - Date.now();
  return data;
}

/** Build an element. Children are appended as text unless they are nodes, so user data is never parsed as HTML. */
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : String(child));
  }
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") el.className = value;
    else if (key === "value") el.value = value;
    else if (key.startsWith("on")) el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === "dataset") Object.assign(el.dataset, value);
    else el.setAttribute(key, value === true ? "" : value);
  }
  return el;
}

const now = () => Date.now() + clockOffset;

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "short" });
const shortDateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const formatDate = (ms) => dateFormat.format(new Date(ms));

function formatDuration(ms) {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const hrs = Math.floor((s % 86400) / 3600);
  const min = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, "0");
  if (d > 0) return `${d}d ${hrs}h ${pad(min)}m`;
  if (hrs > 0) return `${hrs}h ${pad(min)}m ${pad(sec)}s`;
  return `${min}m ${pad(sec)}s`;
}

/** A live countdown to `ms`. When it runs out the current view reloads its data. */
function countdown(ms) {
  return h("span", { class: "countdown", dataset: { until: String(ms) } }, formatDuration(Math.max(0, ms - now())));
}

function startTicker(refresh) {
  clearInterval(ticker);
  onDeadline = refresh;
  const tick = (first) => {
    for (const el of document.querySelectorAll("[data-until]")) {
      const left = Number(el.dataset.until) - now();
      el.textContent = left > 0 ? formatDuration(left) : "now";
      if (left <= 0 && !el.dataset.fired) {
        el.dataset.fired = "1";
        if (!first && onDeadline) setTimeout(onDeadline, 1200);
      }
    }
  };
  tick(true);
  ticker = setInterval(() => tick(false), 1000);
}

/** <input type="datetime-local"> works in local time without a zone. */
function toLocalInput(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const fromLocalInput = (value) => new Date(value).getTime();

const loginHref = (returnTo = location.pathname) => `/api/auth/login?return=${encodeURIComponent(returnTo)}`;

function discordButton(label = "Sign in with Discord") {
  return h(
    "a",
    { class: "btn btn-discord", href: loginHref() },
    svg("svg", { class: "discord-mark", viewBox: "0 0 24 24", "aria-hidden": "true" },
      svg("path", { d: "M20.3 4.4A19.6 19.6 0 0 0 15.4 3l-.6 1.3a18.2 18.2 0 0 0-5.6 0L8.6 3a19.5 19.5 0 0 0-4.9 1.5C.6 9.1-.3 13.6.2 18a19.7 19.7 0 0 0 6 3l1.3-2a12.8 12.8 0 0 1-2-1l.5-.4a14 14 0 0 0 12 0l.5.4-2 1 1.3 2a19.6 19.6 0 0 0 6-3c.5-5.1-.8-9.6-3.5-13.6ZM8 15.3c-1.2 0-2.2-1.1-2.2-2.4S6.8 10.5 8 10.5s2.2 1.1 2.2 2.4-1 2.4-2.2 2.4Zm8 0c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4Z" })),
    label,
  );
}

function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...children);
  return el;
}

function avatar(person, size = "") {
  if (person.avatarUrl)
    return h("img", { class: `avatar ${size}`, src: person.avatarUrl, alt: "", width: 28, height: 28, loading: "lazy", referrerpolicy: "no-referrer" });
  return h("span", { class: `avatar avatar-fallback ${size}`, "aria-hidden": "true" }, (person.name || "?").trim().charAt(0).toUpperCase());
}

function copyButton(getText, label = "Copy") {
  const button = h("button", { type: "button", class: "btn btn-small" }, label);
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(getText());
      button.textContent = "Copied!";
    } catch {
      button.textContent = "Select and copy it";
    }
    setTimeout(() => (button.textContent = label), 1800);
  });
  return button;
}

function linkBox(url, note) {
  return h(
    "div",
    { class: "linkbox" },
    h("input", { type: "text", readonly: true, value: url, "aria-label": "Link", onfocus: (e) => e.target.select() }),
    copyButton(() => url),
    note ? h("p", { class: "hint" }, note) : null,
  );
}

const STATUS = {
  open: ["pill-open", "Sign-ups open"],
  drawn: ["pill-drawn", "Lots drawn"],
  late: ["pill-late", "Late sign-ups open"],
  revealed: ["pill-revealed", "Lots revealed"],
};
const leftoverPending = (s) => s.leftoverAt !== null && !s.leftoverDrawn;
const statusOf = (s) => (!s.drawn ? "open" : !s.revealed ? "drawn" : leftoverPending(s) ? "late" : "revealed");
const statusPill = (status) => h("span", { class: `pill ${STATUS[status][0]}` }, STATUS[status][1]);

function timeline(s) {
  const sameTime = s.revealAt === s.drawAt;
  const hasLeftover = s.leftoverAt !== null;
  const step = (done, title, at, note) =>
    h("li", { class: done ? "done" : "" }, h("span", { class: "step-dot" }),
      h("div", {}, h("strong", {}, title), h("div", { class: "muted" }, formatDate(at)),
        !done ? h("div", { class: "muted" }, "in ", countdown(at)) : null,
        note ? h("div", { class: "muted small" }, note) : null));
  const firstTitle = hasLeftover ? "First draw" : "Lots drawn, sign-ups close";
  return h("ol", { class: "timeline" },
    step(s.drawn, sameTime ? `${firstTitle}${hasLeftover ? ", lots revealed" : " and revealed"}` : firstTitle, s.drawAt),
    sameTime ? null : step(s.revealed, "Lots revealed, players can lock in", s.revealAt),
    hasLeftover
      ? step(s.leftoverDrawn, "Leftover draw, late sign-ups close", s.leftoverAt,
        "Late joiners get lots from what locked-in and forfeited players handed back.")
      : null);
}

function settingsSummary(s) {
  const { optionsPerPlayer: n, gestaltMin: min, gestaltMax: max, ethics, excludedOrigins } = s.settings;
  const gestalt = max === 0 ? "no Gestalt slots" : min === max ? `${min} Gestalt slot${min === 1 ? "" : "s"}` : `${min}–${max} Gestalt slots`;
  const parts = [s.rulesetLabel, `${n} ethic option${n === 1 ? "" : "s"} per player`, gestalt];
  const rules = META?.rulesets.find((r) => r.id === s.settings.ruleset);
  if (ethics) parts.push(rules ? `${ethics.length} of ${rulesetEthics(rules).length} ethics` : `${ethics.length} ethics`);
  if (excludedOrigins.length) parts.push(`${excludedOrigins.length} origin${excludedOrigins.length === 1 ? "" : "s"} left out`);
  return parts.join(" · ");
}

/** For everyone: which ethics and origins the host limited the draft to. Nothing when it drafts everything. */
function draftRules(s) {
  const { ethics, excludedOrigins } = s.settings;
  if (!ethics && excludedOrigins.length === 0) return null;
  return h("details", { class: "draft-rules" },
    h("summary", {}, "What's in the draft"),
    ethics
      ? [h("p", { class: "small muted" }, "Ethic combinations are built only from:"), h("div", { class: "chips" }, ethics.map(ethicChip))]
      : h("p", { class: "small muted" }, "All ethics are in."),
    excludedOrigins.length
      ? [h("p", { class: "small muted" }, "Origins left out:"), h("p", { class: "small" }, excludedOrigins.join(", "))]
      : h("p", { class: "small muted" }, "All origins are in."));
}

let META = null;
async function loadMeta() {
  META ??= await api("/meta");
  return META;
}

/** Every single ethic of a ruleset, in the order the server uses: per axis, fanatic and regular of each side. */
function rulesetEthics(rules) {
  return rules.axes.flatMap((a) => [`Fanatic ${a.pos}`, a.pos, a.neg, `Fanatic ${a.neg}`]);
}

/** How many legal combinations (each spending the ruleset's ethic points) use only allowed ethics. */
function countCombos(rules, allowed) {
  let count = 0;
  const walk = (axis, left) => {
    if (axis === rules.axes.length) {
      if (left === 0) count++;
      return;
    }
    const a = rules.axes[axis];
    for (const v of [-2, -1, 0, 1, 2]) {
      if (Math.abs(v) > left) continue;
      if (v !== 0) {
        const side = v > 0 ? a.pos : a.neg;
        if (!allowed.has(Math.abs(v) === 2 ? `Fanatic ${side}` : side)) continue;
      }
      walk(axis + 1, left - Math.abs(v));
    }
  };
  walk(0, rules.ethicPoints);
  return count;
}

/**
 * Pick which ethics and origins a session drafts. `options()` reads the current
 * ethic options per player, for the "room for N players" note. Call refresh()
 * when that changes and setRuleset() when the ruleset does.
 */
function draftPicker(settings, { disabled = false, options }) {
  let rules = META.rulesets.find((r) => r.id === settings.ruleset);
  const allowed = new Set(settings.ethics ?? rulesetEthics(rules));
  const excluded = new Set(settings.excludedOrigins);

  const ethicsSummary = h("summary", {});
  const ethicsGrid = h("div", { class: "ethic-axes" });
  const comboNote = h("p", { class: "hint" });
  const originsSummary = h("summary", {});
  const toggleAll = (set, names, on) => {
    for (const n of names) on ? set.add(n) : set.delete(n);
    build();
  };
  const ethicButtons = h("div", { class: "button-row" },
    h("button", { type: "button", class: "btn btn-small", disabled, onclick: () => toggleAll(allowed, rulesetEthics(rules), true) }, "All ethics"),
    h("button", { type: "button", class: "btn btn-small", disabled, onclick: () => toggleAll(allowed, rulesetEthics(rules), false) }, "None"));
  const originNames = [...META.origins].sort((a, b) => a.localeCompare(b));
  const originList = h("div", { class: "origin-checks" });
  const originButtons = h("div", { class: "button-row" },
    h("button", { type: "button", class: "btn btn-small", disabled, onclick: () => toggleAll(excluded, originNames, false) }, "All origins"),
    h("button", { type: "button", class: "btn btn-small", disabled, onclick: () => toggleAll(excluded, originNames, true) }, "None"));

  const ethicToggle = (name) =>
    h("label", { class: "ethic-toggle", title: name },
      h("input", {
        type: "checkbox", checked: allowed.has(name), disabled, "aria-label": name,
        onchange: (e) => { e.target.checked ? allowed.add(name) : allowed.delete(name); refresh(); },
      }),
      ethicChip(name));

  function build() {
    ethicsGrid.replaceChildren(...rules.axes.map((a) =>
      h("div", { class: "ethic-axis" }, [`Fanatic ${a.pos}`, a.pos, a.neg, `Fanatic ${a.neg}`].map(ethicToggle))));
    originList.replaceChildren(...originNames.map((name) =>
      h("label", { class: "check origin-check" },
        h("input", {
          type: "checkbox", checked: !excluded.has(name), disabled,
          onchange: (e) => { e.target.checked ? excluded.delete(name) : excluded.add(name); refresh(); },
        }),
        name)));
    refresh();
  }

  function refresh() {
    const total = rulesetEthics(rules).length;
    const picked = rulesetEthics(rules).filter((e) => allowed.has(e)).length;
    ethicsSummary.textContent = picked === total ? `Ethics: all ${total} in the draft` : `Ethics: ${picked} of ${total} in the draft`;
    const combos = countCombos(rules, allowed);
    const n = Math.max(1, Number(options()) || 1);
    const room = Math.min(META.maxPlayers, Math.floor(combos / n));
    comboNote.className = room === 0 ? "hint hint-warn" : "hint";
    comboNote.textContent = room === 0
      ? `These ethics make ${combos === 0 ? "no" : `only ${combos}`} legal combination${combos === 1 ? "" : "s"} of ${rules.ethicPoints} ethic points, not enough for ${n} option${n === 1 ? "" : "s"} per player.`
      : `${combos} legal combination${combos === 1 ? "" : "s"} of ${rules.ethicPoints} ethic points: room for up to ${room} player${room === 1 ? "" : "s"} with ${n} option${n === 1 ? "" : "s"} each.`;
    const out = originNames.filter((o) => excluded.has(o)).length;
    originsSummary.textContent = out === 0 ? `Origins: all ${originNames.length} in the draft` : `Origins: ${originNames.length - out} of ${originNames.length} in the draft`;
  }

  build();
  const filtered = settings.ethics !== null || settings.excludedOrigins.length > 0;
  return {
    element: h("div", { class: "draft-picker" },
      h("details", { class: "advanced", open: filtered && settings.ethics !== null }, ethicsSummary,
        disabled
          ? null
          : [h("p", { class: "hint" }, "Click an ethic to take it out of the draft or put it back; fanatic and regular count separately. A combination is drafted only if all its ethics are in."),
            ethicButtons],
        ethicsGrid, comboNote),
      h("details", { class: "advanced", open: settings.excludedOrigins.length > 0 }, originsSummary,
        h("p", { class: "hint" }, "Untick an origin to leave it out of the draft."), disabled ? null : originButtons, originList)),
    refresh,
    setRuleset(id) {
      const wasAll = rulesetEthics(rules).every((e) => allowed.has(e));
      rules = META.rulesets.find((r) => r.id === id);
      // Keep the ticks for ethics both rulesets share; the new ruleset's own ethics start ticked.
      for (const e of rulesetEthics(rules)) if (wasAll || !META.rulesets.some((r) => r.id !== id && rulesetEthics(r).includes(e))) allowed.add(e);
      build();
    },
    value() {
      const all = rulesetEthics(rules);
      const ethics = all.filter((e) => allowed.has(e));
      return { ethics: ethics.length === all.length ? null : ethics, excludedOrigins: originNames.filter((o) => excluded.has(o)) };
    },
  };
}

/** Two number inputs for the Gestalt range; equal values mean an exact count. */
function gestaltRange(min, max, disabled) {
  const input = (name, value, label) =>
    h("input", { type: "number", name, min: 0, max: 30, step: 1, value: String(value), disabled, "aria-label": label });
  return h("div", { class: "field" }, "Gestalt slots",
    h("div", { class: "range" },
      input("gestaltMin", min, "Fewest Gestalt slots"), h("span", {}, "to"), input("gestaltMax", max, "Most Gestalt slots")));
}

const GESTALT_HINT =
  "Each Gestalt slot goes to a different player as their first ethic option. With a range, the draw picks a number in it at random; set both the same for an exact count.";

function ethicChip(name) {
  const fanatic = name.startsWith("Fanatic ");
  const base = name.replace(/^Fanatic /, "");
  return h("span", { class: `chip${fanatic ? " chip-fanatic" : ""}`, dataset: { ethic: base.toLowerCase().replace(/\s+/g, "-") } }, name);
}

function render(...nodes) {
  app.replaceChildren(...nodes.flat().filter(Boolean));
}

function renderError(err) {
  clearInterval(ticker);
  render(
    h("section", { class: "card card-error" }, h("h1", {}, "Something's wrong"), h("p", {}, err.message ?? String(err)),
      h("a", { class: "btn", href: "/" }, "Back to the start")),
  );
}

function formError(form, message) {
  let box = form.querySelector(".form-error");
  if (!box) {
    box = h("p", { class: "form-error", role: "alert" });
    form.append(box);
  }
  box.textContent = message ?? "";
  box.hidden = !message;
}

async function busy(button, work) {
  const text = button.textContent;
  button.disabled = true;
  button.textContent = "Working…";
  try {
    return await work();
  } finally {
    button.disabled = false;
    button.textContent = text;
  }
}

/** Runs a host or player action after an optional confirm, then re-renders. */
function actionButton(label, className, confirmText, work) {
  const button = h("button", { type: "button", class: className }, label);
  button.addEventListener("click", async () => {
    if (confirmText && !confirm(typeof confirmText === "function" ? confirmText() : confirmText)) return;
    try {
      await busy(button, work);
    } catch (err) {
      alert(err.message);
    }
  });
  return button;
}

function renderAccount(user) {
  if (!user) {
    account.replaceChildren(h("a", { class: "account-link", href: loginHref() }, "Sign in"));
    return;
  }
  const signOut = h("button", { type: "button", class: "account-link" }, "Sign out");
  signOut.addEventListener("click", async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    location.href = "/";
  });
  account.replaceChildren(avatar(user), h("span", { class: "account-name" }, user.name), signOut);
}

// ------------------------------------------------------------------ the space station

// A station in the middle and one ship per player in a berth around it, facing the station.
// Ships of players who joined since you last looked fly in; ships of players who left fly off.

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const ST = { w: 640, h: 300, cx: 320, cy: 150 };

function berthRing(n, rx, ry, offset) {
  return Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 + offset + (i * 2 * Math.PI) / n;
    const x = ST.cx + rx * Math.cos(a);
    const y = ST.cy + ry * Math.sin(a);
    const len = Math.hypot(x - ST.cx, y - ST.cy);
    // `face` turns a ship towards the station; `out` points away from it, where ships come from and go to.
    return { x, y, face: (Math.atan2(ST.cy - y, ST.cx - x) * 180) / Math.PI, out: [(x - ST.cx) / len, (y - ST.cy) / len] };
  });
}
// 30 berths, the most players a session can have: 10 close in, 20 further out.
const BERTHS = [...berthRing(10, 125, 78, 0), ...berthRing(20, 232, 124, Math.PI / 20)];

/** A small seeded random generator, so a session's star field looks the same on every visit. */
function seededRandom(seed) {
  let a = 0;
  for (const ch of seed) a = (Math.imul(a, 31) + ch.charCodeAt(0)) | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function stationArt(seed) {
  const rand = seededRandom(seed);
  const { cx, cy } = ST;
  const stars = svg("g", { class: "stars" });
  for (let i = 0; i < 48; i++) {
    const star = svg("circle", { cx: (rand() * ST.w).toFixed(1), cy: (rand() * ST.h).toFixed(1), r: rand() < 0.15 ? 1.3 : 0.7 });
    if (rand() < 0.3) {
      star.classList.add("twinkle");
      star.style.animationDelay = `${(rand() * 3.6).toFixed(2)}s`;
    }
    stars.append(star);
  }
  const panels = [-104, -82, 62, 84].flatMap((dx) => [
    svg("rect", { class: "panel", x: cx + dx, y: cy - 16, width: 20, height: 32 }),
    svg("path", { class: "panel-grid", d: `M${cx + dx} ${cy - 5}h20M${cx + dx} ${cy + 5}h20M${cx + dx + 10} ${cy - 16}v32` }),
  ]);
  const spokes = [45, 135, 225, 315].map((deg) => {
    const a = (deg * Math.PI) / 180;
    return svg("line", {
      class: "spoke", x1: cx + 16 * Math.cos(a), y1: cy + 16 * Math.sin(a), x2: cx + 38 * Math.cos(a), y2: cy + 38 * Math.sin(a),
    });
  });
  const modules = [0, 90, 180, 270].map((deg) =>
    svg("rect", { class: "module", x: cx - 6, y: cy - 50, width: 12, height: 8, transform: `rotate(${deg} ${cx} ${cy})` }));
  return [
    stars,
    svg("line", { class: "truss", x1: cx - 104, y1: cy, x2: cx + 104, y2: cy }),
    ...panels,
    svg("g", { class: "ring" },
      svg("circle", { class: "ring-inner", cx, cy, r: 38 }), ...spokes, svg("circle", { class: "ring-outer", cx, cy, r: 46 }), ...modules),
    svg("circle", { class: "hub", cx, cy, r: 16 }),
    svg("circle", { class: "core", cx, cy, r: 5 }),
    svg("circle", { class: "beacon", cx: cx - 107, cy, r: 2.2 }),
    svg("circle", { class: "beacon", cx: cx + 107, cy, r: 2.2 }),
  ];
}

function loadIds(key) {
  try {
    return new Set(JSON.parse(localStorage.getItem(key)) ?? []);
  } catch {
    return new Set();
  }
}
function saveIds(key, ids) {
  try {
    localStorage.setItem(key, JSON.stringify([...ids]));
  } catch {
    /* storage off: every ship flies in again next time */
  }
}

/**
 * The station. `update(crew, { capacity, open })` takes [{ id, name, you, locked, berth? }] in join
 * order and docks one ship per entry; `capacity` free berths get a marker. With `memory`, the ids
 * docked last time are kept in localStorage, so on the next visit only newcomers fly in.
 */
function createStation(seed, { memory = null, status = true } = {}) {
  const marks = svg("g", {});
  const fleet = svg("g", {});
  const root = svg("svg", { class: "station", viewBox: `0 0 ${ST.w} ${ST.h}`, role: "img" }, ...stationArt(seed), marks, fleet);
  const line = status ? h("p", { class: "dock-status" }) : null;
  const ships = new Map(); // id -> ship
  const seenBefore = memory ? loadIds(memory) : new Set();
  let first = true;

  function makeShip(index) {
    const berth = BERTHS[index];
    const body = svg("g", { transform: `rotate(${berth.face.toFixed(1)})` },
      svg("path", { class: "flame", d: "M-6 0L-11 -3L-17 0L-11 3Z" }),
      svg("path", { class: "ship-hull", d: "M10 0L-7 -6L-3 0L-7 6Z" }));
    const title = svg("title");
    const label = svg("text", { class: "ship-label", y: 19, "text-anchor": "middle" });
    const g = svg("g", { class: "ship" }, title, body, label);
    g.style.transform = `translate(${berth.x.toFixed(1)}px, ${berth.y.toFixed(1)}px)`;
    return { g, body, title, label, berth, index };
  }
  const far = (berth, d = 460) => `translate(${(berth.x + berth.out[0] * d).toFixed(1)}px, ${(berth.y + berth.out[1] * d).toFixed(1)}px)`;

  function flyIn(ship, delay) {
    if (reducedMotion.matches) return;
    ship.g.classList.add("flying");
    const anim = ship.g.animate(
      [{ transform: far(ship.berth), opacity: 0 }, { opacity: 1, offset: 0.2 }, { transform: ship.g.style.transform, opacity: 1 }],
      { duration: 2400, delay, easing: "cubic-bezier(0.12, 0.7, 0.2, 1)", fill: "backwards" });
    anim.onfinish = () => {
      ship.g.classList.remove("flying");
      ship.g.classList.add("arrived");
    };
  }

  function depart(ship) {
    if (reducedMotion.matches || !ship.g.isConnected) return ship.g.remove();
    ship.body.setAttribute("transform", `rotate(${(ship.berth.face + 180).toFixed(1)})`);
    ship.g.classList.add("flying");
    const anim = ship.g.animate([{ transform: ship.g.style.transform, opacity: 1 }, { transform: far(ship.berth), opacity: 0 }],
      { duration: 1800, easing: "cubic-bezier(0.6, 0, 0.9, 0.5)", fill: "forwards" });
    anim.onfinish = () => ship.g.remove();
  }

  function update(crew, { capacity = 0, open = false } = {}) {
    const ids = new Set(crew.map((c) => c.id));
    for (const [id, ship] of ships) {
      if (ids.has(id)) continue;
      ships.delete(id);
      depart(ship);
    }
    const taken = new Set([...ships.values()].map((s) => s.index));
    const arrivals = [];
    for (const c of crew) {
      let ship = ships.get(c.id);
      if (!ship) {
        const index = c.berth !== undefined && !taken.has(c.berth) ? c.berth : BERTHS.findIndex((_, i) => !taken.has(i));
        if (index === -1) continue;
        taken.add(index);
        ship = makeShip(index);
        ships.set(c.id, ship);
        fleet.append(ship.g);
        if (!(first && seenBefore.has(c.id))) arrivals.push({ ship, name: c.you ? "you" : c.name });
      }
      ship.g.classList.toggle("you", Boolean(c.you));
      ship.g.classList.toggle("locked", Boolean(c.locked));
      ship.title.textContent = c.you ? "You" : c.name ?? "A player";
      ship.label.textContent = c.you ? "YOU" : "";
    }
    arrivals.forEach(({ ship }, i) => flyIn(ship, i * 140));

    marks.replaceChildren(...BERTHS.slice(0, capacity).flatMap((b, i) => (taken.has(i) ? [] : [svg("circle", { class: "berth", cx: b.x, cy: b.y, r: 3 })])));
    const n = ships.size;
    root.setAttribute("aria-label", `A space station with ${n} ship${n === 1 ? "" : "s"} docked, one for each empire.`);
    if (line) {
      const free = Math.max(0, capacity - n);
      const text = [`${n} ship${n === 1 ? "" : "s"} docked`];
      if (open) text.push(`${free} berth${free === 1 ? "" : "s"} free`);
      // On a first visit everyone flies in; only name newcomers when there was something to compare with.
      const named = arrivals.filter((a) => a.name);
      const news = named.length && !(first && seenBefore.size === 0)
        ? h("span", { class: "incoming" }, ` · Incoming: ${named.map((a) => a.name).join(", ")}`)
        : null;
      line.replaceChildren(...[text.join(" · "), news].filter(Boolean));
    }
    first = false;
    if (memory) saveIds(memory, ids);
  }

  return { element: h("div", { class: "dock" }, root, line), update };
}

// ------------------------------------------------------------------ start page

const LOGIN_MESSAGES = {
  cancelled: "Sign-in was cancelled on Discord.",
  expired: "That sign-in link expired. Please try again.",
  failed: "Discord sign-in didn't work. Please try again in a moment.",
};

async function homeView() {
  const params = new URLSearchParams(location.search);
  const loginProblem = LOGIN_MESSAGES[params.get("login")];
  if (params.has("login")) history.replaceState(null, "", "/");

  const [me, meta] = await Promise.all([api("/me"), loadMeta()]);
  renderAccount(me.user);

  const deco = createStation("stellaris", { status: false });
  deco.element.setAttribute("aria-hidden", "true");
  const hero = h("section", { class: "hero" },
    deco.element,
    h("h1", {}, "Draw your empires"),
    h("p", { class: "lead" },
      "Every player gets a few random ethic combinations and the origins that fit them. Nobody, not even the host, sees anyone else's lot."),
    h("ol", { class: "steps" },
      h("li", {}, h("strong", {}, "Open a session"), " and pick the draw date."),
      h("li", {}, h("strong", {}, "Share the invite link."), " Players join with their Discord account."),
      h("li", {}, h("strong", {}, "At the draw date"), " every player finds their lot on the session page, picks one ethic option and origin, and locks in.")),
  );
  const banner = loginProblem ? h("p", { class: "banner", role: "alert" }, loginProblem) : null;

  if (!me.user) {
    render(banner, hero,
      h("section", { class: "card card-accent signin" },
        h("h2", {}, "Sign in to start"),
        h("p", {}, "Opening and joining sessions needs a Discord account. The lottery only sees your Discord name and avatar."),
        discordButton()));
  } else {
    render(banner, hero, createForm(me, meta), sessionLists(me));
  }
  // A few ships spread over both rings dock at the start page's station.
  deco.update([0, 3, 6, 8, 12, 17, 21, 25, 28].map((berth) => ({ id: `deco-${berth}`, name: null, berth })));
}

function createForm(me, meta) {
  const atLimit = me.openSessions >= me.maxOpenSessions;
  const defaultDraw = new Date();
  defaultDraw.setDate(defaultDraw.getDate() + 7);
  defaultDraw.setHours(18, 0, 0, 0);

  const revealLater = h("input", { type: "checkbox", id: "reveal-later" });
  const revealField = h("label", { class: "field", hidden: true }, "Lots revealed",
    h("input", { type: "datetime-local", name: "revealAt", value: toLocalInput(defaultDraw.getTime() + 86400000) }));
  revealLater.addEventListener("change", () => (revealField.hidden = !revealLater.checked));

  const leftoverOn = h("input", { type: "checkbox", id: "leftover-on" });
  const leftoverField = h("label", { class: "field", hidden: true }, "Leftover draw (late sign-ups close)",
    h("input", { type: "datetime-local", name: "leftoverAt", value: toLocalInput(defaultDraw.getTime() + 3 * 86400000) }));
  leftoverOn.addEventListener("change", () => (leftoverField.hidden = !leftoverOn.checked));

  const optionsInput = h("input", { type: "number", name: "optionsPerPlayer", min: 1, max: meta.maxOptions, value: "3" });
  const picker = draftPicker({ ruleset: meta.rulesets[0].id, ethics: null, excludedOrigins: [] }, { options: () => optionsInput.value });
  optionsInput.addEventListener("input", () => picker.refresh());

  const form = h("form", { class: "card form", novalidate: true },
    h("div", { class: "card-head" },
      h("h2", {}, "Open a new session"),
      h("span", { class: `quota${atLimit ? " quota-full" : ""}` }, `${me.openSessions} of ${me.maxOpenSessions} open`)),
    atLimit
      ? h("p", { class: "banner" },
        `You host ${me.maxOpenSessions} sessions that still take sign-ups, the most one account can have. Wait for one to finish its last draw, or delete one.`)
      : null,
    h("fieldset", { disabled: atLimit },
      h("label", { class: "field" }, "Session name", h("input", { name: "name", required: true, maxlength: 80, placeholder: "Friday galaxy, Jan 2027" })),
      h("label", { class: "field" }, "Draw date (sign-ups close)",
        h("input", { type: "datetime-local", name: "drawAt", required: true, value: toLocalInput(defaultDraw.getTime()) })),
      h("label", { class: "check" }, revealLater, "Reveal the lots later than the draw"),
      revealField,
      h("label", { class: "check" }, leftoverOn, "Hold a leftover draw for late joiners"),
      leftoverField,
      h("details", { class: "advanced" },
        h("summary", {}, "Lottery settings"),
        h("div", { class: "grid" },
          h("label", { class: "field" }, "Ruleset",
            h("select", { name: "ruleset", onchange: (e) => picker.setRuleset(e.target.value) },
              meta.rulesets.map((r) => h("option", { value: r.id }, r.label)))),
          h("label", { class: "field" }, "Ethic options per player", optionsInput),
          gestaltRange(0, 1, false)),
        h("p", { class: "hint" }, GESTALT_HINT, " 0 to 1 is the script's coin flip."),
        picker.element),
      h("button", { type: "submit", class: "btn btn-primary" }, "Create session")),
  );

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const body = {
      name: data.get("name"),
      drawAt: fromLocalInput(data.get("drawAt")),
      revealAt: revealLater.checked ? fromLocalInput(data.get("revealAt")) : null,
      leftoverAt: leftoverOn.checked ? fromLocalInput(data.get("leftoverAt")) : null,
      ruleset: data.get("ruleset"),
      optionsPerPlayer: Number(data.get("optionsPerPlayer")),
      gestaltMin: Number(data.get("gestaltMin")),
      gestaltMax: Number(data.get("gestaltMax")),
      ...picker.value(),
    };
    try {
      formError(form, null);
      const created = await busy(form.querySelector("button[type=submit]"), () => api("/sessions", { method: "POST", body }));
      location.href = `/s/${created.id}`;
    } catch (err) {
      formError(form, err.message);
    }
  });
  return form;
}

function sessionLists(me) {
  const item = (s, sub) =>
    h("li", {}, h("a", { href: `/s/${s.id}` }, h("span", { class: "list-main" }, h("strong", {}, s.name), h("span", { class: "muted" }, sub)),
      statusPill(s.status)));
  const date = (ms) => shortDateFormat.format(new Date(ms));
  const when = (s) =>
    s.status === "open" ? `draw ${date(s.drawAt)}` : s.status === "late" ? `leftover draw ${date(s.leftoverAt)}` : `drawn ${date(s.drawAt)}`;
  return [
    h("section", { class: "card" },
      h("h2", {}, "Sessions you host"),
      me.hosted.length === 0
        ? h("p", { class: "muted" }, "None yet.")
        : h("ul", { class: "session-list" }, me.hosted.map((s) => item(s, when(s))))),
    h("section", { class: "card" },
      h("h2", {}, "Sessions you joined"),
      me.joined.length === 0
        ? h("p", { class: "muted" }, "None yet. Ask your host for an invite link.")
        : h("ul", { class: "session-list" }, me.joined.map((s) => item(s, `hosted by ${s.hostName} · ${when(s)}`)))),
  ];
}

// ------------------------------------------------------------------ session page

async function sessionView(id) {
  const [me, data] = await Promise.all([api("/me"), api(`/sessions/${encodeURIComponent(id)}`), loadMeta()]);
  renderAccount(me.user);
  renderSession(data);
}

/** Every session API call answers with the session page's data, so actions just re-render. */
const sessionCall = (id) => (path, method, body) => api(`/sessions/${encodeURIComponent(id)}${path}`, { method, body }).then(renderSession);

let dock = null; // the session page's station, kept across re-renders so ships don't fly in twice
let shown = null; // the data on screen, to tell what changed when polling
let poller = null;

/** One ship per player; co-op partners share it. Signed-out visitors only get the count, so their ships stay anonymous. */
const crewOf = ({ session: s, viewer, players }) =>
  players
    ? players.map((p) => ({
        id: p.id, name: nameList([p, ...p.partners].map((c) => c.name)),
        you: Boolean(viewer) && [p, ...p.partners].some((c) => c.id === viewer.id), locked: p.locked,
      }))
    : Array.from({ length: s.playerCount }, (_, i) => ({ id: `#${i + 1}`, name: null }));

const titleRow = (s, isHost) =>
  h("section", { class: "title-row" },
    h("div", {},
      h("p", { class: "eyebrow host-line" }, avatar(s.host, "avatar-small"), isHost ? "You're the host" : `Hosted by ${s.host.name}`),
      h("h1", {}, s.name)),
    statusPill(statusOf(s)));

function renderSession(data) {
  const { session: s, viewer, players } = data;
  const isHost = viewer?.isHost ?? false;
  const call = sessionCall(s.id);
  const hasLot = Boolean(viewer?.lot);
  if (dock?.id !== s.id) dock = { id: s.id, station: createStation(s.id, { memory: `sl-dock-${s.id}${players ? "" : "-anon"}` }) };

  render(
    titleRow(s, isHost),
    h("p", { class: "muted" }, settingsSummary(s)),
    isHost && !s.drawn ? null : draftRules(s), // before the draw the host sees it in the settings form
    viewer ? playerSection(s, viewer, call) : signInCard(s),
    viewer?.coop ? coopCard(s, viewer, call) : null,
    isHost && s.open ? inviteCard(s) : null,
    crewCard(s, players, viewer, call, dock.station.element),
    s.pool && viewer ? poolCard(s) : null,
    hasLot && !leftoverPending(s) ? null : h("section", { class: "card" }, h("h2", {}, "Timeline"), timeline(s)),
    isHost ? hostSettings(s, call) : null,
    isHost ? hostActions(s, players ?? [], call) : null,
  );
  dock.station.update(crewOf(data), { capacity: s.maxPlayers, open: s.open });
  shown = data;
  startTicker(() => route());
  // While people can still join or lock in, look for changes every 15 seconds the page is on screen.
  clearInterval(poller);
  poller = s.open || (s.revealed && (players ?? []).some((p) => !p.locked)) ? setInterval(pollSession, 15000) : null;
}

/** What, besides the roster, would change the page. The pool counts are left out on purpose. */
const pageState = ({ session: s, viewer }) =>
  JSON.stringify([s.open, s.drawn, s.revealed, s.leftoverDrawn, s.drawAt, s.revealAt, s.leftoverAt, s.name, s.settings,
    viewer?.joined, viewer?.late, Boolean(viewer?.lot), viewer?.pick ?? null]);

async function pollSession() {
  if (document.visibilityState !== "visible" || !shown) return;
  const id = shown.session.id;
  let data;
  try {
    data = await api(`/sessions/${encodeURIComponent(id)}`);
  } catch {
    return; // offline for a moment: try again next time
  }
  if (shown?.session.id !== id) return;
  const card = document.getElementById("crew");
  if (pageState(data) !== pageState(shown) || !card) return renderSession(data);
  // Only the roster changed: swap it and dock or undock ships, so forms keep what's typed in them.
  const fresh = crewCard(data.session, data.players, data.viewer, sessionCall(id), null);
  card.querySelector("h2").replaceWith(fresh.querySelector("h2"));
  const body = card.querySelector(".crew-body");
  const newBody = fresh.querySelector(".crew-body");
  if (body && newBody) body.replaceWith(newBody);
  dock.station.update(crewOf(data), { capacity: data.session.maxPlayers, open: data.session.open });
  if (JSON.stringify(data.viewer?.coop) !== JSON.stringify(shown.viewer?.coop))
    document.getElementById("coop")?.replaceWith(coopCard(data.session, data.viewer, sessionCall(id)));
  shown = data;
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && poller) pollSession();
});

function signInCard(s) {
  const text = !s.open
    ? "Sign in with Discord to see this session."
    : s.drawn
      ? "The first draw is done, but you can still join and get a lot from the leftover draw. Sign in with Discord to join."
      : `${s.playerCount} player${s.playerCount === 1 ? " has" : "s have"} joined so far. Sign in with Discord to join and to see who's in.`;
  return h("section", { class: "card card-accent" }, h("h2", {}, s.open ? "Join this session" : "Sign in"), h("p", {}, text), discordButton());
}

function playerSection(s, viewer, call) {
  // Co-op partners have their own way out, on the co-op card.
  const leaveButton = () =>
    viewer.coop?.role === "partner"
      ? null
      : actionButton("Leave this session", "btn btn-danger btn-small",
        () => `Leave this session? ${coopMates().length ? `Your empire goes with you, so ${nameList(coopMates())} will be out too. ` : ""}You can join again while sign-ups are open.`,
        () => call(`/players/${encodeURIComponent(viewer.id)}`, "DELETE"));

  if (viewer.joined) {
    if (viewer.lot) return lotSection(s, viewer, call);
    if (viewer.late)
      return h("section", { class: "card card-accent" },
        h("h2", {}, "You're in, for the leftover draw"),
        h("p", {}, "You joined after the first draw. Your lot comes from the leftover draw on ", h("strong", {}, formatDate(s.leftoverAt)),
          ", in ", countdown(s.leftoverAt), "."),
        h("p", { class: "muted" }, "It's dealt from whatever the other players hand back when they lock in, plus any forfeited lots."),
        leaveButton());
    if (s.drawn && !s.revealed)
      return h("section", { class: "card card-accent" },
        h("h2", {}, "Your lot has been drawn"),
        h("p", {}, "It opens on ", h("strong", {}, formatDate(s.revealAt)), ", in ", countdown(s.revealAt), ". This page updates by itself."));
    if (s.revealed)
      return h("section", { class: "card" }, h("p", {}, "The lots are out, but there's none for you. Talk to your host."));
    return h("section", { class: "card card-accent" },
      h("h2", {}, "You're in"),
      h("p", {}, "The lots are drawn on ", h("strong", {}, formatDate(s.drawAt)), ", in ", countdown(s.drawAt), "."),
      h("p", { class: "muted" }, "Your lot will show up on this page. You'll also find the session under your sessions on the start page."),
      leaveButton());
  }
  if (!s.open) return h("section", { class: "card" }, h("p", {}, "Sign-ups for this session are closed."));
  if (s.playerCount >= s.maxPlayers) return h("section", { class: "card" }, h("p", {}, `This session is full (${s.maxPlayers} players).`));
  if (s.drawn)
    return h("section", { class: "card card-accent" },
      h("h2", {}, "Join late"),
      h("p", {}, "The first draw is done. Join now and you'll get a lot from the leftover draw on ", h("strong", {}, formatDate(s.leftoverAt)),
        ": what other players hand back when they lock in, plus forfeited lots."),
      actionButton("Join", "btn btn-primary", null, () => call("/players", "POST")));
  return h("section", { class: "card card-accent" },
    h("h2", {}, viewer.isHost ? "Playing too?" : "Join this session"),
    h("p", {}, viewer.isHost
      ? "Hosting doesn't put you on the roster. Join if you want a lot of your own; you'll only ever see yours."
      : "You'll get your lot on this page when the lots are revealed."),
    actionButton("Join", "btn btn-primary", null, () => call("/players", "POST")));
}

/** "Ann", "Ann & Bob", "Ann, Bob & Cat" */
const nameList = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} & ${names.at(-1)}`);

/** The names of everyone else in the viewer's empire; empty when they play alone. */
const matesOf = (viewer) =>
  viewer?.coop ? [viewer.coop.captain, ...viewer.coop.partners].filter((p) => p.id !== viewer.id).map((p) => p.name) : [];
/** The same, as of the latest data: partners can join while the page is open. */
const coopMates = () => matesOf(shown?.viewer);

/** For players: who they share their empire with, and the link to invite partners while there's room. */
function coopCard(s, viewer, call) {
  const { coop } = viewer;
  const mates = matesOf(viewer);
  const end = (person, label, confirmText) =>
    actionButton(label, "btn btn-danger btn-small", confirmText, () => call(`/players/${encodeURIComponent(person.id)}`, "DELETE"));
  const shared = h("p", {}, "You run one empire together: one seat, one lot.", viewer.pick ? null : " Any of you can lock in, and it counts for everyone.");
  if (coop.role === "partner")
    return h("section", { class: "card", id: "coop" },
      h("h2", {}, `Co-op with ${nameList(mates)}`), shared,
      end(viewer, "Leave co-op", `Leave the co-op with ${nameList(mates)}? ${coop.captain.name} keeps the empire. You'd need the co-op link to come back.`));

  const free = META.maxPartners - coop.partners.length;
  const url = `${location.origin}/s/${s.id}/coop/${coop.token}`;
  const linkNote = `Send it only to people you want in your empire. Whoever joins with it sees your lot${
    free === 1 ? ", and there's only one spot left." : "."}`;
  return h("section", { class: "card", id: "coop" },
    h("h2", {}, mates.length ? `Co-op with ${nameList(mates)}` : "Invite co-op partners"),
    mates.length
      ? [shared,
        h("div", { class: "button-row" }, coop.partners.map((p) =>
          end(p, `Remove ${p.name}`, `Remove ${p.name} as your co-op partner? You keep the empire and get a new co-op link; the old one stops working.`)))]
      : h("p", {}, `Want to run your empire with others? Send this link to up to ${META.maxPartners} people. They share your seat and your lot instead of getting their own.`),
    free > 0
      ? [mates.length ? h("p", {}, `There's room for ${free} more. Send them this link:`) : null,
        linkBox(url, linkNote)]
      : h("p", { class: "hint" }, `Your empire is full: ${META.maxPartners} co-op partners is the most.`));
}

function fitsText(fits, optionCount) {
  if (fits.length === optionCount && optionCount > 1) return "fits every option";
  if (fits.length === 1) return `fits option ${fits[0]}`;
  return `fits options ${fits.slice(0, -1).join(", ")} & ${fits.at(-1)}`;
}

/** The player's lot: pick one ethic option and one origin that fits it, then lock in. */
function lotSection(s, viewer, call) {
  const { lot, pick } = viewer;
  if (pick) return lockedLot(lot, pick, matesOf(viewer).length > 0);
  const n = lot.ethics.length;
  // An option needs an origin that works with it, unless the lot has no origins at all.
  const pickable = (i) => lot.origins.length === 0 || lot.origins.some((o) => o.fits.includes(i + 1));

  const lockButton = h("button", { type: "submit", class: "btn btn-primary", disabled: true }, "Lock in");
  const form = h("form", { class: "pick-form", novalidate: true },
    h("section", { class: "card lot" },
      h("h2", {}, "Your ethics: pick one option"),
      h("ol", { class: "options" },
        lot.ethics.map((option, i) =>
          h("li", {}, h("label", { class: "option selectable" },
            h("input", { type: "radio", name: "ethic", value: String(i + 1), disabled: !pickable(i) }),
            h("span", { class: "option-num" }, `Option ${i + 1}`),
            h("div", { class: "chips" }, option.map(ethicChip)),
            pickable(i) ? null : h("span", { class: "fits" }, "none of your origins fit")))))),
    h("section", { class: "card lot" },
      h("h2", {}, "Your origins: pick one"),
      lot.origins.length === 0
        ? h("p", { class: "muted" }, "No origins were left for you. You can still lock in an ethic option.")
        : h("ul", { class: "origins" },
          lot.origins.map((o) =>
            h("li", {}, h("label", { class: "origin selectable", dataset: { fits: o.fits.join(",") } },
              h("input", { type: "radio", name: "origin", value: o.name }),
              h("span", { class: "origin-name" }, o.name),
              h("span", { class: "fits" }, fitsText(o.fits, n)))))),
      h("p", { class: "hint" }, "Every origin works with at least one of your options. Pick an ethic option first; origins that don't work with it are greyed out.")),
    h("section", { class: "card card-accent lockin" },
      h("h2", {}, "Lock in"),
      h("p", {}, "Until you lock in, you keep all your options. Locking in is final: you keep your pick, and the rest of your lot goes back into the pool",
        leftoverPending(s) ? [" for the leftover draw on ", h("strong", {}, formatDate(s.leftoverAt)), "."] : "."),
      h("p", { class: "muted" }, "Nobody outside your empire sees what you picked, not even the host. The others only see that you locked in."),
      lockButton),
  );

  const chosen = () => {
    const data = new FormData(form);
    return { ethic: Number(data.get("ethic")) || 0, origin: data.get("origin") };
  };
  const update = () => {
    const { ethic } = chosen();
    for (const label of form.querySelectorAll("label.origin")) {
      const input = label.querySelector("input");
      const fits = label.dataset.fits.split(",").map(Number);
      input.disabled = ethic > 0 && !fits.includes(ethic);
      if (input.disabled) input.checked = false;
    }
    const { origin } = chosen();
    lockButton.disabled = !(ethic > 0 && (origin || lot.origins.length === 0));
  };
  form.addEventListener("change", update);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const { ethic, origin } = chosen();
    const what = origin ? `option ${ethic} with ${origin}` : `option ${ethic}`;
    if (!confirm(`Lock in ${what}${coopMates().length ? ` for ${nameList(["you", ...coopMates()])}` : ""}? You can't change it afterwards, and the rest of your lot goes back into the pool.`)) return;
    try {
      await busy(lockButton, () => call("/pick", "POST", { ethic, origin: origin || null }));
    } catch (err) {
      alert(err.message);
    }
  });
  return form;
}

function lockedLot(lot, pick, shared) {
  const n = lot.ethics.length;
  const returned = h("span", { class: "returned-note" }, "back in the pool");
  return [
    h("section", { class: "card card-accent" },
      h("h2", {}, "You're locked in"),
      h("p", {}, "Your empire: ", h("strong", {}, lot.ethics[pick.ethic - 1].join(", ")),
        pick.origin ? [" with ", h("strong", {}, pick.origin)] : null, "."),
      h("p", { class: "muted" }, shared ? "Keep it within your empire." : "Keep it to yourself.", " The rest of your lot went back into the pool.")),
    h("section", { class: "card lot" },
      h("h2", {}, "Your ethics"),
      h("ol", { class: "options" },
        lot.ethics.map((option, i) =>
          h("li", { class: `option ${i + 1 === pick.ethic ? "picked" : "returned"}` },
            h("span", { class: "option-num" }, `Option ${i + 1}`),
            h("div", { class: "chips" }, option.map(ethicChip)),
            i + 1 === pick.ethic ? h("span", { class: "tag tag-pick" }, "your pick") : returned.cloneNode(true))))),
    lot.origins.length === 0
      ? null
      : h("section", { class: "card lot" },
        h("h2", {}, "Your origins"),
        h("ul", { class: "origins" },
          lot.origins.map((o) =>
            h("li", { class: o.name === pick.origin ? "picked" : "returned" },
              h("span", { class: "origin-name" }, o.name),
              o.name === pick.origin ? h("span", { class: "tag tag-pick" }, "your pick") : returned.cloneNode(true))))),
  ];
}

function poolCard(s) {
  return h("section", { class: "card pool" },
    h("h2", {}, "Back in the pool"),
    h("div", { class: "pool-stats" },
      h("div", {}, h("strong", {}, String(s.pool.origins)), h("span", { class: "muted" }, s.pool.origins === 1 ? "origin" : "origins")),
      h("div", {}, h("strong", {}, String(s.pool.ethics)), h("span", { class: "muted" }, "ethic combinations"))),
    h("p", { class: "hint" }, "Dealt to late joiners at the leftover draw on ", formatDate(s.leftoverAt),
      ". Every lock-in and forfeited lot adds to it."));
}

function inviteCard(s) {
  return h("section", { class: "card card-accent" },
    h("h2", {}, "Invite players"),
    linkBox(`${location.origin}/s/${s.id}`,
      s.drawn
        ? "Late sign-ups are open until the leftover draw. Anyone who joins now gets a lot from the pool."
        : "Send this link to your players, for example in Discord. They sign in with Discord and join until the draw."));
}

/** The station and, for signed-in viewers, the roster under it. `station` is null when only the roster is rebuilt. */
function crewCard(s, players, viewer, call, station) {
  if (!players) return h("section", { class: "card", id: "crew" }, h("h2", {}, `Docked: ${s.playerCount} / ${s.maxPlayers}`), station);
  const isHost = viewer?.isHost ?? false;
  const status = (p) => {
    const tags = [];
    if (p.late) tags.push(h("span", { class: "tag" }, "late"));
    if (p.locked) tags.push(h("span", { class: "tag tag-pick" }, "locked in"));
    if (isHost && s.revealed && !p.locked && !(p.late && leftoverPending(s)))
      tags.push(h("span", { class: p.seen ? "seen" : "muted" }, p.seen ? "opened their lot" : "hasn't looked yet"));
    return tags;
  };
  const removeButton = (p, label, confirmText) => {
    const button = actionButton("×", "btn-icon", confirmText, () => call(`/players/${encodeURIComponent(p.id)}`, "DELETE"));
    button.title = label;
    button.setAttribute("aria-label", label);
    return button;
  };
  const partnerNames = (p) => `co-op partner${p.partners.length === 1 ? "" : "s"} ${nameList(p.partners.map((c) => c.name))}`;
  const hostButton = (p) => {
    if (!isHost) return null;
    if (!s.drawn) {
      if (p.id === viewer.id) return null; // the host has the Leave button
      if (p.partners.length)
        return removeButton(p, `Remove ${p.name}`, `Remove ${p.name} from the session, along with ${partnerNames(p)}?`);
      return removeButton(p, `Remove ${p.name}`, `Remove ${p.name} from the session?`);
    }
    const holdsLot = !(p.late && leftoverPending(s));
    return holdsLot
      ? removeButton(p, `Forfeit ${p.name}'s lot`,
        `Forfeit ${p.name}'s lot? ${p.id === viewer.id ? "You leave" : "They leave"} the game${p.partners.length ? ` along with ${partnerNames(p)}` : ""}, and the whole lot goes back into the pool.`)
      : removeButton(p, `Remove ${p.name}`, `Remove ${p.name} from the session?`);
  };
  const person = (p) =>
    h("span", { class: "person" }, avatar(p), p.name,
      p.id === s.host.id ? h("span", { class: "tag" }, "host") : null,
      p.id === viewer?.id ? h("span", { class: "tag" }, "you") : null);
  const pairs = players.some((p) => p.partners.length > 0);
  return h("section", { class: "card", id: "crew" },
    h("h2", {}, `Players (${players.length} / ${s.maxPlayers})`),
    station,
    h("div", { class: "crew-body" },
      players.length === 0
        ? h("p", { class: "muted" }, "Nobody has joined yet.")
        : h("ul", { class: "roster" },
          players.map((p) => h("li", {},
            p.partners.length
              ? h("span", { class: "empire" }, person(p), p.partners.map((c) =>
                h("span", { class: "person" }, h("span", { class: "muted" }, "+"), person(c),
                  isHost && c.id !== viewer.id
                    ? removeButton(c, `Remove co-op partner ${c.name}`, `Remove ${c.name} as ${p.name}'s co-op partner? ${p.name} stays in the session.`)
                    : null)))
              : person(p),
            h("span", { class: "roster-status" }, status(p), hostButton(p))))),
      pairs ? h("p", { class: "hint" }, "Co-op partners share one ship and one lot, and count as one player together.") : null,
      s.revealed ? h("p", { class: "hint" }, "Filled ships have locked in.") : null,
      isHost && s.drawn
        ? h("p", { class: "hint" }, "× at the end of a row forfeits that lot: whoever holds it leaves the game and everything in it goes back into the pool.",
          pairs ? " × next to a co-op partner only removes the partner." : null)
        : null),
  );
}

function hostSettings(s, call) {
  const locked = s.drawn;
  const revealLocked = s.revealed;
  const leftoverLocked = s.leftoverDrawn;
  const leftoverOn = h("input", { type: "checkbox", disabled: leftoverLocked, checked: s.leftoverAt !== null });
  const fallbackLeftover = Math.max(s.revealAt, now()) + 2 * 86400000;
  const leftoverInput = h("input", {
    type: "datetime-local", name: "leftoverAt", disabled: leftoverLocked,
    value: toLocalInput(s.leftoverAt ?? fallbackLeftover),
  });
  const leftoverField = h("label", { class: "field", hidden: s.leftoverAt === null }, "Leftover draw (late sign-ups close)", leftoverInput);
  leftoverOn.addEventListener("change", () => (leftoverField.hidden = !leftoverOn.checked));

  const optionsInput = h("input", {
    type: "number", name: "optionsPerPlayer", min: 1, max: META.maxOptions, value: String(s.settings.optionsPerPlayer), disabled: locked,
  });
  const picker = draftPicker(s.settings, { disabled: locked, options: () => optionsInput.value });
  optionsInput.addEventListener("input", () => picker.refresh());

  const form = h("form", { class: "card form", novalidate: true },
    h("h2", {}, "Session settings"),
    locked ? h("p", { class: "hint" }, "The first draw is done, so the draw date and the lottery settings are fixed.") : null,
    h("label", { class: "field" }, "Session name", h("input", { name: "name", required: true, maxlength: 80, value: s.name })),
    h("div", { class: "grid" },
      h("label", { class: "field" }, "First draw (sign-ups close unless there's a leftover draw)",
        h("input", { type: "datetime-local", name: "drawAt", value: toLocalInput(s.drawAt), disabled: locked })),
      h("label", { class: "field" }, "Lots revealed",
        h("input", { type: "datetime-local", name: "revealAt", value: toLocalInput(s.revealAt), disabled: revealLocked }))),
    h("label", { class: "check" }, leftoverOn, "Hold a leftover draw for late joiners"),
    leftoverField,
    h("div", { class: "grid" },
      h("label", { class: "field" }, "Ruleset",
        h("select", { name: "ruleset", disabled: locked, value: s.settings.ruleset, onchange: (e) => picker.setRuleset(e.target.value) },
          META.rulesets.map((r) => h("option", { value: r.id }, r.label)))),
      h("label", { class: "field" }, "Ethic options per player", optionsInput),
      gestaltRange(s.settings.gestaltMin, s.settings.gestaltMax, locked)),
    locked ? null : h("p", { class: "hint" }, GESTALT_HINT),
    picker.element,
    h("button", { type: "submit", class: "btn btn-primary" }, "Save changes"),
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const body = { name: data.get("name") };
    // Send a date only when the host changed it: the server keeps a reveal "at the
    // draw" tied to the draw date, and inputs drop the seconds of stored times.
    const revealInput = data.get("revealAt");
    if (!revealLocked && revealInput !== toLocalInput(s.revealAt)) body.revealAt = fromLocalInput(revealInput);
    if (!leftoverLocked) {
      if (!leftoverOn.checked && s.leftoverAt !== null) body.leftoverAt = null;
      if (leftoverOn.checked && (s.leftoverAt === null || leftoverInput.value !== toLocalInput(s.leftoverAt)))
        body.leftoverAt = fromLocalInput(leftoverInput.value);
    }
    if (!locked) {
      body.drawAt = fromLocalInput(data.get("drawAt"));
      body.ruleset = data.get("ruleset");
      body.optionsPerPlayer = Number(data.get("optionsPerPlayer"));
      body.gestaltMin = Number(data.get("gestaltMin"));
      body.gestaltMax = Number(data.get("gestaltMax"));
      Object.assign(body, picker.value());
      if (body.revealAt !== undefined && body.revealAt < body.drawAt) body.revealAt = body.drawAt;
    }
    try {
      formError(form, null);
      await busy(form.querySelector("button[type=submit]"), () => call("", "PATCH", body));
    } catch (err) {
      formError(form, err.message);
    }
  });
  return form;
}

function hostActions(s, players, call) {
  const actions = [];
  if (!s.drawn) {
    actions.push(actionButton("Draw now", "btn", () => {
      const when = s.revealAt === s.drawAt ? "Players see their lots right away." : `Players see their lots on ${formatDate(s.revealAt)}.`;
      return `Draw the lots for ${players.length} player(s) now? ${when}`;
    }, () => call("/draw", "POST")));
  } else if (!s.revealed) {
    actions.push(actionButton("Reveal now", "btn", "Show every player their lot now?", () => call("/reveal", "POST")));
  } else if (leftoverPending(s)) {
    const late = players.filter((p) => p.late).length;
    actions.push(actionButton("Leftover draw now", "btn",
      `Close late sign-ups and deal the pool to ${late} late joiner(s) now? Players who haven't locked in keep their whole lot.`,
      () => call("/leftover-draw", "POST")));
  }
  actions.push(actionButton("Delete session", "btn btn-danger", `Delete "${s.name}" with all players and lots? This can't be undone.`,
    async () => {
      await api(`/sessions/${encodeURIComponent(s.id)}`, { method: "DELETE" });
      location.href = "/";
    }));
  return h("section", { class: "card" }, h("h2", {}, "Host actions"), h("div", { class: "actions" }, actions),
    h("p", { class: "hint" }, "As the host you never see anyone's lot or pick, only your own if you join."));
}

// ------------------------------------------------------------------ co-op invite

async function coopView(id, token) {
  const path = `/sessions/${encodeURIComponent(id)}/coop/${encodeURIComponent(token)}`;
  const [me, invite] = await Promise.all([api("/me"), api(path), loadMeta()]);
  const { session: s, captain, partners, state, refusal } = invite;
  const home = `/s/${s.id}`;
  if (state === "joined") return location.replace(home);
  renderAccount(me.user);

  const toSession = () => h("a", { class: "btn", href: home }, "Go to the session");
  const joinButton = (confirmText) =>
    actionButton("Join as co-op partner", "btn btn-primary", confirmText, async () => {
      await api(path, { method: "POST" });
      location.href = home;
    });
  const together = "You run one empire together: you share their seat and their lot, and any of you can lock in the ethics and origin.";

  let card;
  if (refusal)
    card = h("section", { class: "card card-accent" },
      h("h2", {}, state === "own-link" ? "Your co-op link" : "You can't join with this link"), h("p", {}, refusal), toSession());
  else if (!invite.signedIn)
    card = h("section", { class: "card card-accent" },
      h("h2", {}, "You're invited to play co-op"),
      h("p", {}, "A player in this session wants you as a co-op partner. ", together),
      h("p", {}, "Sign in with Discord to see who it is and join."), discordButton());
  else
    card = h("section", { class: "card card-accent" },
      h("h2", { class: "host-line" }, avatar(captain), `Play co-op with ${captain.name}?`),
      h("p", {}, together),
      partners.length ? h("p", { class: "muted" }, `Already in this empire: ${nameList([captain, ...partners].map((p) => p.name))}.`) : null,
      state === "switch"
        ? h("p", { class: "banner" }, `You already joined this session for yourself. If you join ${captain.name}, you give up your own seat and won't get a lot of your own.`)
        : null,
      h("div", { class: "actions" },
        joinButton(state === "switch" ? `Give up your own seat and join ${captain.name}?` : null), toSession()));

  render(titleRow(s, me.user?.id === s.host.id), h("p", { class: "muted" }, settingsSummary(s)), card,
    h("section", { class: "card" }, h("h2", {}, "Timeline"), timeline(s)));
  startTicker(() => route());
}

function notFoundView() {
  render(h("section", { class: "card" }, h("h1", {}, "Lost in the void"), h("p", {}, "There's no page here."),
    h("a", { class: "btn", href: "/" }, "Back to the start")));
}

// ------------------------------------------------------------------ routing

async function route() {
  const path = location.pathname.replace(/\/+$/, "") || "/";
  try {
    if (path === "/") return await homeView();
    const match = /^\/s\/([a-z0-9]{4,32})$/.exec(path);
    if (match) return await sessionView(match[1]);
    const coop = /^\/s\/([a-z0-9]{4,32})\/coop\/([a-z0-9]{8,64})$/.exec(path);
    if (coop) return await coopView(coop[1], coop[2]);
    notFoundView();
  } catch (err) {
    renderError(err);
  }
}

route();

// The blue RR theme (the stellarris address, see theme.js) brings its own moving parts.
if (document.documentElement.classList.contains("rr")) import("./rr.js").catch((err) => console.error(err));
