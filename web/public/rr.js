// StellaRRis: the moving parts of the blue RR theme. app.js imports this module only when theme.js
// picked that theme (the stellarris address); the looks live in rr.css. This adds:
//   - the RR logo, rebuilt in SVG from the artwork so its gear can turn: in the header, as a big
//     tilting 3D logo on the start page with ships circling it, and as the hub of every station
//   - a canvas behind the page: light rays, stars that dodge the mouse and link up to it, big gears
//   - a canvas in front: a spark trail, shockwaves and gear confetti on clicks, lightning that jumps
//     from the mouse to the main buttons, sparks off the caret while typing
//   - a gear that follows the mouse, cards that light up and lean towards it, buttons that pull
//     towards it, heading letters that dodge it, and a screen shake for the big buttons
//   - every gear on the page turns faster the more the mouse and the scroll wheel move
//   - up up down down left right left right B A
// With reduced motion nothing moves; the hover tricks need a mouse.

const html = document.documentElement;
const app = document.getElementById("app");
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const hasMouse = matchMedia("(hover: hover) and (pointer: fine)").matches;
const NS = "http://www.w3.org/2000/svg";

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const rand = (lo, hi) => lo + Math.random() * (hi - lo);

function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

const setClass = (node, name, on) => {
  if (node.classList.contains(name) !== on) node.classList.toggle(name, on);
};

// ------------------------------------------------------------------ the logo

// Traced from the RR artwork: a 10-tooth gear with round notches, centred on 0,0. The notches are
// circles of radius `notch` centred on the tip circle, between the teeth.
function gearPath(R = 521, notch = 96, teeth = 10, firstGap = 18) {
  const beta = (2 * Math.asin(notch / 2 / R) * 180) / Math.PI;
  const pt = (deg) => {
    const a = (deg * Math.PI) / 180;
    return `${(R * Math.cos(a)).toFixed(1)} ${(R * Math.sin(a)).toFixed(1)}`;
  };
  let d = `M${pt(firstGap + beta)}`;
  for (let k = 1; k <= teeth; k++) {
    const gap = firstGap + (k * 360) / teeth;
    d += `A${R} ${R} 0 0 1 ${pt(gap - beta)}A${notch} ${notch} 0 0 0 ${pt(gap + beta)}`;
  }
  return `${d}Z`;
}

const GEAR = gearPath();
const HOLE = "M190 0A190 190 0 1 0 -190 0A190 190 0 1 0 190 0Z";
const GEAR_SHAPE = new Path2D(GEAR + HOLE); // a gear with a hole, for the canvases (fill with evenodd)
const VIEWBOX = "-530 -530 1060 1060";
// The R and the mirrored R: two hooks on top, two bars, two legs.
const LETTERS = [
  "-159.5,-294 -91.5,-294 -35.5,-190 -135.5,-190 -165.5,-134 -126.5,-59 -205.5,-59 -246.5,-134",
  "-50.5,-294 157.5,-294 244.5,-134 204.5,-59 124.5,-59 163.5,-134 134.5,-190 2.5,-190",
  "-85.5,-130 -19.5,-130 -19.5,239 -85.5,239",
  "17.5,-130 84.5,-130 84.5,239 17.5,239",
  "-204.5,4 -121.5,4 -121.5,105 -180.5,105 -253.5,239 -332.5,239",
  "119.5,4 203.5,4 331.5,239 251.5,239 178.5,105 119.5,105",
];

let uid = 0;
const stop = (offset, color, opacity = 1) => svg("stop", { offset, "stop-color": color, "stop-opacity": opacity });

/** The logo's parts, ready to put into an SVG with VIEWBOX. Gradient ids are unique per call. */
function logoParts() {
  const id = `rr-logo-${++uid}`;
  const defs = svg("defs", {},
    svg("linearGradient", { id: `${id}-body`, x1: 0, y1: -521, x2: 0, y2: 521, gradientUnits: "userSpaceOnUse" },
      stop(0, "#2c7ecb"), stop(0.5, "#1a6bb6"), stop(1, "#0c58a1")),
    svg("radialGradient", { id: `${id}-glow`, cx: 0, cy: 0, r: 336, gradientUnits: "userSpaceOnUse" },
      stop(0, "#b8d6f2"), stop(0.3, "#6ea6dc"), stop(0.65, "#2a78c2"), stop(1, "#1a6bb6")),
    svg("linearGradient", { id: `${id}-shade`, x1: 0, y1: -360, x2: 0, y2: 280, gradientUnits: "userSpaceOnUse" },
      stop(0, "#000", 0.95), stop(0.55, "#000", 0.6), stop(1, "#000", 0)),
    svg("linearGradient", { id: `${id}-metal`, x1: 0, y1: -300, x2: 0, y2: 245, gradientUnits: "userSpaceOnUse" },
      stop(0, "#ffffff"), stop(0.5, "#e6e6e6"), stop(1, "#c9c9c9")));
  const gear = svg("g", {}, svg("path", { d: GEAR, fill: `url(#${id}-body)`, stroke: "#014c94", "stroke-width": 10 }));
  // The recessed middle: a dark crescent along its top edge, then the glowing disc.
  const disc = svg("g", {},
    svg("circle", { cx: 0, cy: -12, r: 343, fill: `url(#${id}-shade)` }),
    svg("circle", { cx: 0, cy: -4, r: 336, fill: `url(#${id}-glow)` }));
  const letters = svg("g", { fill: `url(#${id}-metal)`, stroke: "#000", "stroke-width": 7 },
    ...LETTERS.map((points) => svg("polygon", { points })));
  return { defs, gear, disc, letters };
}

