# Provider prompt assets

Read `providers.json` as UTF-8. Version 4 lists the ordered sourcing choices in `providers`. Each entry has a stable `id`, a display `label`, an `intro` (the first line), `library` (which open-source library or export to use, and that it's unofficial), `fetch` (what to sign in to and fetch) and an optional `convert` (the app's quirks for rounds.json). `common` holds the shared parts: `convert` (write rounds.json from the schema, docs and examples), `build` (build until it passes, then open) and `rules` (the safety list). Compose the exact text with:

```js
const { convert, build, rules } = manifest.common;
const text = [provider.intro,
              "1. Library: " + provider.library,
              "2. Fetch: " + provider.fetch,
              "3. Convert: " + convert + (provider.convert ? "\n   " + provider.convert : ""),
              "4. Build: " + build,
              rules].join("\n\n") + "\n";
```

Leave braces alone (they are provider API path parameters).

Join `disclaimer.shared` and `disclaimer.local` with one space. `officialGarminExport` describes the separate Garmin ZIP route and its current readiness. The provider list describes sourcing prompts, independently of installed CLI integrations.

Edit the manifest, then run `python3 tools/render-prompts.py` from the repository root. This refreshes the README section and the three text files it links to.
