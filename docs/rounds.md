# rounds.json

Your rounds, one file, one golfer. Its format is the JSON Schema [schema/rounds.schema.json](../schema/rounds.schema.json) (format 2). Every field there has a description, and the tables below are generated from it.

`./season-sketch build rounds.json` checks the file before it builds anything. Every problem in the file is reported at once, each with its [JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901) path and its rule, for example:

```
/rounds/0/holes/3/strokes: expected a whole number, got "five" [type]
```

Errors block the build. Warnings and skipped rounds don't; the build lists them and carries on.

**Examples:**
- [examples/rounds.json](../examples/rounds.json): the shortest file, scores only.
- [examples/rounds.example.json](../examples/rounds.example.json): a format-1 file with more fields.
- [examples/rounds-scores.json](../examples/rounds-scores.json): scores only from two apps, a back nine, a picked-up hole, a date-only round, and a full 18 last (the round the page features).
- [examples/rounds-shots.json](../examples/rounds-shots.json): three made-up seasons (2024–2026, 121 rounds) of a fictional golfer on five real courses, with every shot, putts, penalty drops, pins, tee ratings, local times with their time zones, and metres. It's written by `tools/gen-example.py` ([sample-data.md](sample-data.md)).

## Format 2

- **Every format-1 file is a valid format-2 file.** The only relaxations:
  - `start` may be a date only;
  - a round may list fewer than 9 holes;
  - a shot's `kind` is optional.
- **Strict:** an unknown field is an error at every level. Keys starting with `_` are ignored: put anything useful you couldn't map there (`_sand_save`, `_raw`). `$schema` is allowed too.
- **Versioned:** `"format": 2` is optional, and any other number is refused.
- **One golfer per file:** keep only your own scores from a group scorecard.
- **Gross strokes per hole**, penalties included. A picked-up hole is `"picked_up": true` with no `strokes`; `false` is the same as leaving it out.
- **Units:**
  - coordinates are `[latitude, longitude]` in decimal degrees (not Garmin semicircles, not `[lon, lat]`);
  - lengths name their unit: `yards` or `meters` on a hole, `distance_m` on a shot, `distance_km` on a round.
- **Times:** a date and time with a UTC offset, or a date only.
  - With a UTC time (`Z`), give `time_zone` (an IANA name such as `America/Los_Angeles`) so the local date and tee time come out right.
  - A date-only round is drawn at 12:00 local, marked `timeUnknown`: the page shows its date without a tee time, and the Earliest tee leaves it out.
- **Ids:** give each round a stable `id`, `"<provider>:<the app's id>"`, and its `provider` (`garmin`, `arccos`, `golfpad`, …). The page credits the provider.

## Rules beyond the schema

`build` applies these after the schema, and names them in its output.

1. **R1.** Hole numbers are unique within a round. An unnumbered hole is one more than the hole before (the first: 1), so a back nine gives `"number": 10` on its first hole only.
2. **R2.** Every hole a round is drawn with has a par, on the hole or in its course's `holes` (from any round at that course).
   - A round that lists only holes 1–9 is drawn as holes 1–9.
   - Any other round is drawn as holes 1–18: a back nine (10–18), or 12 holes, needs the pars of the holes it doesn't list. Give them in `course.holes`.
3. **R3.** Every course has a `location` on at least one of its rounds, or shots to take one from.
4. **R4** (warning). Shot points more than 2.5 km from the course are left out.
5. **R5.**
   - `strokes` is at least `putts` plus penalty strokes (an error).
   - With shots, `strokes` should equal the shots plus penalty strokes (a warning).
6. **R6.** At most 400 shots a round, 5 MB a file and 2,000 rounds.
7. **R7.**
   - Dates are from 1990 to tomorrow.
   - `time_zone` must be a known IANA zone.
   - A UTC `start` without `time_zone` uses the UTC date (a warning).
8. **R8.**
   - Coordinates are degrees. Out of range is a schema error, which is what raw Garmin semicircles hit.
   - A shot whose `[lon, lat]` reading lies nearer the course than its `[lat, lon]` reading is probably swapped (a warning).
9. **R9.** Rounds that won't be drawn aren't errors. They're listed as skipped, with the reason:
   - the status isn't `complete`;
   - the round finished less than 2 hours ago;
   - fewer than half its holes are scored. A front or back nine counts as 9 holes.

## What the page uses

- **Scorecard, tiles and the year:** scores, putts, penalties, pars, yards (or metres), stroke index, `distance_km`, `clubs` (or the clubs on shots), and shots' `distance_m` (the longest drive: tee shots on par 4s and 5s).
- **Handicap chart:** the top-level `handicap`, or each round's `handicap.index`.
- **3D holes:** shots with `frm` and `to` on a course mapped in OpenStreetMap, in the US.
- **A shot without `kind`:** the first is a tee shot, the hole's last `putts` shots are putts, and the rest are approaches.
- **Distance × putts tile:** a hole's measured `pin` (`source` `measured`) and its first putt shot's `frm` (after another shot) give its first-putt distance. A year with too few distances (under a quarter of its putted holes) shows the shares of holes with 1, 2 and 3+ putts from the putt counts instead.
- **Checked and kept, but not drawn yet:** `fairway`, `gir`, `pin`, `lie_before`, `time`, `tee.par`, `tee.gender`, `course_handicap` and `differential`.
- **Rounds:** a round that lists only holes 1–9 is a 9-hole round. Any other round is drawn as 18 holes, with the holes it doesn't list unscored. The course's card merges the pars, lengths and stroke indexes from every round there.