// Gears that turn every frame, faster while the mouse and the scroll wheel move.
const spinners = new Set();
function spin(node, degreesPerSecond) {
  spinners.add({ node, speed: degreesPerSecond, angle: Math.random() * 36 });
}

/** How hard the mouse and the scroll wheel drive the machine right now. It wears off by itself. */
let energy = 0;
const boost = () => Math.min(24, energy * 1.6);

// ------------------------------------------------------------------ the page around the app

function decorateBrand() {
  const brand = document.querySelector(".brand");
  if (!brand || brand.dataset.rr) return;
  brand.dataset.rr = "1";
  const p = logoParts();
  const logo = svg("svg", { class: "brand-logo", viewBox: VIEWBOX, "aria-hidden": "true" }, p.defs, p.gear, p.disc, p.letters);
  brand.querySelector(".brand-mark")?.replaceWith(logo);
  spin(p.gear, 24);
  brand.querySelector("span")?.replaceChildren("Stella", el("span", "rr-rr", "RR"), "is Lottery");
}

/** The same page on the plain address (or, in local development, with ?theme=green). */
function plainUrl() {
  const url = new URL(location.href);
  if (url.hostname.startsWith("stellarris.")) url.hostname = `stellaris.${url.hostname.slice("stellarris.".length)}`;
  else url.searchParams.set("theme", "green");
  return url.href;
}

function decorateFooter() {
  const footer = document.querySelector(".footer");
  if (!footer || footer.querySelector(".rr-switch")) return;
  const link = el("a", "rr-switch", "Too much? Plain version");
  link.href = plainUrl();
  link.addEventListener("click", () => (link.href = plainUrl()));
  footer.append(" ", link);
}

// ------------------------------------------------------------------ what the app renders

/** The start page: the big logo with ships circling it takes the place of the station. */
let stage = null;

function layeredLogo() {
  const p = logoParts();
  const layer = (name, ...parts) => svg("svg", { class: `rr-layer ${name}`, viewBox: VIEWBOX }, ...parts);
  const glare = el("div", "rr-glare");
  const tilt = el("div", "rr-logo-3d",
    layer("rr-layer-gear", p.defs, p.gear), layer("rr-layer-disc", p.disc), layer("rr-layer-letters", p.letters), glare);
  const root = el("div", "rr-logo", tilt);
  root.title = "Give it a spin";
  root.addEventListener("click", () => {
    energy += 14;
    const r = root.getBoundingClientRect();
    burst(r.left + r.width / 2, r.top + r.height / 2, 3);
    root.classList.remove("rr-flip");
    void root.offsetWidth; // restart the flip
    root.classList.add("rr-flip");
  });
  root.addEventListener("animationend", () => root.classList.remove("rr-flip"));
  spin(p.gear, 16);
  return { el: root, tilt, glare, rx: 0, ry: 0 };
}

function decorateHero(hero) {
  hero.dataset.rr = "1";
  const dock = hero.querySelector(".dock");
  if (dock) dock.hidden = true;
  const logo = layeredLogo();
  const box = el("div", "rr-stage", logo.el);
  const ships = Array.from({ length: 7 }, (_, i) => {
    const node = svg("svg", { class: "rr-orbit-ship", viewBox: "-18 -10 30 20", "aria-hidden": "true" },
      svg("path", { class: "flame", d: "M-6 0L-11 -3L-17 0L-11 3Z" }),
      svg("path", { class: "ship-hull", d: "M10 0L-7 -6L-3 0L-7 6Z" }));
    box.append(node);
    return { node, phase: (i / 7) * Math.PI * 2 + rand(-0.2, 0.2), front: null };
  });
  hero.prepend(box);
  stage = { el: box, logo, ships, angle: 0 };
  placeShips(box.clientWidth, box.clientHeight);
}

/** Ships on a tilted ellipse round the logo: bigger and in front on the lower half, behind on the upper. */
function placeShips(w, h) {
  const a = Math.min(w * 0.46, 340);
  const b = h * 0.17;
  const tilt = -0.2;
  const [cos, sin] = [Math.cos(tilt), Math.sin(tilt)];
  for (const s of stage.ships) {
    const t = stage.angle + s.phase;
    const [ex, ey] = [a * Math.cos(t), b * Math.sin(t)];
    const [dx, dy] = [-a * Math.sin(t), b * Math.cos(t)];
    const heading = (Math.atan2(dx * sin + dy * cos, dx * cos - dy * sin) * 180) / Math.PI;
    const depth = (Math.sin(t) + 1) / 2; // 0 behind, 1 in front
    s.node.style.transform =
      `translate(${(ex * cos - ey * sin).toFixed(1)}px, ${(ex * sin + ey * cos).toFixed(1)}px) rotate(${heading.toFixed(1)}deg) scale(${(0.7 + 0.55 * depth).toFixed(3)})`;
    s.node.style.opacity = (0.45 + 0.55 * depth).toFixed(2);
    const front = depth > 0.5;
    if (front !== s.front) {
      s.front = front;
      setClass(s.node, "front", front);
    }
  }
}

