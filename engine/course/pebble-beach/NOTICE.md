# Demo course data: Pebble Beach Golf Links, Pebble Beach, California

This folder is the Pebble Beach sample fixture's read-only course seed. With it, a build of the sample fixture can render the round's two 3D holes (Nos. 14 and 18) without downloading anything.

The demo round is a reconstruction. Its hole scores are the public record of the 2000 U.S. Open's final round, played by the champion, who isn't named. They were checked against Wikipedia's "2000 U.S. Open (golf)" final-round table and ESPN's game story of 18 June 2000. The shot positions are synthesised by `engine/make-pro-fixture.mjs` on this OpenStreetMap geometry. They are illustrative, not tracked, and the page says so, without the putt count it writes by the green on other rounds. The tee time (12:45 pm PDT) is approximate, inferred from a press report; the finish (4:35 pm) is as reported. The map shows today's course, which has changed since 2000: several greens and bunkers were rebuilt for 2019. The card carries the 2000 setup (par 71, 6,846 yards; No. 2 was a par 4).

| File | Source | Licence |
|---|---|---|
| `pebble-beach-osm.json`, `pebble-beach-trees.json`, `pebble-beach-buildings.json` | © OpenStreetMap contributors (https://www.openstreetmap.org/copyright) | Open Database License 1.0 (https://opendatacommons.org/licenses/odbl/1-0/) |
| `h14w…-dem.json`, `h18w…-dem.json` | USGS 3D Elevation Program (3DEP) | Public domain (USGS); credit: "Elevation: USGS 3DEP" |
| `naip-h14w…-*.png`, `naip-h18w…-*.png` | USDA National Agriculture Imagery Program, via USGS The National Map | Public domain; credit: "USDA NAIP" |
| `pebble-beach-water.json` | Water polygons and coastline © OpenStreetMap contributors (via the Overpass API), and the USGS National Hydrography Dataset | OSM parts: Open Database License 1.0; NHD parts: public domain (USGS) |
| `species-prior.json` | Counts of GBIF.org occurrence records, filtered to CC0 1.0 and CC BY 4.0 | Credit: GBIF.org and the contributing datasets |

The OpenStreetMap files are extracts of the OpenStreetMap database. If you redistribute them, keep this notice: the data is available under the ODbL, and changed versions must be shared under the ODbL too.

Season Sketch isn't affiliated with or endorsed by Pebble Beach Company, the USGA or any player.
