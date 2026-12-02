import { test } from "node:test";
import assert from "node:assert/strict";
import { GESTALT, ORIGINS, RULESETS } from "../src/data.ts";
import {
  allEthicCombos,
  countGestalts,
  dealFromPool,
  draftCombos,
  drawLots,
  firstPool,
  leftoverPool,
  maxPlayers,
  originFits,
  rulesetEthics,
  type Holding,
  type Lot,
  type Settings,
} from "../src/lottery.ts";

/** Small seeded PRNG (mulberry32) so failures can be reproduced. */
function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

const players = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);
const vanilla = (over: Partial<Settings> = {}): Settings => ({
  ruleset: "vanilla",
  optionsPerPlayer: 3,
  gestaltMin: 0,
  gestaltMax: 0,
  ethics: null,
  excludedOrigins: [],
  ...over,
});
const isGestaltOption = (option: string[]) => option.length === 1 && option[0] === GESTALT;

test("vanilla has the 80 ethic combinations the Python script documents", () => {
  const combos = allEthicCombos(RULESETS.vanilla);
  assert.equal(combos.length, 80);
  assert.equal(new Set(combos.map((c) => c.join("|"))).size, 80);
  for (const combo of combos) {
    const points = combo.reduce((sum, e) => sum + (e.startsWith("Fanatic ") ? 2 : 1), 0);
    assert.equal(points, 3, combo.join(", "));
    // Never both sides of one axis.
    for (const axis of RULESETS.vanilla.axes) {
      const sides = combo.filter((e) => e.endsWith(axis.pos) || e.endsWith(axis.neg));
      assert.ok(sides.length <= 1, combo.join(", "));
    }
  }
});

test("Evolved combinations spend 5 ethic points", () => {
  const combos = allEthicCombos(RULESETS.evolved);
  assert.ok(combos.length > 80);
  for (const combo of combos) {
    assert.equal(combo.reduce((sum, e) => sum + (e.startsWith("Fanatic ") ? 2 : 1), 0), 5);
  }
});

test("player limit comes from the number of ethic combinations", () => {
  assert.equal(maxPlayers({ ruleset: "vanilla", optionsPerPlayer: 3 }), 26);
  assert.equal(maxPlayers({ ruleset: "vanilla", optionsPerPlayer: 4 }), 20);
  assert.equal(maxPlayers({ ruleset: "evolved", optionsPerPlayer: 5 }), 30);
});

test("origin rules", () => {
  assert.ok(originFits("Mechanist", ["Materialist", "Xenophile"]));
  assert.ok(!originFits("Mechanist", ["Spiritualist", "Xenophile"]));
  assert.ok(originFits("Tree of Life", [GESTALT]));
  assert.ok(!originFits("Tree of Life", ["Egalitarian", "Militarist", "Xenophile"]));
  assert.ok(originFits("Remnants", [GESTALT]));
  assert.ok(!originFits("Clone Army", [GESTALT]));
  // Exclusions apply to every ethic in the option, not just one of them.
  assert.ok(!originFits("Hegemon", ["Egalitarian", "Militarist", "Xenophile"]));
  assert.ok(originFits("Hegemon", ["Authoritarian", "Militarist", "Xenophile"]));
  assert.ok(!originFits("Common Ground", ["Fanatic Xenophobe", "Pacifist"]));
});