/** Session pages: the station's hub becomes the RR gear. */
function decorateStation(station) {
  station.dataset.rr = "1";
  if (station.closest(".hero")) return; // the start page shows the big logo instead
  const [, , w, h] = (station.getAttribute("viewBox") ?? "0 0 640 300").split(/\s+/).map(Number);
  const p = logoParts();
  const core = svg("g", { class: "rr-core", transform: `translate(${w / 2} ${h / 2}) scale(0.1)` }, p.defs, p.gear, p.disc, p.letters);
  const hub = station.querySelector(".hub");
  if (hub) hub.before(core);
  else station.append(core);
  spin(p.gear, 30);
}

/** Headings break into letters that dodge the mouse and spring back. */
const headings = new Set();

function splitHeading(h1) {
  h1.dataset.rr = "1";
  if (reduced || !hasMouse) return;
  const text = h1.textContent.trim();
  if (!text) return;
  h1.setAttribute("aria-label", text);
  h1.classList.add("rr-split");
  const parts = [];
  for (const word of text.split(/\s+/)) {
    if (parts.length) parts.push(" ");
    const w = el("span", "rr-word");
    w.setAttribute("aria-hidden", "true");
    for (const ch of word) w.append(el("span", "rr-ch", ch));
    parts.push(w);
  }
  h1.replaceChildren(...parts);
  const chars = [...h1.querySelectorAll(".rr-ch")].map((node) => ({ node, hx: 0, hy: 0, x: 0, y: 0, r: 0, vx: 0, vy: 0, vr: 0 }));
  headings.add({ h1, chars, measured: false, active: false });
}

function measureHeading(hd) {
  const base = hd.h1.getBoundingClientRect();
  for (const c of hd.chars) {
    const r = c.node.getBoundingClientRect();
    c.hx = r.left + r.width / 2 - c.x - base.left;
    c.hy = r.top + r.height / 2 - c.y - base.top;
  }
  hd.measured = true;
}

function moveLetters(hd, rect) {
  const reach = 110;
  const near = mouse.inside && mouse.x > rect.left - reach && mouse.x < rect.right + reach && mouse.y > rect.top - reach && mouse.y < rect.bottom + reach;
  if (!near && !hd.active) return;
  if (!hd.measured) measureHeading(hd);
  let moving = false;
  for (const c of hd.chars) {
    let fx = -c.x * 0.12;
    let fy = -c.y * 0.12;
    let fr = -c.r * 0.12;
    if (near) {
      const dx = rect.left + c.hx - mouse.x;
      const dy = rect.top + c.hy - mouse.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d < reach) {
        const f = (1 - d / reach) ** 2 * 5.5;
        fx += (dx / d) * f;
        fy += (dy / d) * f;
        fr += (dx / d) * f * 2.2;
      }
    }
    c.vx = (c.vx + fx) * 0.78;
    c.vy = (c.vy + fy) * 0.78;
    c.vr = (c.vr + fr) * 0.78;
    c.x += c.vx;
    c.y += c.vy;
    c.r += c.vr;
    if (Math.abs(c.x) + Math.abs(c.y) + Math.abs(c.r) + Math.abs(c.vx) + Math.abs(c.vy) > 0.05) moving = true;
    else c.x = c.y = c.r = c.vx = c.vy = c.vr = 0;
    c.node.style.transform = c.x || c.y || c.r ? `translate(${c.x.toFixed(1)}px, ${c.y.toFixed(1)}px) rotate(${c.r.toFixed(1)}deg)` : "";
  }
  hd.active = moving;
}

let zapTargets = [];
let zapTargetsStale = true;

function decorate() {
  for (const h1 of app.querySelectorAll("h1:not([data-rr])")) splitHeading(h1);
  for (const hero of app.querySelectorAll(".hero:not([data-rr])")) decorateHero(hero);
  for (const station of app.querySelectorAll("svg.station:not([data-rr])")) decorateStation(station);
  zapTargetsStale = true;
}

// ------------------------------------------------------------------ the mouse

const mouse = { x: innerWidth / 2, y: innerHeight * 0.3, seen: false, inside: false, down: false, target: null, lastMove: 0 };

addEventListener("pointermove", (e) => {
  const dx = e.clientX - mouse.x;
  const dy = e.clientY - mouse.y;
  const dist = mouse.seen ? Math.hypot(dx, dy) : 0;
  mouse.x = e.clientX;
  mouse.y = e.clientY;
  mouse.lastMove = performance.now();
  energy = Math.min(16, energy + dist * 0.0035);
  if (e.pointerType === "mouse") {
    mouse.target = e.target;
    mouse.inside = true;
    if (!mouse.seen) [cur.x, cur.y] = [mouse.x, mouse.y];
    mouse.seen = true;
  }
  if (reduced) return;
  const n = Math.min(5, Math.floor(dist / 9));
  for (let i = 0; i < n; i++) {
    const k = i / n;
    addSpark(mouse.x - dx * k, mouse.y - dy * k, -dx * 2 + rand(-70, 70), -dy * 2 + rand(-70, 70), rand(0.3, 0.7), rand(1, 2.6));
  }
}, { passive: true });

