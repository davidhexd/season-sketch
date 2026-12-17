// The Chrome settings that change what the course-renderer's pictures look like, in one place:
// the browser flags every render runs under, and how the score-on-map card is captured. They are
// not code (deps.json), so they go into the hole and card keys instead (key.mjs RENDER_ENV): a
// change here re-renders, as a change to the output code does. render.mjs uses exactly these.
// Not hashed: the Chrome, SwiftShader, encoder and Node builds themselves (the environment).
export const CHROME_FLAGS = ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--force-color-profile=srgb'];
export const CARD_SHOT = { width: 1200, height: 630, deviceScaleFactor: 1, mobile: false, colorScheme: 'light', format: 'jpeg', quality: 88 };
export const RENDER_ENV = { chrome: CHROME_FLAGS, card: CARD_SHOT };