test("a draw deals distinct ethic options and origins that fit any of them", () => {
  for (let seed = 1; seed <= 200; seed++) {
    const ids = players(1 + (seed % 12));
    const gestaltMax = seed % 5;
    const settings = vanilla({ gestaltMin: seed % 3 === 0 ? gestaltMax : 0, gestaltMax, optionsPerPlayer: 1 + (seed % 4) });
    const lots = drawLots(ids, settings, seeded(seed));
    assert.deepEqual([...lots.keys()].sort(), [...ids].sort());

    const regular = [...lots.values()].flatMap((l) => l.ethics.filter((e) => !isGestaltOption(e)).map((e) => e.join("|")));
    assert.equal(new Set(regular).size, regular.length, "an ethic option was dealt twice");
    for (const lot of lots.values()) assert.equal(lot.ethics.length, settings.optionsPerPlayer);

    for (const lot of lots.values()) {
      assert.ok(countGestalts(lot.ethics) <= 1, "a player got two Gestalt options");
      assert.ok(lot.ethics.slice(1).every((e) => !e.includes(GESTALT)), "Gestalt must be the first option");
    }
    const holders = [...lots.values()].filter((l) => isGestaltOption(l.ethics[0])).length;
    assert.ok(holders <= Math.min(gestaltMax, ids.length), `${holders} Gestalt holders, range ${settings.gestaltMin}-${gestaltMax}`);
    assert.ok(holders >= Math.min(settings.gestaltMin, ids.length));

    const dealt = [...lots.values()].flatMap((l) => l.origins.map((o) => o.name));
    assert.equal(new Set(dealt).size, dealt.length, "an origin was dealt twice");
    for (const lot of lots.values()) {
      for (const origin of lot.origins) {
        const expected = lot.ethics.flatMap((opt, k) => (originFits(origin.name, opt) ? [k + 1] : []));
        assert.ok(expected.length > 0, `${origin.name} fits none of ${JSON.stringify(lot.ethics)}`);
        assert.deepEqual(origin.fits, expected);
      }
      // Every option can be picked with one of the player's origins.
      lot.ethics.forEach((option, k) =>
        assert.ok(lot.origins.some((o) => o.fits.includes(k + 1)), `seed ${seed}: no origin for option ${k + 1} ${option}`));
    }
    // Every origin left over fits nobody's options.
    for (const origin of Object.keys(ORIGINS).filter((o) => !dealt.includes(o))) {
      for (const lot of lots.values()) assert.ok(lot.ethics.every((opt) => !originFits(origin, opt)), `${origin} was left over`);
    }
    // Origins are spread evenly among players who could use any of them.
    const counts = [...lots.values()].map((l) => l.origins.length);
    if (settings.gestaltMax === 0) assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, `uneven origins: ${counts}`);
  }
});

test("origins are dealt to fit options other than the first", () => {
  let laterOnly = 0;
  for (let seed = 1; seed <= 100; seed++) {
    for (const lot of drawLots(players(4), vanilla(), seeded(seed)).values())
      laterOnly += lot.origins.filter((o) => !o.fits.includes(1)).length;
  }
  assert.ok(laterOnly > 0, "every origin fit option 1, so they're still matched to the first option only");
});

test("no Gestalt slot when it is turned off", () => {
  for (let seed = 1; seed <= 50; seed++) {
    const lots = drawLots(players(8), vanilla(), seeded(seed));
    for (const lot of lots.values()) assert.ok(!lot.ethics.flat().includes(GESTALT));
  }
});

test("the Gestalt count is drawn from the range, every value in it can come up", () => {
  const seen = new Set<number>();
  for (let seed = 1; seed <= 300; seed++) {
    const count = countGestalts(firstPool(vanilla({ gestaltMin: 1, gestaltMax: 4 }), seeded(seed)).ethics);
    assert.ok(count >= 1 && count <= 4, `${count}`);
    seen.add(count);
  }
  assert.deepEqual([...seen].sort(), [1, 2, 3, 4]);
  assert.equal(countGestalts(firstPool(vanilla({ gestaltMin: 3, gestaltMax: 3 })).ethics), 3);
});

test("more Gestalt slots than players: one each, the rest stay in the pool", () => {
  const settings = vanilla({ gestaltMin: 4, gestaltMax: 4 });
  const pool = firstPool(settings, seeded(3));
  const lots = [...dealFromPool(players(2), pool, 3, seeded(3)).values()];
  for (const lot of lots) assert.deepEqual(lot.ethics[0], [GESTALT]);
  assert.equal(countGestalts(leftoverPool(settings, 4, lots.map((lot) => ({ lot }))).ethics), 2);
});

test("a full vanilla table still works", () => {
  const lots = drawLots(players(26), vanilla({ gestaltMin: 3, gestaltMax: 3 }), seeded(7));
  assert.equal(lots.size, 26);
  for (const lot of lots.values()) assert.equal(lot.ethics.length, 3);
  assert.equal([...lots.values()].filter((l) => isGestaltOption(l.ethics[0])).length, 3);
});