html.addEventListener("mouseleave", () => (mouse.inside = false));
html.addEventListener("mouseenter", () => (mouse.inside = mouse.seen));

let lastScroll = scrollY;
addEventListener("scroll", () => {
  energy = Math.min(16, energy + Math.abs(scrollY - lastScroll) * 0.012);
  lastScroll = scrollY;
}, { passive: true });

addEventListener("pointerup", () => (mouse.down = false));
document.addEventListener("pointerdown", (e) => {
  mouse.down = e.pointerType === "mouse";
  if (reduced) return;
  const button = e.target.closest?.(".btn, .account-link");
  if (button && !button.disabled) ripple(button, e.clientX, e.clientY);
  if (!e.target.closest?.("input, select, textarea")) burst(e.clientX, e.clientY, 0.6);
});

// The big buttons go off with a bang. Capturing, so it runs before the app's own handlers.
document.addEventListener("click", (e) => {
  const button = e.target.closest?.(".btn-primary");
  if (!button || button.disabled || reduced) return;
  const r = button.getBoundingClientRect();
  const keyboard = e.detail === 0;
  burst(keyboard ? r.left + r.width / 2 : e.clientX, keyboard ? r.top + r.height / 2 : e.clientY, 2.4);
  energy += 6;
  const main = document.querySelector("main");
  main.classList.remove("rr-shake");
  void main.offsetWidth; // restart the shake
  main.classList.add("rr-shake");
}, true);
document.querySelector("main")?.addEventListener("animationend", (e) => {
  if (e.target === e.currentTarget) e.currentTarget.classList.remove("rr-shake");
});

function ripple(button, x, y) {
  const r = button.getBoundingClientRect();
  const dot = el("span", "rr-ripple");
  dot.style.left = `${x - r.left}px`;
  dot.style.top = `${y - r.top}px`;
  button.append(dot);
  dot.addEventListener("animationend", () => dot.remove());
}

// Sparks fly off the caret while typing.
const measureCtx = document.createElement("canvas").getContext("2d");
document.addEventListener("input", (e) => {
  const input = e.target;
  if (reduced || !(input instanceof HTMLInputElement) || !["text", "search", "number", "url", "email"].includes(input.type)) return;
  const r = input.getBoundingClientRect();
  const style = getComputedStyle(input);
  measureCtx.font = style.font;
  let caret = input.value.length;
  try {
    caret = input.selectionStart ?? caret;
  } catch {
    /* number inputs have no selection */
  }
  const textWidth = measureCtx.measureText(input.value.slice(0, caret)).width;
  const x = Math.min(r.right - 10, r.left + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth) + textWidth - input.scrollLeft);
  const y = r.top + r.height / 2;
  for (let i = 0; i < 8; i++) addSpark(x, y, rand(-110, 110), rand(-300, -80), rand(0.35, 0.6), rand(1, 2));
  energy = Math.min(16, energy + 0.5);
});

// Up up down down left right left right B A.
const KONAMI = ["arrowup", "arrowup", "arrowdown", "arrowdown", "arrowleft", "arrowright", "arrowleft", "arrowright", "b", "a"];
let konami = 0;
let overdriveUntil = 0;
addEventListener("keydown", (e) => {
  const key = e.key.toLowerCase();
  konami = key === KONAMI[konami] ? konami + 1 : key === KONAMI[0] ? 1 : 0;
  if (konami < KONAMI.length) return;
  konami = 0;
  if (reduced) return;
  overdriveUntil = performance.now() + 9000;
  html.classList.add("rr-overdrive");
  setTimeout(() => html.classList.remove("rr-overdrive"), 9000);
  const toast = el("div", "rr-toast", "RR OVERDRIVE");
  toast.setAttribute("aria-hidden", "true");
  document.body.append(toast);
  toast.addEventListener("animationend", () => toast.remove());
});

// ------------------------------------------------------------------ cards and buttons under the mouse

let hotCard = null;
let magnet = null; // { node, x, y }: the button pulled towards the mouse
const releasing = new Set(); // buttons springing back

function readHover() {
  const target = mouse.inside && mouse.target instanceof Element ? mouse.target : null;
  const card = target?.closest(".card") ?? null;
  const button = mouse.down ? magnet?.node ?? null : target?.closest(".btn:not(:disabled), .account-link") ?? null;
  return {
    card, cardRect: card?.getBoundingClientRect(),
    button, buttonRect: button?.getBoundingClientRect(),
    leaning: card && !reduced ? !card.matches(":focus-within") : false,
  };
}

