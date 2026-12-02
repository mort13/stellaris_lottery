// Game data for the lottery: the web version of Stellaris_lottery/names.py.
// Edit this file when Paradox adds origins or changes their requirements.

export const GESTALT = "Gestalt Consciousness";

/** One ethic axis. A value of +1/+2 picks the regular/fanatic `pos` ethic, -1/-2 the `neg` one. */
export interface Axis {
  pos: string;
  neg: string;
}

export interface Ruleset {
  label: string;
  axes: Axis[];
  /** Ethic points every combination spends (3 in vanilla). */
  ethicPoints: number;
}

const EGALITARIAN: Axis = { pos: "Egalitarian", neg: "Authoritarian" };
const MILITARIST: Axis = { pos: "Militarist", neg: "Pacifist" };
const XENOPHOBE: Axis = { pos: "Xenophobe", neg: "Xenophile" };
const MATERIALIST: Axis = { pos: "Materialist", neg: "Spiritualist" };

export const RULESETS = {
  vanilla: {
    label: "Vanilla",
    axes: [EGALITARIAN, MILITARIST, XENOPHOBE, MATERIALIST],
    ethicPoints: 3,
  },
  // The "Stellaris Evolved" mod adds three axes and gives empires 5 ethic points.
  evolved: {
    label: "Stellaris Evolved (mod)",
    axes: [
      EGALITARIAN,
      MILITARIST,
      XENOPHOBE,
      { pos: "Competitive", neg: "Cooperative" },
      { pos: "Elitist", neg: "Pluralist" },
      MATERIALIST,
      { pos: "Industrialist", neg: "Ecologist" },
    ],
    ethicPoints: 5,
  },
} satisfies Record<string, Ruleset>;

export type RulesetId = keyof typeof RULESETS;

/**
 * Which first ethic option an origin can be drawn for.
 * - `requires`: at least one of these ethics must be in the option.
 * - `forbids`: none of these ethics may be in the option.
 * An origin with neither fits every option, Gestalt included.
 */
export interface OriginRule {
  requires?: string[];
  forbids?: string[];
}

const NOT_GESTALT: OriginRule = { forbids: [GESTALT] };
const GESTALT_ONLY: OriginRule = { requires: [GESTALT] };
const ANY: OriginRule = {};

export const ORIGINS: Record<string, OriginRule> = {
  "Prosperous Unification": ANY,
  "Galactic Doorstep": ANY,
  "Lost Colony": ANY,
  "Remnants": ANY,
  "Fruitful Partnership": ANY,
  "Mechanist": { requires: ["Fanatic Materialist", "Materialist"] },
  "Syncretic Evolution": NOT_GESTALT,
  "Tree of Life": GESTALT_ONLY,
  "Resource Consolidation": GESTALT_ONLY,
  "Clone Army": NOT_GESTALT,
  "Life-Seeded": ANY,
  "Post-Apocalyptic": ANY,
  "Calamitous Birth": ANY,
  "Common Ground": { forbids: ["Fanatic Xenophobe", "Xenophobe"] },
  "Hegemon": { forbids: ["Fanatic Egalitarian", "Egalitarian", "Fanatic Xenophobe", "Xenophobe", GESTALT] },
  "Doomsday": ANY,
  "On the Shoulders of Giants": NOT_GESTALT,
  "Scion": { forbids: ["Fanatic Xenophobe", GESTALT] },
  "Shattered Ring": ANY,
  "Void Dwellers": ANY,
  "Necrophage": { forbids: ["Fanatic Egalitarian", "Fanatic Xenophile", "Xenophile"] },
  "Here Be Dragons": ANY,
  "Ocean Paradise": ANY,
  "Imperial Fiefdom": ANY,
  "Progenitor Hive": GESTALT_ONLY,
  "Slingshot to the Stars": ANY,
  "Subterranean": ANY,
  "Teachers of the Shroud": { requires: ["Fanatic Spiritualist", "Spiritualist"] },
  "Knights of the Toxic God": NOT_GESTALT,
  "Overtuned": ANY,
  "Broken Shackles": { forbids: ["Fanatic Authoritarian", "Xenophobe", GESTALT] },
  "Payback": NOT_GESTALT,
  "Fear of the Dark": NOT_GESTALT,
  "Under One Rule": { forbids: ["Fanatic Egalitarian", "Egalitarian", GESTALT] },
  "Riftworld": ANY,
  "Cybernetic Creed": { requires: ["Fanatic Spiritualist", "Spiritualist"] },
  "Synthetic Fertility": { forbids: ["Fanatic Spiritualist", "Spiritualist", GESTALT] },
  "Arc Welders": GESTALT_ONLY,
  "Storm Chasers": ANY,
  "Primal Calling": ANY,
  "Treasure Hunters": ANY,
};
