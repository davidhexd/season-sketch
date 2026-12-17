# Fonts

- `Kalam-Regular.ttf`, `Kalam-Bold.ttf`: the hand font. SIL OFL 1.1 (`OFL-Kalam.txt`), Indian Type Foundry, no Reserved Font Name. Latin subsets, unhinted, of `ofl/kalam/Kalam-{Regular,Bold}.ttf` in github.com/google/fonts, made with fontTools:

  ```
  pyftsubset Kalam-Regular.ttf --unicodes="U+0020-007E,U+00A0-024F,U+02BB-02DD,U+2000-206F,U+20AC,U+2122,U+2190-2193,U+2212,U+2215,U+FEFF,U+FFFD" \
    --layout-features='*' --name-IDs='*' --name-languages='*' --notdef-outline --glyph-names --no-hinting --output-file=Kalam-Regular.ttf
  ```

  The page subsets them again to its own letters (`build-page.mjs`, about 8 KB per weight as WOFF2). How they are used, and the metric overrides that keep the layout, are in `../lib/handfont.mjs`.