function writeHover({ card, cardRect, button, buttonRect, leaning }) {
  if (card !== hotCard) {
    hotCard?.classList.remove("rr-hot", "rr-tilt");
    hotCard = card;
  }
  if (card) {
    const lx = mouse.x - cardRect.left;
    const ly = mouse.y - cardRect.top;
    card.style.setProperty("--mx", `${lx.toFixed(0)}px`);
    card.style.setProperty("--my", `${ly.toFixed(0)}px`);
    // Tall cards (forms) lean less.
    const lean = leaning ? Math.min(1, 360 / cardRect.height) * 5 : 0;
    card.style.setProperty("--rx", `${((0.5 - ly / cardRect.height) * lean).toFixed(2)}deg`);
    card.style.setProperty("--ry", `${((lx / cardRect.width - 0.5) * lean).toFixed(2)}deg`);
    setClass(card, "rr-hot", true);
    setClass(card, "rr-tilt", lean > 0);
  }

  if (button !== magnet?.node) {
    if (magnet) releasing.add(magnet);
    // A button still springing back is picked up where it is.
    const back = [...releasing].find((r) => r.node === button);
    if (back) releasing.delete(back);
    magnet = button ? back ?? { node: button, x: 0, y: 0 } : null;
  }
  if (magnet) {
    // The rect includes the current pull, so take it off to find the button's resting centre.
    const cx = buttonRect.left + buttonRect.width / 2 - magnet.x;
    const cy = buttonRect.top + buttonRect.height / 2 - magnet.y;
    magnet.x += (clamp((mouse.x - cx) * 0.35, -12, 12) - magnet.x) * 0.3;
    magnet.y += (clamp((mouse.y - cy) * 0.45, -7, 7) - magnet.y) * 0.3;
    magnet.node.style.translate = `${magnet.x.toFixed(1)}px ${magnet.y.toFixed(1)}px`;
  }
  for (const r of releasing) {
    r.x *= 0.75;
    r.y *= 0.75;
    if (Math.abs(r.x) + Math.abs(r.y) < 0.2) {
      r.node.style.translate = "";
      releasing.delete(r);
    } else r.node.style.translate = `${r.x.toFixed(1)}px ${r.y.toFixed(1)}px`;
  }
}

// ------------------------------------------------------------------ the gear that follows the mouse

const cur = { x: mouse.x, y: mouse.y, angle: 0 };
let cursor = null;
if (hasMouse && !reduced) {
  cursor = el("div", "rr-cursor",
    svg("svg", { viewBox: VIEWBOX, "aria-hidden": "true" },
      svg("path", { d: GEAR, fill: "rgba(26,107,182,0.1)", stroke: "#9fd0ff", "stroke-width": 34 }),
      svg("circle", { r: 150, fill: "none", stroke: "#ffffff", "stroke-width": 34, opacity: 0.85 })));
  document.body.append(cursor);
}

function moveCursor(dt) {
  if (!cursor) return;
  const k = 1 - Math.pow(0.0005, dt);
  const nx = cur.x + (mouse.x - cur.x) * k;
  const ny = cur.y + (mouse.y - cur.y) * k;
  // It rolls along like a wheel, and idles round on its own.
  cur.angle = (cur.angle + Math.hypot(nx - cur.x, ny - cur.y) * 1.6 + dt * 40 * (1 + boost())) % 360;
  cur.x = nx;
  cur.y = ny;
  cursor.style.transform = `translate3d(${cur.x.toFixed(1)}px, ${cur.y.toFixed(1)}px, 0) rotate(${cur.angle.toFixed(1)}deg)`;
  const target = mouse.target instanceof Element ? mouse.target : null;
  setClass(cursor, "on", mouse.inside);
  setClass(cursor, "hover", Boolean(target?.closest("a, button, summary, label, select, .rr-logo")));
  setClass(cursor, "text", Boolean(target?.closest("input:not([type=checkbox], [type=radio]), textarea")));
  setClass(cursor, "down", mouse.down);
}

// ------------------------------------------------------------------ canvases

function makeCanvas(name) {
  const c = document.createElement("canvas");
  c.className = `rr-canvas ${name}`;
  c.setAttribute("aria-hidden", "true");
  document.body.prepend(c);
  return { c, ctx: c.getContext("2d") };
}

const bg = makeCanvas("rr-canvas-bg");
const fx = reduced ? null : makeCanvas("rr-canvas-fx");
let W = innerWidth;
let H = innerHeight;
let stars = [];

