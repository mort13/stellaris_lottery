// The lottery: the web version of Stellaris_lottery/functions.py.
import { GESTALT, ORIGINS, RULESETS, type Ruleset, type RulesetId } from "./data.ts";

export interface Settings {
  ruleset: RulesetId;
  /** How many ethic combinations each player gets to choose from. */
  optionsPerPlayer: number;
  /**
   * How many Gestalt Consciousness options the first draw puts in play: a random
   * number from gestaltMin to gestaltMax (equal for an exact count). Each goes to a
   * different player as their first option. The script used a coin flip, i.e. 0 to 1.
   */
  gestaltMin: number;
  gestaltMax: number;
  /**
   * The single ethics (regular and fanatic count separately) that combinations may
   * be built from; null drafts all of the ruleset's. A combination is drafted only
   * if every ethic in it is allowed.
   */
  ethics: string[] | null;
  /** Origins left out of the draft. */
  excludedOrigins: string[];
}

export interface DrawnOrigin {
  name: string;
  /** 1-based numbers of the player's ethic options this origin is allowed with. Never empty. */
  fits: number[];
}

export interface Lot {
  /** Ethic options; each is one legal ethic combination (or just Gestalt Consciousness). */
  ethics: string[][];
  /** Origins; each works with at least one of the ethic options. */
  origins: DrawnOrigin[];
}

export const MAX_PLAYERS = 30;

/** Random float in [0, 1). Uses the platform CSPRNG so nobody can predict a draw. */
export function secureRandom(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] / 2 ** 32;
}

function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Every legal ethic combination: each axis gets a value in -2..2 and the absolute
 * values add up to the ruleset's ethic points (create_ethic_vectors + assign_ethics_to_vector).
 */
export function allEthicCombos(rules: Ruleset): string[][] {
  const combos: string[][] = [];
  const values = new Array<number>(rules.axes.length).fill(0);
  const walk = (axis: number, pointsLeft: number) => {
    if (axis === rules.axes.length) {
      if (pointsLeft === 0) combos.push(namesFor(values, rules));
      return;
    }
    for (const v of [-2, -1, 0, 1, 2]) {
      if (Math.abs(v) > pointsLeft) continue;
      values[axis] = v;
      walk(axis + 1, pointsLeft - Math.abs(v));
    }
  };
  walk(0, rules.ethicPoints);
  return combos;
}

function namesFor(values: number[], rules: Ruleset): string[] {
  const names: string[] = [];
  values.forEach((v, i) => {
    if (v === 0) return;
    const base = v > 0 ? rules.axes[i].pos : rules.axes[i].neg;
    names.push(Math.abs(v) === 2 ? `Fanatic ${base}` : base);
  });
  return names;
}

/** Every single ethic of a ruleset, regular and fanatic: what the ethics filter picks from. */
export function rulesetEthics(rules: Ruleset): string[] {
  return rules.axes.flatMap((a) => [`Fanatic ${a.pos}`, a.pos, a.neg, `Fanatic ${a.neg}`]);
}

const comboCache = new Map<RulesetId, readonly string[][]>();

/**
 * The ethic combinations a session drafts: every legal combination of the ruleset
 * that uses only the allowed ethics (all of them when `ethics` is null).
 */
export function draftCombos(settings: Pick<Settings, "ruleset" | "ethics">): string[][] {
  let all = comboCache.get(settings.ruleset);
  if (!all) {
    all = allEthicCombos(RULESETS[settings.ruleset]);
    comboCache.set(settings.ruleset, all);
  }
  if (!settings.ethics) return [...all];
  const allowed = new Set(settings.ethics);
  return all.filter((combo) => combo.every((e) => allowed.has(e)));
}

/** The origins a session drafts: all but the excluded ones. */
export function draftOrigins(settings: Pick<Settings, "excludedOrigins">): string[] {
  const excluded = new Set(settings.excludedOrigins);
  return Object.keys(ORIGINS).filter((o) => !excluded.has(o));
}

/** Most players a session can hold before the ethic combinations run out. */
export function maxPlayers(settings: Pick<Settings, "ruleset" | "optionsPerPlayer" | "ethics">): number {
  return Math.min(MAX_PLAYERS, Math.floor(draftCombos(settings).length / settings.optionsPerPlayer));
}

export function originFits(origin: string, option: string[]): boolean {
  const { requires, forbids } = ORIGINS[origin];
  if (requires && !option.some((e) => requires.includes(e))) return false;
  if (forbids && option.some((e) => forbids.includes(e))) return false;
  return true;
}

/** What can still be dealt: ethic combinations and origins nobody holds. */
export interface Pool {
  ethics: string[][];
  origins: string[];
}

const isGestalt = (option: readonly string[]) => option.length === 1 && option[0] === GESTALT;
const comboKey = (option: readonly string[]) => option.join("|");

const gestaltOptions = (count: number): string[][] => Array.from({ length: Math.max(0, count) }, () => [GESTALT]);

