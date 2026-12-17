// The sun's position for a place and time (the standard low-precision solar formulas, as in
// suncalc; good to a fraction of a degree, plenty for light and shadows), to
// light each hole from where the sun really was when it was played.
const rad = Math.PI / 180, dayMs = 864e5, J1970 = 2440588, J2000 = 2451545, e = rad * 23.4397;
const toDays = ms => ms / dayMs - .5 + J1970 - J2000;

export function sunPosition(ms, lat, lon) {
  const d = toDays(ms), lw = rad * -lon, phi = rad * lat;
  const M = rad * (357.5291 + .98560028 * d);
  const C = rad * (1.9148 * Math.sin(M) + .02 * Math.sin(2 * M) + .0003 * Math.sin(3 * M));
  const L = M + C + rad * 102.9372 + Math.PI;
  const dec = Math.asin(Math.sin(L) * Math.sin(e)), ra = Math.atan2(Math.sin(L) * Math.cos(e), Math.cos(L));
  const H = rad * (280.16 + 360.9856235 * d) - lw - ra;
  // azimuth measured from south, positive toward west; altitude above the horizon
  const azimuth = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
  const altitude = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  return { azimuth, altitude };
}

// The direction toward the sun in the hole's scene frame (x east, y up, z south), with the
// altitude held to at least `minAlt` degrees so dusk rounds still read (and never light from below).
export function sunVector(ms, lat, lon, minAlt = 10) {
  const { azimuth, altitude } = sunPosition(ms, lat, lon), alt = Math.max(altitude, minAlt * rad);
  const v = [-Math.sin(azimuth) * Math.cos(alt), Math.sin(alt), Math.cos(azimuth) * Math.cos(alt)];
  const compass = ((azimuth / rad + 180) % 360 + 360) % 360;   // degrees from north, clockwise
  return { v: v.map(x => +x.toFixed(4)), altitude: +(altitude / rad).toFixed(1), compass: +compass.toFixed(0) };
}

// When the hole was played: the round's span split evenly across the holes played, assuming
// they were played in order from No. 1 (a shotgun or back-nine start would shift it).
export function holeTime(round, n) {
  const a = Date.parse(round.start), b = Date.parse(round.end || round.start), k = round.holes?.length || 18;
  return a + (b - a) * (Math.min(n, k) - .5) / k;
}

// The sun's apparent elevation in degrees (true altitude plus atmospheric refraction, NOAA's
// formula, as its solar calculator reports it). The Earliest tee tile ("accurate
// to reflect the height of the sun at the tee time"); within a few tenths of a degree of NOAA's.
export function elevation(ms, lat, lon) {
  const e = sunPosition(ms, lat, lon).altitude / rad, t = Math.tan(e * rad);
  const r = e > 85 ? 0 : e > 5 ? 58.1 / t - .07 / t ** 3 + .000086 / t ** 5 : e > -.575 ? 1735 + e * (-518.2 + e * (103.4 + e * (-12.79 + e * .711))) : -20.774 / t;
  return e + r / 3600;
}
