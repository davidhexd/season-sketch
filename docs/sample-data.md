# Sample data (test fixtures)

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