function sizeCanvases() {
  W = innerWidth;
  H = innerHeight;
  const dpr = Math.min(devicePixelRatio || 1, 1.5);
  for (const k of [bg, fx]) {
    if (!k) continue;
    k.c.width = Math.round(W * dpr);
    k.c.height = Math.round(H * dpr);
    k.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  const colors = ["#ffffff", "#cfe6ff", "#8cc8ff"];
  stars = Array.from({ length: Math.round(Math.min(170, (W * H) / 8500)) }, () => ({
    x: Math.random() * W, y: Math.random() * H, z: rand(0.3, 1), r: Math.random() < 0.12 ? rand(1.4, 2) : rand(0.5, 1.2),
    tw: rand(0, 6.3), speed: rand(0.5, 1.6), color: colors[(Math.random() * 3) | 0], ox: 0, oy: 0, vx: 0, vy: 0,
  }));
}

const parallax = { x: 0, y: 0 };
let rayAngle = 0;
let gearAngle = 0;

function drawGear(ctx, x, y, r, angle, alpha) {
  const s = r / 521;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(s, s);
  ctx.fillStyle = `rgba(26, 107, 182, ${(alpha * 0.6).toFixed(3)})`;
  ctx.fill(GEAR_SHAPE, "evenodd");
  ctx.lineWidth = 1.5 / s;
  ctx.strokeStyle = `rgba(150, 205, 255, ${(alpha * 1.5).toFixed(3)})`;
  ctx.stroke(GEAR_SHAPE);
  ctx.restore();
}

/** Behind the page: rays from the top, two big gears in mesh and one more, stars that dodge the mouse. */
function drawBg(dt, now) {
  const ctx = bg.ctx;
  const b = boost();
  ctx.clearRect(0, 0, W, H);
  const k = Math.min(1, dt * 3);
  parallax.x += ((mouse.inside ? mouse.x / W - 0.5 : 0) - parallax.x) * k;
  parallax.y += ((mouse.inside ? mouse.y / H - 0.5 : 0) - parallax.y) * k;

  rayAngle += dt * (0.03 + b * 0.015);
  const ox = W / 2 - parallax.x * 40;
  const oy = -H * 0.12 - parallax.y * 20;
  const reach = Math.hypot(W, H);
  const light = ctx.createRadialGradient(ox, oy, 0, ox, oy, reach * 0.9);
  light.addColorStop(0, `rgba(110, 185, 255, ${(0.2 + Math.min(0.18, b * 0.012)).toFixed(3)})`);
  light.addColorStop(0.45, "rgba(26, 107, 182, 0.07)");
  light.addColorStop(1, "rgba(26, 107, 182, 0)");
  ctx.fillStyle = light;
  ctx.beginPath();
  for (let i = 0; i < 18; i++) {
    const a = rayAngle + (i * Math.PI * 2) / 18;
    ctx.moveTo(ox, oy);
    ctx.arc(ox, oy, reach, a, a + 0.075);
    ctx.closePath();
  }
  ctx.fill();

  // Two gears of the same size in mesh: the second turns the other way, half a tooth on.
  gearAngle += (dt * (5 + b * 10) * Math.PI) / 180;
  const m = Math.min(W, H);
  const r1 = m * 0.26;
  const glow = 0.1 + Math.min(0.2, b * 0.015);
  const g1x = -m * 0.02 - parallax.x * 30;
  const g1y = H * 0.9 - parallax.y * 30;
  const phi = -0.75;
  drawGear(ctx, g1x, g1y, r1, gearAngle, glow);
  drawGear(ctx, g1x + Math.cos(phi) * r1 * 1.84, g1y + Math.sin(phi) * r1 * 1.84, r1, -gearAngle + 2 * phi + Math.PI / 10, glow);
  drawGear(ctx, W + m * 0.04 - parallax.x * 18, H * 0.16 - parallax.y * 18, m * 0.19, -gearAngle * 1.3 + 0.2, glow * 0.9);

  const near = [];
  const live = mouse.inside && !reduced;
  for (const s of stars) {
    const hx = s.x - parallax.x * 50 * s.z;
    const hy = s.y - parallax.y * 50 * s.z;
    if (live) {
      const dx = hx + s.ox - mouse.x;
      const dy = hy + s.oy - mouse.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < 120 * 120) {
        const d = Math.sqrt(d2) || 1;
        const f = (1 - d / 120) * 0.9;
        s.vx += (dx / d) * f;
        s.vy += (dy / d) * f;
      }
    }
    s.vx = (s.vx - s.ox * 0.03) * 0.9;
    s.vy = (s.vy - s.oy * 0.03) * 0.9;
    s.ox += s.vx;
    s.oy += s.vy;
    const x = hx + s.ox;
    const y = hy + s.oy;
    const twinkle = 0.5 + 0.5 * Math.sin(now * 0.0015 * s.speed + s.tw);
    ctx.globalAlpha = (0.25 + 0.6 * twinkle) * s.z;
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.arc(x, y, s.r, 0, Math.PI * 2);
    ctx.fill();
    if (live && (x - mouse.x) ** 2 + (y - mouse.y) ** 2 < 180 * 180) near.push(x, y);
  }
  ctx.globalAlpha = 1;
  // A constellation: lines from the mouse to the stars round it, and between close ones.
  ctx.lineWidth = 1;
  for (let i = 0; i < near.length; i += 2) {
    const d = Math.hypot(near[i] - mouse.x, near[i + 1] - mouse.y);
    ctx.strokeStyle = `rgba(150, 205, 255, ${((1 - d / 180) * 0.55).toFixed(3)})`;
    ctx.beginPath();
    ctx.moveTo(mouse.x, mouse.y);
    ctx.lineTo(near[i], near[i + 1]);
    for (let j = i + 2; j < near.length; j += 2) {
      if (Math.hypot(near[i] - near[j], near[i + 1] - near[j + 1]) < 85) {
        ctx.moveTo(near[i], near[i + 1]);
        ctx.lineTo(near[j], near[j + 1]);
      }
    }
    ctx.stroke();
  }
}

