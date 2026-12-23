# Stellaris Lottery: web version

A small website for the lottery. Sign in with Discord, open a session, share the invite link, and set
the dates when the lots are drawn and revealed. Every player sees only their own lot, and the host
never sees anyone else's.

It runs on Cloudflare Workers with a D1 database.

## How it works

- **Everyone signs in with Discord.** The site asks only for the `identify` scope: Discord id, name and
  avatar. The login is a random token in an HttpOnly cookie, kept for 30 days; the database stores only
  its hash. The cookie belongs to `scanlake.rocks` (`LOGIN_COOKIE_DOMAIN` in `wrangler.jsonc`), so it
  works on both addresses below; every other site under that domain receives it too.
- **Opening sessions:** one Discord account can host at most **10 open sessions**, meaning sessions that
  still take sign-ups: not drawn yet, or waiting for their leftover draw. Once a session's last draw has
  run, or the host deletes it, it no longer counts. Change the number with `MAX_OPEN_SESSIONS` in
  `wrangler.jsonc`.
- **Joining:** the invite link is `/s/<id>`. Each Discord account gets one seat per session. The host
  joins like anyone else if they want to play too. The session page shows a space station with one
  ship per player. While people can still join or lock in, the page looks for changes every 15 seconds
  it's on screen: newcomers' ships fly in, and locked-in players' ships fill in.
- **Co-op:** everyone who joined finds a second, secret link on the session page, `/s/<id>/coop/<token>`,
  to invite up to three partners (`MAX_PARTNERS` in `src/coop.ts`). They all run one empire: partners share
  the player's seat, ship and lot, take no seat of their own, and any of them can lock in for everyone.
  The link works at any time, also after the draws, until the empire is full. Someone who already joined
  for themselves can switch as long as they have no lot yet; they give up their own seat. A partner can
  leave, and the player or the host can remove one; the player keeps the empire. Removing a partner
  replaces the link, so the old one stops working. If the player leaves or the host forfeits their lot,
  the partners are out too. The host never sees the co-op links.
- **The draw:** the first request after the draw date runs the lottery, so no cron job is needed. From the
  reveal date on, each player sees their ethic options and origins on the session page. The host can
  also draw or reveal early.
- **Picking:** each player picks one ethic option and one origin that works with it, then locks in.
  Locking in is final. The rest of their lot goes back into the pool. Until then they keep everything.
  Nobody, not even the host, sees what anyone picked; the roster only shows who has locked in.
- **The leftover draw** (optional, per session): sign-ups stay open after the first draw until the
  leftover date. Then everyone who joined late gets a lot dealt from the pool: options and origins
  nobody was dealt, the unpicked rest of locked-in lots, and forfeited lots. Players who haven't locked
  in keep their whole lot. Without a leftover date, sign-ups close at the first draw.
- **The host** can change the dates and settings until the draw, delete the session, and remove players.
  After the draw, removing a player forfeits their lot: they leave the game and the whole lot goes back
  into the pool. Players can't leave once they have a lot. After the reveal the host sees who has opened
  their lot, never what's in it.

Whoever has access to the Cloudflare account can still read every lot in the database.

## Two looks, one site

The same Worker and database answer at two addresses. <https://stellaris.scanlake.rocks> is the green
terminal; <https://stellarris.scanlake.rocks> (double R, like the logo) is the loud blue **StellaRRis**
theme. Sessions, players and invite links work on both: change the address of any page to switch.

`public/theme.js` picks the look from the address before the page paints. The blue theme is
`public/rr.css` (every rule under `html.rr`) plus `public/rr.js`, which app.js loads only on that
address: the RR logo rebuilt in SVG with a turning gear, a canvas of rays, stars and big gears behind
the page, sparks, shockwaves and lightning in front of it, a gear that follows the mouse, cards that
lean towards it, buttons that pull towards it and headings whose letters dodge it. Everything turns
faster the more you move the mouse. Up up down down left right left right B A. Reduced motion keeps
the look and stops the motion; on touch screens the hover tricks are off.

The login is shared too: signing in or out on one address does it on both. Logins from before the
shared cookie move over the first time the site is opened on the address they were made on.
Locally there's only one address: add `?theme=rr` to a URL to switch the tab to the blue theme,
`?theme=green` to switch back.

The lottery is the one in `../Stellaris_lottery`, ported to TypeScript in `src/lottery.ts`, with the game
data in `src/data.ts`. Differences from the Python script:

- **Origin rules are explicit.** `names.py` gave each origin a list of allowed ethics and accepted an
  origin if *any* ethic of the option was allowed. That made exclusions ineffective: Hegemon could go
  to an Egalitarian empire because its Militarist ethic was allowed. `data.ts` now says what an origin
  `requires` (at least one of) and `forbids` (none of). The lists come from your slices, including
  Broken Shackles, which `names.py` lets go to Fanatic Xenophobes. The origins from BioGenesis through
  Willpower, and the free Hard Reset, aren't in `names.py`; their rules come from the game files of
  version 4.6.1. Machine versions of an origin, such as Voidforged for Void Dwellers, count as that origin.
