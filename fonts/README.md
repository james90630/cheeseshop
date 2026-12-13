# Fonts

The Lettering op (and the lettering source of Shape cutout and V-carve inlay) uses three kinds of
font. Only the list of font families and three small single-line fonts are in this repository and
the page; every other font file is fetched by the page the first time a job uses it.

## Font library: `catalog.json`

The families of [github.com/google/fonts](https://github.com/google/fonts) at commit
`97b86ff6f36da243cc5de16185f9e82eebec2970`: names, kinds (serif, sans, display, handwriting, mono),
style tags (formal script, blackletter, brush and so on), writing systems, weights and file names.
Made with `python tools/mk_fontlist.py <checkout> fonts/catalog.json` (the script says how to make
a quick sparse checkout). The list holds no font data.

Each family keeps its own licence, shown in the picker: the SIL Open Font License 1.1 (`ofl/`),
the Apache License 2.0 (`apache/`) or the Ubuntu Font Licence 1.0 (`ufl/`). All three allow the
fonts to be used for anything you make, carved signs and products included. The page fetches a
family's file from raw.githubusercontent.com (jsDelivr as the fallback) at the same commit, and
keeps it in the browser (IndexedDB). The picker's previews come from fonts.googleapis.com.

## Single-line fonts: `single/`

Stroke fonts for engraving, as SVG fonts, from
[hersheytext 2.0.0](https://github.com/techninja/hersheytextjs) (MIT; svg_fonts at commit
`262f4782cd412ee539eb43d4d9d9b92562d7590b`), which collected them from Evil Mad Scientist
Laboratories. `HersheySans1.svg`, `HersheyScript1.svg` and `EMSAllure.svg` are copied here
unchanged and built into the page (`tools/mk_fontlib.py`, which keeps each file's notes); the
other fifteen are fetched like the library's fonts.

- **Hershey fonts** (Hershey Sans, Serif, Script, Gothic English). Free for any use, provided these
  acknowledgements are distributed with the font data:
  - The Hershey Fonts were originally created by Dr. A. V. Hershey while working at the U. S.
    National Bureau of Standards.
  - The format of the Font data in this distribution was originally created by James Hurt,
    Cognition, Inc., 900 Technology Park Drive, Billerica, MA 01821 (mit-eddie!ci-dandelion!hurt).

  The SVG versions were prepared by Windell H. Oskay (Evil Mad Scientist Laboratories) from
  emergent.unpythonic.net/software/hershey, by way of "Hershey Fonts in SVG" by Marty McGuire.
- **EMS fonts** (EMS Allure, Felix, Elfin, Nixish, Readability, Tech, Osmotron). SIL Open Font
  License 1.1; single-line derivatives of open fonts by Sheldon B. Michaels and Windell H. Oskay.
  Each file's notes name its designer and source.

## Your own fonts

TTF, OTF and WOFF files loaded in the picker are kept in your browser only (IndexedDB), never
uploaded. WOFF2 must be converted to TTF or OTF first. A font's licence is yours to check.

## Shaping: HarfBuzz

Outline fonts are shaped with [harfbuzzjs](https://github.com/harfbuzz/harfbuzzjs) 1.6.4 (MIT),
loaded from cdn.jsdelivr.net the first time an outline font is used, like Pyodide. That gives
kerning, ligatures, contextual alternates (joined script letters), swashes, stylistic sets and
right-to-left and joined writing systems such as Arabic.

## Test font

`tests/fonts/PinyonScript-Regular.ttf` (Pinyon Script, copyright The Pinyon Project Authors, SIL Open Font License 1.1,
`tests/fonts/PinyonScript-OFL.txt`) is used by the tests only.
