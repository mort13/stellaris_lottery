// Stellaris Lottery front end: one small page that renders one of two views.
//   /          sign in, open a session, list your sessions
//   /s/<id>    a session: join it, see your lot, and (for the host) manage it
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
    h("svg", { class: "discord-mark", viewBox: "0 0 24 24", "aria-hidden": "true" },
      svg("path", { d: "M20.3 4.4A19.6 19.6 0 0 0 15.4 3l-.6 1.3a18.2 18.2 0 0 0-5.6 0L8.6 3a19.5 19.5 0 0 0-4.9 1.5C.6 9.1-.3 13.6.2 18a19.7 19.7 0 0 0 6 3l1.3-2a12.8 12.8 0 0 1-2-1l.5-.4a14 14 0 0 0 12 0l.5.4-2 1 1.3 2a19.6 19.6 0 0 0 6-3c.5-5.1-.8-9.6-3.5-13.6ZM8 15.3c-1.2 0-2.2-1.1-2.2-2.4S6.8 10.5 8 10.5s2.2 1.1 2.2 2.4-1 2.4-2.2 2.4Zm8 0c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4Z" })),
    label,
  );
}

function svg(tag, attrs) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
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
  const { optionsPerPlayer: n, gestaltMin: min, gestaltMax: max } = s.settings;
  const gestalt = max === 0 ? "no Gestalt slots" : min === max ? `${min} Gestalt slot${min === 1 ? "" : "s"}` : `${min}–${max} Gestalt slots`;
  return `${s.rulesetLabel} · ${n} ethic option${n === 1 ? "" : "s"} per player · ${gestalt}`;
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

  const [me, meta] = await Promise.all([api("/me"), api("/meta")]);
  renderAccount(me.user);

  const hero = h("section", { class: "hero" },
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
    return;
  }

  render(banner, hero, createForm(me, meta), sessionLists(me));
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
            h("select", { name: "ruleset" }, meta.rulesets.map((r) => h("option", { value: r.id }, r.label)))),
          h("label", { class: "field" }, "Ethic options per player",
            h("input", { type: "number", name: "optionsPerPlayer", min: 1, max: meta.maxOptions, value: "3" })),
          gestaltRange(0, 1, false)),
        h("p", { class: "hint" }, GESTALT_HINT, " 0 to 1 is the script's coin flip.")),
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
  const [me, data] = await Promise.all([api("/me"), api(`/sessions/${encodeURIComponent(id)}`)]);
  renderAccount(me.user);
  renderSession(data);
}

/** Renders the session page. Every session API call answers with this same shape, so actions just re-render. */
function renderSession({ session: s, viewer, players }) {
  const isHost = viewer?.isHost ?? false;
  const call = (path, method, body) => api(`/sessions/${encodeURIComponent(s.id)}${path}`, { method, body }).then(renderSession);
  const hasLot = Boolean(viewer?.lot);

  render(
    h("section", { class: "title-row" },
      h("div", {},
        h("p", { class: "eyebrow host-line" }, avatar(s.host, "avatar-small"), isHost ? "You're the host" : `Hosted by ${s.host.name}`),
        h("h1", {}, s.name)),
      statusPill(statusOf(s))),
    h("p", { class: "muted" }, settingsSummary(s)),
    viewer ? playerSection(s, viewer, call) : signInCard(s),
    isHost && s.open ? inviteCard(s) : null,
    s.pool && viewer ? poolCard(s) : null,
    hasLot && !leftoverPending(s) ? null : h("section", { class: "card" }, h("h2", {}, "Timeline"), timeline(s)),
    players ? rosterCard(s, players, viewer, call) : null,
    isHost ? hostSettings(s, call) : null,
    isHost ? hostActions(s, players ?? [], call) : null,
  );
  startTicker(() => route());
}

function signInCard(s) {
  const text = !s.open
    ? "Sign in with Discord to see this session."
    : s.drawn
      ? "The first draw is done, but you can still join and get a lot from the leftover draw. Sign in with Discord to join."
      : `${s.playerCount} player${s.playerCount === 1 ? " has" : "s have"} joined so far. Sign in with Discord to join and to see who's in.`;
  return h("section", { class: "card card-accent" }, h("h2", {}, s.open ? "Join this session" : "Sign in"), h("p", {}, text), discordButton());
}