test("every ruleset ethic can be filtered, regular and fanatic separately", () => {
  assert.equal(rulesetEthics(RULESETS.vanilla).length, 16);
  assert.equal(rulesetEthics(RULESETS.evolved).length, 28);
  const fromCombos = new Set(allEthicCombos(RULESETS.vanilla).flat());
  assert.deepEqual([...fromCombos].sort(), [...rulesetEthics(RULESETS.vanilla)].sort());
});

test("an ethics filter drafts only combinations built from the allowed ethics", () => {
  const ethics = ["Fanatic Militarist", "Militarist", "Egalitarian", "Xenophobe"];
  const combos = draftCombos({ ruleset: "vanilla", ethics }).map((c) => [...c].sort().join("|")).sort();
  assert.deepEqual(combos, ["Egalitarian|Fanatic Militarist", "Egalitarian|Militarist|Xenophobe", "Fanatic Militarist|Xenophobe"]);
  assert.equal(maxPlayers({ ruleset: "vanilla", optionsPerPlayer: 1, ethics }), 3);
  assert.equal(maxPlayers({ ruleset: "vanilla", optionsPerPlayer: 3, ethics }), 1);
  // Allowing a fanatic ethic doesn't allow the regular one, and the other way round.
  assert.equal(draftCombos({ ruleset: "vanilla", ethics: ["Fanatic Militarist", "Fanatic Xenophile"] }).length, 0);

  for (let seed = 1; seed <= 50; seed++) {
    const lots = drawLots(players(3), vanilla({ optionsPerPlayer: 1, ethics, gestaltMax: 1 }), seeded(seed));
    for (const lot of lots.values()) {
      for (const option of lot.ethics) assert.ok(isGestaltOption(option) || option.every((e) => ethics.includes(e)), `${option}`);
    }
  }
  // Null drafts everything.
  assert.equal(draftCombos({ ruleset: "vanilla", ethics: null }).length, 80);
});

test("excluded origins are never dealt, not even in the leftover draw", () => {
  const excludedOrigins = ["Remnants", "Clone Army", "Tree of Life", "Mechanist"];
  const settings = vanilla({ excludedOrigins, gestaltMin: 1, gestaltMax: 1 });
  for (let seed = 1; seed <= 50; seed++) {
    const rng = seeded(seed);
    const lots = [...drawLots(players(6), settings, rng).values()];
    for (const lot of lots) for (const o of lot.origins) assert.ok(!excludedOrigins.includes(o.name), o.name);
    // Two players forfeit: their lots go back, still without the excluded origins.
    const pool = leftoverPool(settings, 1, lots.slice(2).map((lot) => ({ lot })));
    for (const o of pool.origins) assert.ok(!excludedOrigins.includes(o), o);
  }
});

test("an empty roster draws nothing", () => {
  assert.equal(drawLots([], vanilla()).size, 0);
});

// ---------------------------------------------------------------- picks and the leftover draw

const key = (option: string[]) => option.join("|");

/** First draw for `n` players; the first `locked` of them lock in their first fitting pair. */
function firstDrawWithLockIns(n: number, locked: number, settings: Settings, rng: () => number) {
  const lots = [...dealFromPool(players(n), firstPool(settings, rng), settings.optionsPerPlayer, rng).values()];
  const holdings: Holding[] = lots.map((lot, i) => {
    if (i >= locked) return { lot };
    const origin = lot.origins[0];
    return { lot, pick: { ethic: origin ? origin.fits.at(-1)! - 1 : 0, origin: origin?.name ?? null } };
  });
  return { lots, holdings };
}

function held(holdings: Holding[]) {
  const ethics = new Set<string>();
  const origins = new Set<string>();
  let gestalts = 0;
  for (const { lot, pick } of holdings) {
    const options = pick ? [lot.ethics[pick.ethic]] : lot.ethics;
    for (const o of options) isGestaltOption(o) ? gestalts++ : ethics.add(key(o));
    for (const o of pick ? (pick.origin ? [pick.origin] : []) : lot.origins.map((x) => x.name)) origins.add(o);
  }
  return { ethics, origins, gestalts };
}