- **Origins are shuffled before dealing.** The script dealt them in a fixed order, so the same origins
  always ended up in the same hand.
- **Origins fit any of the player's options, not just option 1.** Each player first gets one origin for
  every option that has none yet (if the pool still has one that fits), so every option can be picked
  with an origin. The rest go one at a time to the player with the fewest origins among those who can
  use them. Each origin shows which options it fits. If an option ends up with no fitting origin, it can't be picked.
- **Gestalt slots are a range.** The host sets the fewest and most, for example 0 to 4. The draw picks a
  number in between at random, and each Gestalt option goes to a different player as their first option.
  Set both to the same number for an exact count; 0 to 1 is the script's coin flip and the default.
  Gestalt options nobody was dealt, or that were handed back, go to late joiners in the leftover draw.
- **The host chooses what's drafted.** Under Lottery settings, each single ethic can be switched off,
  fanatic and regular separately; a combination is drafted only if all its ethics are on. For example,
  only Militarist, Fanatic Militarist, Egalitarian and Xenophobe leaves three vanilla combinations
  (Militarist + Egalitarian + Xenophobe, Fanatic Militarist + Egalitarian, Fanatic Militarist +
  Xenophobe), so room for three players with one option each. The form counts the combinations and the
  player limit while you pick. Origins can be left out the same way. Players see the choices under
  "What's in the draft" on the session page.
- Other per-session settings: ruleset (vanilla or Stellaris Evolved) and ethic options per player.

## Code

| File | What's in it |
|------|--------------|
| `src/index.ts` | API routes, the 10-session limit, both draws, lock-ins and forfeits |
| `src/auth.ts` | Discord sign-in, login cookie |
| `src/coop.ts` | who may become a partner through a co-op link, and how many |
| `src/lottery.ts`, `src/data.ts` | the lottery and the game data |
| `public/` | the single page front end; `theme.js`, `rr.css`, `rr.js` and `rr-*.svg` are the blue theme |
| `migrations/` | D1 schema |
| `scripts/fake-discord.mjs` | a stand-in for Discord, for local development |

## Run it locally

```sh
cd web
npm install
cp .dev.vars.example .dev.vars   # uses the fake Discord by default
npm run db:migrate:local         # creates the tables in the local D1 database
npm run fake-discord             # in a second terminal: fake Discord on http://localhost:8788
npm run dev                      # http://localhost:8787
```

The fake Discord asks which name to sign in as, so you can try the site as several players. To use
your real Discord app locally instead, follow the comments in `.dev.vars.example`.

`npm test` runs the unit tests, and `npm run check` type-checks the Worker.

## Deploy to Cloudflare

This copy runs at <https://stellaris.scanlake.rocks> and, in the blue theme, <https://stellarris.scanlake.rocks>,
both set in `routes` in `wrangler.jsonc`. After changes, run `npm run deploy`: it applies new migrations
to the remote database, then deploys. Both addresses need their redirect in the Discord application
(`https://stellaris.scanlake.rocks/api/auth/callback` and `https://stellarris.scanlake.rocks/api/auth/callback`).

To set it up from scratch, for example on another Cloudflare account:

1. **Create the database:**
   ```sh
   cd web
   npx wrangler login
   npx wrangler d1 create stellaris-lottery     # put the printed database_id into wrangler.jsonc
   npx wrangler d1 migrations apply stellaris-lottery --remote
   ```
2. **Pick the address.** Put a hostname on one of your Cloudflare domains into `routes` in
   `wrangler.jsonc`; the deploy creates its DNS record. Without a domain, remove `routes` and set
   `workers_dev` to `true`: the site then runs at `https://stellaris-lottery.<your-subdomain>.workers.dev`
   (your workers.dev subdomain is shown under Workers & Pages in the Cloudflare dashboard).
3. **Create a Discord application** at <https://discord.com/developers/applications>. Under **OAuth2**,
   add the redirect `https://<your address>/api/auth/callback`, then copy the Client ID and Client
   Secret. The redirect must match the address people use exactly.
4. **First deploy.** Wrangler won't create a new Worker without its required secrets, so pass them once
   from a file and delete the file afterwards:
   ```sh
   # .secrets.env holds two lines: DISCORD_CLIENT_ID=... and DISCORD_CLIENT_SECRET=...
   npx wrangler deploy --secrets-file .secrets.env
   ```
   Change them later with `npx wrangler secret put DISCORD_CLIENT_SECRET`.