function playerSection(s, viewer, call) {
  const leaveButton = () =>
    actionButton("Leave this session", "btn btn-danger btn-small", "Leave this session? You can join again while sign-ups are open.",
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

function fitsText(fits, optionCount) {
  if (fits.length === optionCount && optionCount > 1) return "fits every option";
  if (fits.length === 1) return `fits option ${fits[0]}`;
  return `fits options ${fits.slice(0, -1).join(", ")} & ${fits.at(-1)}`;
}

/** The player's lot: pick one ethic option and one origin that fits it, then lock in. */
function lotSection(s, viewer, call) {
  const { lot, pick } = viewer;
  if (pick) return lockedLot(s, lot, pick);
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
      h("p", { class: "muted" }, "Nobody, not even the host, sees what you picked. They only see that you locked in."),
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
    if (!confirm(`Lock in ${what}? You can't change it afterwards, and the rest of your lot goes back into the pool.`)) return;
    try {
      await busy(lockButton, () => call("/pick", "POST", { ethic, origin: origin || null }));
    } catch (err) {
      alert(err.message);
    }
  });
  return form;
}

function lockedLot(s, lot, pick) {
  const n = lot.ethics.length;
  const returned = h("span", { class: "returned-note" }, "back in the pool");
  return [
    h("section", { class: "card card-accent" },
      h("h2", {}, "You're locked in"),
      h("p", {}, "Your empire: ", h("strong", {}, lot.ethics[pick.ethic - 1].join(", ")),
        pick.origin ? [" with ", h("strong", {}, pick.origin)] : null, "."),
      h("p", { class: "muted" }, "Keep it to yourself. The rest of your lot went back into the pool.")),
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

function rosterCard(s, players, viewer, call) {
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
  const hostButton = (p) => {
    if (!isHost) return null;
    if (!s.drawn) {
      if (p.id === viewer.id) return null; // the host has the Leave button
      return removeButton(p, `Remove ${p.name}`, `Remove ${p.name} from the session?`);
    }
    const holdsLot = !(p.late && leftoverPending(s));
    return holdsLot
      ? removeButton(p, `Forfeit ${p.name}'s lot`,
        `Forfeit ${p.name}'s lot? ${p.id === viewer.id ? "You leave" : "They leave"} the game, and the whole lot goes back into the pool.`)
      : removeButton(p, `Remove ${p.name}`, `Remove ${p.name} from the session?`);
  };
  return h("section", { class: "card" },
    h("h2", {}, `Players (${players.length} / ${s.maxPlayers})`),
    players.length === 0
      ? h("p", { class: "muted" }, "Nobody has joined yet.")
      : h("ul", { class: "roster" },
        players.map((p) => h("li", {},
          h("span", { class: "person" }, avatar(p), p.name,
            p.id === s.host.id ? h("span", { class: "tag" }, "host") : null,
            p.id === viewer?.id ? h("span", { class: "tag" }, "you") : null),
          h("span", { class: "roster-status" }, status(p), hostButton(p))))),
    isHost && s.drawn ? h("p", { class: "hint" }, "× forfeits a player's lot: they leave the game and everything in their lot goes back into the pool.") : null,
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
        h("select", { name: "ruleset", disabled: locked, value: s.settings.ruleset },
          h("option", { value: "vanilla" }, "Vanilla"), h("option", { value: "evolved" }, "Stellaris Evolved (mod)"))),
      h("label", { class: "field" }, "Ethic options per player",
        h("input", { type: "number", name: "optionsPerPlayer", min: 1, max: 6, value: String(s.settings.optionsPerPlayer), disabled: locked })),
      gestaltRange(s.settings.gestaltMin, s.settings.gestaltMax, locked)),
    locked ? null : h("p", { class: "hint" }, GESTALT_HINT),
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
    notFoundView();
  } catch (err) {
    renderError(err);
  }
}

route();