test("locking in hands the rest of a lot back; players who haven't locked in keep everything", () => {
  const settings = vanilla();
  const { lots, holdings } = firstDrawWithLockIns(5, 2, settings, seeded(11));
  const pool = leftoverPool(settings, 0, holdings);
  const poolEthics = new Set(pool.ethics.map(key));
  const poolOrigins = new Set(pool.origins);

  holdings.forEach(({ lot, pick }) => {
    lot.ethics.forEach((option, i) => {
      const kept = !pick || pick.ethic === i;
      assert.equal(poolEthics.has(key(option)), !kept, `${key(option)} kept=${kept}`);
    });
    for (const origin of lot.origins) {
      const kept = !pick || pick.origin === origin.name;
      assert.equal(poolOrigins.has(origin.name), !kept, `${origin.name} kept=${kept}`);
    }
  });
  // Everything never dealt is in the pool too.
  const dealtEthics = new Set(lots.flatMap((l) => l.ethics.map(key)));
  assert.equal(pool.ethics.length, 80 - dealtEthics.size + holdings.filter((h) => h.pick).length * 2);
});

test("a forfeited lot goes back into the pool whole", () => {
  const settings = vanilla();
  const { holdings } = firstDrawWithLockIns(4, 0, settings, seeded(5));
  const [forfeited, ...rest] = holdings;
  const pool = leftoverPool(settings, 0, rest);
  for (const option of forfeited.lot.ethics) assert.ok(pool.ethics.some((o) => key(o) === key(option)));
  for (const origin of forfeited.lot.origins) assert.ok(pool.origins.includes(origin.name));
});

test("the leftover draw only deals what nobody holds", () => {
  for (let seed = 1; seed <= 150; seed++) {
    const rng = seeded(seed);
    const settings = vanilla({ gestaltMin: seed % 2, gestaltMax: 1 + (seed % 4), optionsPerPlayer: 1 + (seed % 4) });
    const n = 2 + (seed % 8);
    const pool1 = firstPool(settings, rng);
    const gestaltCount = countGestalts(pool1.ethics);
    const lots = [...dealFromPool(players(n), pool1, settings.optionsPerPlayer, rng).values()];
    const holdings: Holding[] = lots.map((lot, i) => {
      if (i >= seed % (n + 1)) return { lot };
      const origin = lot.origins[0];
      return { lot, pick: { ethic: origin ? origin.fits.at(-1)! - 1 : 0, origin: origin?.name ?? null } };
    });
    const pool = leftoverPool(settings, gestaltCount, holdings);
    const late = [...dealFromPool(["late1", "late2", "late3"].slice(0, 1 + (seed % 3)), pool, settings.optionsPerPlayer, rng).values()];

    const taken = held(holdings);
    const lateEthics = late.flatMap((l: Lot) => l.ethics.filter((e) => !isGestaltOption(e)).map(key));
    const lateOrigins = late.flatMap((l: Lot) => l.origins.map((o) => o.name));
    for (const e of lateEthics) assert.ok(!taken.ethics.has(e), `seed ${seed}: ${e} dealt twice`);
    for (const o of lateOrigins) assert.ok(!taken.origins.has(o), `seed ${seed}: ${o} dealt twice`);
    assert.equal(new Set(lateEthics).size, lateEthics.length);
    assert.equal(new Set(lateOrigins).size, lateOrigins.length);
    const lateGestalts = late.reduce((sum, l) => sum + countGestalts(l.ethics), 0);
    assert.ok(taken.gestalts + lateGestalts <= gestaltCount, `seed ${seed}: more Gestalts than the draw put in play`);
    for (const lot of late) for (const o of lot.origins) assert.ok(lot.ethics.some((opt) => originFits(o.name, opt)));
  }
});

test("a Gestalt option handed back goes to a late joiner as their first option", () => {
  const settings = vanilla({ gestaltMin: 1, gestaltMax: 1 });
  const { lots } = firstDrawWithLockIns(3, 0, settings, seeded(9));
  const holdings: Holding[] = lots.map((lot) =>
    lot.ethics[0][0] === GESTALT ? { lot, pick: { ethic: 1, origin: null } } : { lot },
  );
  const pool = leftoverPool(settings, 1, holdings);
  assert.equal(countGestalts(pool.ethics), 1);
  const late = [...dealFromPool(["a", "b"], pool, 3, seeded(2)).values()];
  assert.equal(late.filter((l) => l.ethics[0][0] === GESTALT).length, 1);
  // Without a Gestalt slot in the first draw, none appears later.
  assert.equal(countGestalts(leftoverPool(settings, 0, holdings).ethics), 0);
});
