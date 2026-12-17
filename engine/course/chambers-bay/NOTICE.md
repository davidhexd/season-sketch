# Example course data: Chambers Bay, University Place, Washington

This folder is the course seed for the example history's home course (`examples/rounds-shots.json`, written by `tools/gen-example.py`). With it, a build of the example draws this course's holes, and renders its last round's two 3D holes (Nos. 15 and 18), without downloading anything. The golfer, scores and shots are made up: each shot is placed on this map by the generator, not where any ball went. The card's pars and lengths are taken from the map, and the back tee's rating and slope are round, plausible numbers, not the published ones.

| File | Source | Licence |
|---|---|---|
| `chambers-bay-osm.json` | © OpenStreetMap contributors (https://www.openstreetmap.org/copyright), API 0.6 map, fetched 2026-12-16; contact, website and note tags removed, coordinates rounded to 6 decimals | Open Database License 1.0 (https://opendatacommons.org/licenses/odbl/1-0/) |
| `chambers-bay-trees.json`, `chambers-bay-buildings.json` | © OpenStreetMap contributors, API 0.6 map, fetched 2026-12-16; buildings kept within 400 m of a hole | Open Database License 1.0 |
| `h15w…-dem.json`, `h18w…-dem.json` | USGS 3D Elevation Program (3DEP) | Public domain (USGS); credit: "Elevation: USGS 3DEP" |
| `naip-h15w…-*.png`, `naip-h18w…-*.png` | USDA National Agriculture Imagery Program, via USGS The National Map | Public domain; credit: "USDA NAIP" |
| `chambers-bay-water.json` | Water polygons and coastline © OpenStreetMap contributors (via the Overpass API), and the USGS National Hydrography Dataset (generalised by the server to about 2 m: NHD refused this area's full geometry) | OSM parts: Open Database License 1.0; NHD parts: public domain (USGS) |
| `species-prior.json` | Counts of GBIF.org occurrence records, filtered to CC0 1.0 and CC BY 4.0 | Credit: GBIF.org and the contributing datasets |

The OpenStreetMap files are extracts of the OpenStreetMap database. If you redistribute them, keep this notice: the data is available under the ODbL, and changed versions must be shared under the ODbL too.

Season Sketch isn't affiliated with or endorsed by Chambers Bay or Pierce County.