/** Everything, for the first draw, with a random number of Gestalt options from the session's range. */
export function firstPool(settings: Settings, rng: () => number = secureRandom): Pool {
  const { gestaltMin: min, gestaltMax: max } = settings;
  const gestalts = min + Math.floor(rng() * (max - min + 1));
  return {
    ethics: [...gestaltOptions(gestalts), ...draftCombos(settings)],
    origins: draftOrigins(settings),
  };
}

/** How many Gestalt options a pool or a lot list contains. */
export const countGestalts = (options: readonly (readonly string[])[]) => options.filter(isGestalt).length;

/** A player's lot and, once they locked in, what they kept from it. */
export interface Holding {
  lot: Lot;
  /** 0-based ethic option index and origin the player locked in, or undefined while they're still choosing. */
  pick?: { ethic: number; origin: string | null };
}

/**
 * The pool for the leftover draw: everything from the first draw's pool that no
 * player holds. A player who locked in holds only their pick; everyone else
 * still holds their whole lot. `gestaltCount` is how many Gestalt options the
 * first draw put in play; the ones nobody holds are back in the pool.
 */
export function leftoverPool(settings: Settings, gestaltCount: number, holdings: readonly Holding[]): Pool {
  const heldEthics = new Set<string>();
  const heldOrigins = new Set<string>();
  let heldGestalts = 0;
  const hold = (option: string[]) => (isGestalt(option) ? heldGestalts++ : heldEthics.add(comboKey(option)));
  for (const { lot, pick } of holdings) {
    if (pick) {
      const kept = lot.ethics[pick.ethic];
      if (kept) hold(kept);
      if (pick.origin) heldOrigins.add(pick.origin);
    } else {
      lot.ethics.forEach(hold);
      for (const origin of lot.origins) heldOrigins.add(origin.name);
    }
  }
  return {
    ethics: [
      ...gestaltOptions(gestaltCount - heldGestalts),
      ...draftCombos(settings).filter((option) => !heldEthics.has(comboKey(option))),
    ],
    origins: draftOrigins(settings).filter((origin) => !heldOrigins.has(origin)),
  };
}

/** First draw: deal the whole pool. Returns one lot per player id. */
export function drawLots(
  playerIds: readonly string[],
  settings: Settings,
  rng: () => number = secureRandom,
): Map<string, Lot> {
  return dealFromPool(playerIds, firstPool(settings, rng), settings.optionsPerPlayer, rng);
}

/**
 * Deal lots from a pool. Returns one lot per player id.
 *
 * Like main.py, ethic combinations are shuffled and dealt round-robin; Gestalt
 * options go first, at most one per player, so random players get one as their
 * first option. Origins are dealt to players who can use them with any of their
 * options: first one for each option that has none yet, so every option can be
 * picked with an origin while the pool has one that fits, then the rest, each
 * to the player with the fewest origins among those who can use it. Origins
 * nobody can use stay in the pool.
 */
export function dealFromPool(
  playerIds: readonly string[],
  pool: Pool,
  optionsPerPlayer: number,
  rng: () => number = secureRandom,
): Map<string, Lot> {
  const lots = new Map<string, Lot>();
  if (playerIds.length === 0) return lots;

  const players = shuffle(playerIds, rng);
  const dealt: Lot[] = players.map(() => ({ ethics: [], origins: [] }));

  const gestalts = Math.min(countGestalts(pool.ethics), dealt.length);
  for (let i = 0; i < gestalts; i++) dealt[i].ethics.push([GESTALT]);
  const combos = shuffle(pool.ethics.filter((o) => !isGestalt(o)), rng);
  for (let round = 0, next = 0; round < optionsPerPlayer; round++) {
    for (const lot of dealt) {
      if (lot.ethics.length < optionsPerPlayer && next < combos.length) lot.ethics.push(combos[next++]);
    }
  }

  // The script dealt origins in a fixed order, so the same origins always ended
  // up together; shuffling them keeps every hand random.
  const origins = shuffle(pool.origins, rng);
  const give = (lot: Lot, index: number) => {
    const [name] = origins.splice(index, 1);
    lot.origins.push({ name, fits: lot.ethics.flatMap((option, k) => (originFits(name, option) ? [k + 1] : [])) });
  };
  for (let k = 0; k < optionsPerPlayer; k++) {
    for (const lot of dealt) {
      const option = lot.ethics[k];
      if (!option || lot.origins.some((o) => o.fits.includes(k + 1))) continue;
      const index = origins.findIndex((o) => originFits(o, option));
      if (index !== -1) give(lot, index);
    }
  }
  for (let index = 0; index < origins.length; ) {
    const name = origins[index];
    const takers = dealt.filter((lot) => lot.ethics.some((option) => originFits(name, option)));
    if (takers.length === 0) {
      index++;
      continue;
    }
    give(takers.reduce((a, b) => (b.origins.length < a.origins.length ? b : a)), index);
  }

  players.forEach((id, i) => lots.set(id, dealt[i]));
  return lots;
}
