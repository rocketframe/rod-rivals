# Rod Rivals

Foosball come alive, seven a side. Every figure on the table is one person or one computer player. You run one figure,
and like a figure on a rod you can only reach your own patch of the table. Pass, shoot (hold to charge),
tackle, and dive if you're in goal. First team to the goal target (3, 5, 7 or 10) wins.

- **Single player and same-device play:** open the page. Up to 4 people on one computer (two on the keyboard,
  plus gamepads), with the computer playing every other figure. Touch controls on phones and tablets.
- **Online:** through the Rocketframe Hub. The hub opens the game with `#hub=...`; only the hubs listed in
  `HUB_ORIGINS` in `js/main.js` (production, staging, and localhost for development) are accepted.
  Without that link the game makes no network calls of its own and looks exactly the same.

Live: https://rocketframe-rod-rivals.pages.dev · Manifest: https://rocketframe-rod-rivals.pages.dev/hub-game.json

## How online play works

`hub-game.json` picks the hub's **relay** engine. The room's host runs the match in their browser (the same
simulation as single player, `js/sim.js`) and sends snapshots about 20 times a second. Everyone else sends their
stick and buttons to the host and draws the snapshots, slightly delayed and blended so movement stays smooth
(`js/net.js`). Every 3 seconds, and on every goal, the host saves the match as the room's shared state, so:

- a player who reloads or comes back from the hub picks up where the match is; while they are away the
  computer runs their figure;
- if the host quits or stays away longer than `reconnectGraceMs`, the hub makes someone else host and their
  browser carries on from the last snapshot.

Player options in the hub lobby: team (Amber, Teal or any) and position (keeper, defence, midfield, attack or
anywhere). Room options: goals to win, how many computer players (up to 13) and their level. Results: everyone on
the winning team is 1st, everyone else 2nd; the leaderboard score is the team's goal difference. The host reports
the result (`"results": "host"`), because the host's browser decides the match anyway.

## Develop

```sh
python3 -m http.server 8000     # then open http://localhost:8000
npm test                        # simulation and manifest checks (Node 22)
```

To try online play locally, run the hub (`npm run dev` in rocketframe/game-hub), add
`http://127.0.0.1:8000/hub-game.json` on its `/admin.html`, and play from `http://127.0.0.1:8787`.

## Deploy

- Every pull request deploys to the multiplayer preview, https://multiplayer.rod-rivals-preview.pages.dev
  (add its `hub-game.json` on the staging hub's admin page to try it there).
- Every merge to `main` deploys the live site.

Both need the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

## Files

- `index.html`: page, HUD and menus
- `js/sim.js`: the match (rules, physics, computer players); no DOM
- `js/render.js`: the 3D table (Three.js r160, vendored in `vendor/`)
- `js/input.js`, `js/audio.js`: controllers and synthesised sound
- `js/net.js`: online play, loaded only from an allowed hub
- `fonts/`: Barlow Condensed and Inter (SIL Open Font License)
