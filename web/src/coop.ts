// Co-op: who may become a partner through a player's co-op link.

/** Most partners one player can have, so an empire has at most one player more than this. */
export const MAX_PARTNERS = 3;

/** The parts of a player's seat that matter for co-op. */
export interface Seat {
  user_id: string;
  lot: string | null;
  partners: readonly { user_id: string }[];
}

/**
 * What a co-op link means for the person who opened it:
 *   open          they can become a partner
 *   switch        they can, but give up their own seat, which has no lot yet
 *   own-link      it's their own link
 *   joined        they already are this player's partner
 *   full          the player has all the partners they can have
 *   elsewhere     they are another player's partner
 *   has-partner   they have a seat with partners of their own
 *   has-lot       they already hold a lot
 */
export type CoopState = "open" | "switch" | "own-link" | "joined" | "full" | "elsewhere" | "has-partner" | "has-lot";

const hasPartner = (seat: Seat, userId: string) => seat.partners.some((p) => p.user_id === userId);

/** `userId` is null for someone who hasn't signed in: they only learn whether there's room. */
export function coopState(seats: readonly Seat[], captain: Seat, userId: string | null): CoopState {
  if (userId !== null) {
    if (captain.user_id === userId) return "own-link";
    if (hasPartner(captain, userId)) return "joined";
  }
  if (captain.partners.length >= MAX_PARTNERS) return "full";
  if (userId === null) return "open";
  if (seats.some((s) => hasPartner(s, userId))) return "elsewhere";
  const own = seats.find((s) => s.user_id === userId);
  if (!own) return "open";
  if (own.lot !== null) return "has-lot";
  return own.partners.length > 0 ? "has-partner" : "switch";
}