const sparks = [];
const confetti = [];
const rings = [];
const CONFETTI_COLORS = ["#1a6bb6", "#4aa3ff", "#e8eef5", "#014c94", "#9fd0ff"];

function addSpark(x, y, vx, vy, ttl, size) {
  if (fx && sparks.length < 700) sparks.push({ x, y, vx, vy, ttl, size, life: 0, hot: Math.random() < 0.35 });
}
function addConfetti(x, y, vx, vy, size, ttl) {
  if (fx && confetti.length < 160)
    confetti.push({ x, y, vx, vy, size, ttl, life: 0, rot: rand(0, 6.3), vr: rand(-14, 14), color: CONFETTI_COLORS[(Math.random() * CONFETTI_COLORS.length) | 0] });
}

/** A shockwave, a spray of sparks and a handful of little gears. */
function burst(x, y, power = 1) {
  if (!fx) return;
  rings.push({ x, y, life: 0, ttl: 0.5 + 0.15 * power, max: 40 + 45 * power });
  for (let i = 0; i < Math.round(16 * power); i++) {
    const a = rand(0, Math.PI * 2);
    const v = rand(120, 420) * Math.sqrt(power);
    addSpark(x, y, Math.cos(a) * v, Math.sin(a) * v, rand(0.35, 0.8), rand(1.2, 3));
  }
  for (let i = 0; i < Math.round(4 * power); i++) {
    const a = rand(-Math.PI, 0);
    const v = rand(150, 380) * Math.sqrt(power);
    addConfetti(x, y, Math.cos(a) * v, Math.sin(a) * v - 120, rand(5, 13), rand(1.2, 2.2));
  }
}

/** Where lightning should jump from the mouse: the nearest point of any main button or logo in reach. */
function findZaps(now) {
  const zaps = [];
  if (!fx || !mouse.inside || now - mouse.lastMove > 3000) return zaps;
  if (zapTargetsStale) {
    zapTargets = [...document.querySelectorAll(".btn-primary, .rr-logo, .brand-logo")];
    zapTargetsStale = false;
  }
  for (const node of zapTargets) {
    if (!node.isConnected || node.disabled) continue;
    const r = node.getBoundingClientRect();
    if (!r.width) continue;
    let x;
    let y;
    if (node.matches(".rr-logo, .brand-logo")) {
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const d = Math.hypot(mouse.x - cx, mouse.y - cy) || 1;
      x = cx + ((mouse.x - cx) / d) * r.width * 0.46;
      y = cy + ((mouse.y - cy) / d) * r.height * 0.46;
      if (d < r.width * 0.46) continue;
    } else {
      x = clamp(mouse.x, r.left, r.right);
      y = clamp(mouse.y, r.top, r.bottom);
    }
    const d = Math.hypot(x - mouse.x, y - mouse.y);
    if (d > 4 && d < 130) zaps.push([x, y, d]);
  }
  return zaps;
}

function bolt(ctx, x1, y1, x2, y2, d) {
  let pts = [[x1, y1], [x2, y2]];
  let spread = Math.min(36, d * 0.3);
  for (let level = 0; level < 5; level++) {
    const next = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1];
      const [bx, by] = pts[i];
      const len = Math.hypot(bx - ax, by - ay) || 1;
      const o = rand(-spread, spread);
      next.push([(ax + bx) / 2 - ((by - ay) / len) * o, (ay + by) / 2 + ((bx - ax) / len) * o], pts[i]);
    }
    pts = next;
    spread /= 2;
  }
  const strength = 1 - d / 130;
  for (const [width, color] of [[8, `rgba(74, 163, 255, ${0.22 * strength})`], [3, `rgba(160, 210, 255, ${0.7 * strength})`], [1.2, `rgba(255, 255, 255, ${strength})`]]) {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (const [x, y] of pts) ctx.lineTo(x, y);
    ctx.stroke();
  }
  ctx.fillStyle = `rgba(200, 230, 255, ${0.6 * strength})`;
  ctx.beginPath();
  ctx.arc(x2, y2, 3 + 5 * strength * Math.random(), 0, Math.PI * 2);
  ctx.fill();
  if (Math.random() < 0.15) addSpark(x2, y2, rand(-160, 160), rand(-200, 60), rand(0.2, 0.4), rand(1, 2));
}

