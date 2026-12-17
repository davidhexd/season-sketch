# Third-party software, fonts and data

Our own code is MIT ([LICENSE](LICENSE)). Season Sketch also uses or ships the following.

## Shipped in this repository

| What | Where | Licence |
|---|---|---|
| Kalam font (Indian Type Foundry) | `engine/fonts/Kalam-Regular.ttf`, `engine/fonts/Kalam-Bold.ttf` | SIL Open Font License 1.1 (`engine/fonts/OFL-Kalam.txt`) |
| EMS Tech single-stroke glyphs (Sheldon B. Michaels, derived from Architects Daughter) | `engine/src/ems-glyphs.js` | SIL Open Font License 1.1 |
| Sample course data for Pebble Beach Golf Links | `engine/course/pebble-beach/` | OpenStreetMap data under the ODbL; USGS 3DEP, NHD and USDA NAIP public domain; a GBIF summary. See its [NOTICE](engine/course/pebble-beach/NOTICE.md). |
| Sample course data for TPC Harding Park | `engine/course/harding-park/` | OpenStreetMap data under the ODbL; USGS 3DEP, NHD and USDA NAIP public domain; a GBIF summary. See its [NOTICE](engine/course/harding-park/NOTICE.md). |
| Course data for the example history's home course, Chambers Bay | `engine/course/chambers-bay/` | OpenStreetMap data under the ODbL; USGS 3DEP, NHD and USDA NAIP public domain; a GBIF summary. See its [NOTICE](engine/course/chambers-bay/NOTICE.md). |
| Course maps for the example history's trips: Edgewood Tahoe, TPC Scottsdale, TPC Sawgrass, the Old Course at St Andrews | `engine/course/edgewood-tahoe/`, `tpc-scottsdale/`, `tpc-sawgrass/`, `st-andrews-old/` | OpenStreetMap data under the ODbL. See each folder's NOTICE.md. |

## Data tables adapted from other projects

| What | Where | Licence |
|---|---|---|
| Arccos club-type codes and names (`CLUB_TYPE_NAMES`), from arccos-api 0.7.0 by Paul Frederiksen (PyPI `arccos-api`, `arccos/resources/clubs.py`), short names spelled out | `season_sketch/providers/arccos/mapper.py` (`CLUB_TYPES`) | MIT, © 2026 Paul Frederiksen |

## Shipped inside every built page

Bundled from npm at build time; their texts are written to `licenses.txt` beside the page:

- three.js (MIT).
- The two fonts above (OFL 1.1), subset to the characters the page uses.
- GitHub's mark (Octicons `mark-github`, MIT, © GitHub Inc.; `engine/assets/LICENSE-octicons.txt`), only on a page with `repoLink` set, as the link to the repository. It is used unmodified, as GitHub's logo guidelines ask; GitHub is a trademark of GitHub, Inc., and Season Sketch is not affiliated with or endorsed by GitHub.

## Installed at build time (not shipped in the repository or the page)

| Package | Licence |
|---|---|
| three, ajv, ajv-formats, esbuild, pngjs, roughjs | MIT |
| subset-font | BSD-3-Clause |
| python-garminconnect (`garminconnect`, optional, for the unofficial Garmin provider) | MIT |
| jsonschema (optional, pinned in the Garmin provider's requirements) | MIT |
| Its dependencies (installed by pip) | MIT, Apache-2.0, BSD-3-Clause, MPL-2.0 |

## Data fetched when you build

Each build fetches public data for the courses it renders in 3D, and the page credits it in its footer:

- **OpenStreetMap** (© OpenStreetMap contributors, ODbL 1.0): course geometry, water, trees and buildings (the OSM API, and the Overpass API for water). A rendered page is a Produced Work and carries the attribution. https://www.openstreetmap.org/copyright
- **USGS 3DEP** elevation: public domain; credited "Elevation: USGS 3DEP".
- **USDA NAIP** imagery (via USGS The National Map): public domain; credited "Imagery: USDA NAIP".
- **USGS National Hydrography Dataset** (NHD, via The National Map): public domain; mapped lakes, rivers and sea for the land-cover water (US courses only). The page doesn't credit it separately: public domain needs no credit.
- **GBIF.org** occurrence records, filtered to CC0 1.0 and CC BY 4.0, reduced to a species-frequency summary per course; credited "Tree species: GBIF.org".

## Trademarks

Garmin, Garmin Connect, Garmin Golf, The Grint, Arccos, 18Birdies, GHIN and USGA are trademarks of their owners. They're named here only to say what can or can't be imported. Season Sketch is not affiliated with or endorsed by any of them.
