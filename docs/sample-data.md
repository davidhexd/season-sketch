# Sample data

## The example history

[`examples/rounds-shots.json`](../examples/rounds-shots.json) is written by `tools/gen-example.py` (`python3 tools/gen-example.py --summary`). It's the example to build first: `./season-sketch build examples/rounds-shots.json --open`.

- **The golfer is made up.** "Sam Sample" plays three seasons, 2024 to 2026, with 38, 42 and 41 rounds. The Handicap Index falls from about 18 to 14. It's computed from the rounds as WHS does: the best 8 of the last 20 differentials.
- **The courses are real; the rounds aren't.** Most rounds are at Chambers Bay, the golfer's home course, a public links in Washington. Trips go to TPC Scottsdale, TPC Sawgrass, Edgewood Tahoe and the Old Course at St Andrews. Every score and shot is generated. Each shot is placed on the course's OpenStreetMap geometry, so the holes draw on the real map, but it isn't where anyone's ball went.
- **The cards are approximate.** Pars and lengths come from the map, not the official card. The map's hole lines start at the back tees, so every round is played from them (7,000–7,600 yards). Their ratings and slopes are round, plausible stand-ins, not the published ones.
- **It builds offline.** Each course's map is bundled under `engine/course/<slug>/` (OpenStreetMap, ODbL; see each NOTICE.md). The last round, at Chambers Bay, is set so that its best and worst holes are Nos. 15 and 18, whose elevation, imagery, trees, buildings and water are bundled too. So the 3D holes download nothing.
- **Deterministic:** the script is seeded and reads no clock, so a rerun writes the same file.

Season Sketch isn't affiliated with or endorsed by any of these courses or their owners.

## Test fixtures

The engine's checks and the golden page tests run on two bundled golf.json files. Neither is a command or a demo, and both build offline, because their course map data is bundled under `engine/course/`.

## Pebble Beach: a reconstructed round

[`engine/fixture/pebble-beach.json`](../engine/fixture/pebble-beach.json) is written by `engine/make-pro-fixture.mjs`.

- **Scores:** the public record of the 2000 U.S. Open's final round at Pebble Beach Golf Links, as the champion played it (a bogey-free 67), checked against two published sources. The player isn't named.
- **Shots:** illustrative. The script synthesises them from each hole's score on today's OpenStreetMap geometry, so they aren't where the ball went; a few follow how the round was reported. No shot-tracking data is used.
- **Times:** the tee time (12:45 pm) is approximate, inferred from a press report; the finish (4:35 pm) is as reported.
- **On the page:** a "Real scores · illustrative shots" stamp and a credit line saying the same.
- **The map** is today's course; some greens and bunkers have been rebuilt since 2000.

Season Sketch isn't affiliated with or endorsed by Pebble Beach Company, the USGA or any player.

## Harding Park: an invented golfer

[`engine/fixture/golf.json`](../engine/fixture/golf.json) is written by `engine/make-fixture.mjs`. "Sam Sample" plays a season of invented rounds at TPC Harding Park and three other public courses, and the file carries `"placeholder": true`, so the page shows a "placeholder data" stamp.

Build either one with `season-sketch build engine/fixture/pebble-beach.json --open`.