/** In front of the page: gear confetti, shockwaves, sparks and lightning. */
function drawFx(dt, zaps) {
  const ctx = fx.ctx;
  ctx.clearRect(0, 0, W, H);

  let n = 0;
  for (const g of confetti) {
    g.life += dt;
    if (g.life >= g.ttl || g.y > H + 40) continue;
    g.vy += 1100 * dt;
    g.vx *= 1 - dt * 0.5;
    g.x += g.vx * dt;
    g.y += g.vy * dt;
    g.rot += g.vr * dt;
    const s = g.size / 521;
    ctx.save();
    ctx.globalAlpha = Math.min(1, (g.ttl - g.life) * 3);
    ctx.translate(g.x, g.y);
    ctx.rotate(g.rot);
    ctx.scale(s, s);
    ctx.fillStyle = g.color;
    ctx.fill(GEAR_SHAPE, "evenodd");
    ctx.lineWidth = 1.2 / s;
    ctx.strokeStyle = "rgba(0, 20, 43, 0.9)";
    ctx.stroke(GEAR_SHAPE);
    ctx.restore();
    confetti[n++] = g;
  }
  confetti.length = n;

  ctx.globalCompositeOperation = "lighter";
  n = 0;
  for (const r of rings) {
    r.life += dt;
    if (r.life >= r.ttl) continue;
    const k = r.life / r.ttl;
    ctx.strokeStyle = `rgba(140, 200, 255, ${((1 - k) * 0.9).toFixed(3)})`;
    ctx.lineWidth = 4 * (1 - k) + 0.5;
    ctx.beginPath();
    ctx.arc(r.x, r.y, r.max * (1 - (1 - k) ** 3), 0, Math.PI * 2);
    ctx.stroke();
    rings[n++] = r;
  }
  rings.length = n;

  n = 0;
  ctx.lineCap = "round";
  for (const s of sparks) {
    s.life += dt;
    if (s.life >= s.ttl) continue;
    s.vy += 420 * dt;
    s.vx *= 1 - dt * 2.2;
    s.vy *= 1 - dt * 2.2;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    const k = 1 - s.life / s.ttl;
    ctx.strokeStyle = s.hot ? `rgba(255, 255, 255, ${k.toFixed(3)})` : `rgba(110, 185, 255, ${k.toFixed(3)})`;
    ctx.lineWidth = s.size * k + 0.4;
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(s.x - s.vx * 0.035, s.y - s.vy * 0.035);
    ctx.stroke();
    sparks[n++] = s;
  }
  sparks.length = n;

  for (const [x, y, d] of zaps) if (Math.random() < 0.75) bolt(ctx, mouse.x, mouse.y, x, y, d);
  ctx.globalCompositeOperation = "source-over";
}

// ------------------------------------------------------------------ one loop for everything

function tiltLogo(rect, now) {
  const L = stage.logo;
  const idle = !mouse.inside || now - mouse.lastMove > 4000;
  // Lean towards the mouse; with nothing to follow, sway on its own.
  const nx = idle ? Math.sin(now / 1700) * 0.45 : clamp((mouse.x - rect.left - rect.width / 2) / 420, -1, 1);
  const ny = idle ? Math.cos(now / 1300) * 0.35 : clamp((mouse.y - rect.top - rect.height / 2) / 320, -1, 1);
  L.rx += (-ny * 24 - L.rx) * 0.08;
  L.ry += (nx * 30 - L.ry) * 0.08;
  L.tilt.style.transform = `rotateX(${L.rx.toFixed(2)}deg) rotateY(${L.ry.toFixed(2)}deg)`;
  L.glare.style.setProperty("--gx", `${(50 - nx * 40).toFixed(1)}%`);
  L.glare.style.setProperty("--gy", `${(45 - ny * 35).toFixed(1)}%`);
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  energy *= Math.exp(-dt * 1.4);
  if (now < overdriveUntil) {
    energy = Math.max(energy, 14);
    for (let i = 0; i < 2; i++) addConfetti(rand(0, W), -20, rand(-60, 60), rand(0, 200), rand(6, 16), 3);
  }

  // Read the layout first, then write, so the browser lays the page out once a frame.
  const onStage = stage?.el.isConnected;
  const logoRect = onStage ? stage.logo.el.getBoundingClientRect() : null;
  const stageSize = onStage ? [stage.el.clientWidth, stage.el.clientHeight] : null;
  const headingRects = [];
  for (const hd of headings) {
    if (hd.h1.isConnected) headingRects.push([hd, hd.h1.getBoundingClientRect()]);
    else headings.delete(hd);
  }
  const zaps = findZaps(now);
  const hover = readHover();

  writeHover(hover);
  const b = boost();
  for (const s of spinners) {
    if (!s.node.isConnected) {
      spinners.delete(s);
      continue;
    }
    s.angle = (s.angle + s.speed * (1 + b) * dt) % 360;
    s.node.setAttribute("transform", `rotate(${s.angle.toFixed(2)})`);
  }
  if (onStage) {
    tiltLogo(logoRect, now);
    stage.angle += dt * (0.45 + b * 0.12);
    placeShips(...stageSize);
  }
  for (const [hd, rect] of headingRects) moveLetters(hd, rect);
  moveCursor(dt);
  drawBg(dt, now);
  drawFx(dt, zaps);
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ start

decorateBrand();
decorateFooter();
decorate();
new MutationObserver(decorate).observe(app, { childList: true, subtree: true });
sizeCanvases();
addEventListener("resize", () => {
  sizeCanvases();
  for (const hd of headings) hd.measured = false;
  if (reduced) drawBg(0, 0);
});
document.fonts?.ready.then(() => {
  for (const hd of headings) hd.measured = false;
});
if (reduced) drawBg(0, 0);
else requestAnimationFrame(frame);