## Page settings

`site` and `out` can sit in rounds.json:
- `site`: `title` (`{first}` is the player's first name), `url`, `licensesHeader`, `roundsCredit`, `favicon`, `repoLink` (`{"url", "label"}`: a centred "Made with Season Sketch" colophon with GitHub's mark under the footer's credits, linking to a repository such as this one; `label` is its tooltip and completes its accessible name "Made with …", default "Season Sketch on GitHub"; none when unset); see [engine/site.example.json](../engine/site.example.json);
- `out`: the output folder.

`build --config FILE` can hold `player`, `site` and `out` instead, and wins over the same keys here. So does a `season-sketch.json` left in the folder from 0.1.0-rc.6, and the build prints a note when it does.

## Fields

<!-- schema-tables -->
_Generated from [schema/rounds.schema.json](../schema/rounds.schema.json) by `tools/schema-docs.py`; edit the schema, not these tables._

### Top level

| Field | Type | Required | Meaning |
|---|---|---|---|
| `format` | `1`, `2` | no | Optional. The rounds.json format this file was written for. Leave it out or give 2. A reader refuses a number it does not know. |
| `generator` | object | no | Optional. What wrote this file, for troubleshooting. Never shown on the page. |
| `player` | object | no | Optional. The one golfer these rounds belong to. A file never holds other players' scores. |
| `handicap` | object | no | Optional. The golfer's Handicap Index (WHS). Without it the page leaves out the Index column and chart. |
| `site` | object | no | Page settings (docs/rounds.md). |
| `out` | text | no | The output folder. |
| `rounds` | list of object | yes | The rounds, in any order. (1–2000 entries) |

### A round (`rounds[]`)

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | text | no | Stable id, "&lt;provider&gt;:&lt;the app's round id&gt;". Rounds are matched by id, so keep it the same on every export. Default: made from the date and course. (≤ 80 characters) |
| `provider` | text | no | The app the round came from, lower case. (default `"manual"`) |
| `device` | text | no | Optional device or sensor, for attribution. (≤ 60 characters) |
| `start` | date or date-time | yes | When the round started (tee time). Required. |
| `end` | date or date-time | no | Optional. When it finished. Rounds that finished less than 2 hours ago are skipped (still in progress). |
| `time_zone` | text | no | Optional IANA time zone of the course. Needed only when start is in UTC (Z). |
| `status` | `"complete"`, `"incomplete"`, `"in_progress"`, `"simulator"` | no | Only complete rounds are drawn. Use simulator for indoor or simulator rounds, incomplete for rounds the app marks abandoned. (default `"complete"`) |
| `course` | text or object | yes | The course: an object, or just its name once another round at the same course gives its location. |
| `location` | [lat, lon] | no | Optional. The course's location, when course is just a name. |
| `tee` | object | no | Format 2. Optional. The tee played, with its WHS ratings when the app has them. Give the ratings for the holes played (9-hole ratings for a 9-hole round). Leave rating and slope out when the app shows 0 or nothing. |
| `handicap` | object | no | Optional, from the app or the handicap service. Never compute these yourself. |
| `holes` | list of object | yes | The holes in play order. Usually 9 or 18. List the holes the round covered; a hole you have no score for leaves out strokes. Format 2: fewer holes are allowed and the rest count as unscored (a 9-hole round is holes 1-9 or 10-18). A round needs at least half its holes scored to be drawn. (1–18 entries) |
| `distance_km` | number | no | Optional. Distance walked, in km. (0–30) |
| `clubs` | object | no | Optional. Full swings per club (putts excluded), club name to count. Use the club names listed for shots.club. |

### A course (`round.course`, as an object)

| Field | Type | Required | Meaning |
|---|---|---|---|
| `name` | text | yes | Course name as the app gives it. The same name joins rounds into one course. (≤ 60 characters) |
| `short` | text | no | Optional. Name as written on the card (default drops words like "Golf Club"). (≤ 30 characters) |
| `location` | [lat, lon] | no | The course's location (clubhouse or first tee). Needed on at least one round per course. |
| `provider_course_id` | text | no | Optional. The app's course id, for matching. (≤ 60 characters) |
| `tees` | text | no | Format 1: the tee's name. In format 2 give tee.name on the round instead. (≤ 30 characters) |
| `holes` | list of object | no | Optional. The course's card, 9 or 18 holes. Without it, pars come from the round's holes. (9–18 entries) |

### A course hole (`course.holes[]`)

| Field | Type | Required | Meaning |
|---|---|---|---|
| `number` | whole number | no | Default: position in the list plus one. (1–18) |
| `par` | whole number | yes |  (3–6) |
| `yards` | whole number | no | Hole length in yards from the tee played. Give yards or meters, not both. (30–800) |
| `meters` | whole number | no | Format 2. Hole length in metres. Give yards or meters, not both. (30–750) |
| `stroke_index` | whole number | no | Stroke Index (WHS; GHIN calls it allocation, many apps call it handicap): 1 is the hardest hole. (1–18) |

### The tee played (`round.tee`, format 2)

| Field | Type | Required | Meaning |
|---|---|---|---|
| `name` | text | yes |  (≤ 30 characters) |
| `rating` | number | no | Course Rating (WHS). (25–85) |
| `slope` | whole number | no | Slope Rating (WHS). (55–155) |
| `par` | whole number | no | Par for the holes the ratings cover. (27–80) |
| `gender` | `"men"`, `"women"` | no | Which ratings these are, when the tee has both. |

### A hole (`round.holes[]`)

| Field | Type | Required | Meaning |
|---|---|---|---|
| `number` | whole number | no | Default: one more than the hole before (the first: 1). Give it on the first hole of a back nine (10). Each number once. (1–18) |
| `par` | whole number | no | Required unless course.holes gives it. (3–6) |
| `stroke_index` | whole number | no | Format 2 convenience: the same as course.holes[].stroke_index. (1–18) |
| `yards` | whole number | no | Format 2 convenience: the same as course.holes[].yards. (30–800) |
| `meters` | whole number | no | Format 2 convenience: the same as course.holes[].meters. (30–750) |
| `strokes` | whole number | no | Gross strokes on the hole, penalty strokes included. Leave out when not scored. (1–20) |
| `picked_up` | true/false | no | Format 2. true: the ball was picked up (no score, e.g. Stableford or an X on the card); leave strokes out. false is the same as leaving it out. |
| `putts` | whole number | no |  (0–10) |
| `penalties` | whole number | no | Penalty strokes on the hole. (0–10) |
| `fairway` | `"hit"`, `"left"`, `"right"`, `"short"`, `"long"`, `"na"` | no | Tee shot result on a par 4 or 5; na on a par 3. Leave out when unknown. |
| `gir` | true/false | no | Green in regulation. |
| `pin` | object | no | Where the hole was cut. |
| `shots` | list of object | no | Optional, every stroke played (putts included, penalty strokes not), for 3D holes and the clubs and drive tiles. (0–30 entries) |
| `penalty_list` | list of object | no | Optional detail behind penalties. (0–10 entries) |

### A shot (`hole.shots[]`)

| Field | Type | Required | Meaning |
|---|---|---|---|
| `n` | whole number | yes | Order on the hole, from 1. (1–30) |
| `kind` | `"tee"`, `"approach"`, `"layup"`, `"punch"`, `"chip"`, `"bunker"`, `"putt"` | no | Format 2: optional; when left out it is inferred (the first shot tee, the hole's last `putts` shots putt, the rest approach). |
| `club` | text | no | Use: Driver, 2-5 Wood ("3 Wood"), 2-6 Hybrid ("4 Hybrid"), 1-9 Iron ("7 Iron"), Pitching Wedge, Gap Wedge, Sand Wedge, Lob Wedge, "&lt;loft&gt; Wedge" ("56 Wedge"), Putter. Leave out when unknown. (≤ 20 characters) |
| `frm` | [lat, lon] | no | Where the shot was hit from. (frm, not from.) |
| `to` | [lat, lon] | no | Where the ball finished. |
| `distance_m` | number | no | Format 2. Shot length in metres, for apps without positions. (0–500) |
| `lie_before` | `"tee"`, `"fairway"`, `"rough"`, `"bunker"`, `"trees"`, `"water"`, `"fringe"`, `"green"`, `"hole"`, `"unknown"` | no | Format 2. Lie the shot was hit from. |
| `lie_after` | `"tee"`, `"fairway"`, `"rough"`, `"bunker"`, `"trees"`, `"water"`, `"fringe"`, `"green"`, `"hole"`, `"unknown"` | no | Lie the ball finished in. |
| `time` | date or date-time | no | Format 2. When the shot was hit. |
| `auto` | true/false | no | Detected by a device rather than entered. |

### A penalty (`hole.penalty_list[]`)

| Field | Type | Required | Meaning |
|---|---|---|---|
| `strokes` | whole number | no |  (1–2; default `1`) |
| `kind` | `"water"`, `"ob"`, `"unplayable"`, `"lost"`, `"other"` | no | ob: out of bounds. Lateral and red/yellow penalty areas are water. (default `"other"`) |
| `frm` | [lat, lon] | no | Where the ball was when the penalty arose. |
| `drop` | [lat, lon] | no | Where the next shot was played from. |
| `after_shot` | whole number | no | The shot (n) the penalty follows. (1–30) |
<!-- /schema-tables -->
