# Font licenses

The site self-hosts latin-subset variable builds of two open-source fonts, installed through
Fontsource (`@fontsource-variable/oswald@5.3.1`, `@fontsource-variable/mona-sans@5.3.1`) and
bundled into `dist/_astro/*.woff2`. Both are licensed under the SIL Open Font License 1.1.

## Oswald Variable

- Copyright 2016 The Oswald Project Authors (https://github.com/googlefonts/OswaldFont)
- License: SIL Open Font License, Version 1.1 — https://scripts.sil.org/OFL
- File used: `oswald-latin-wght-normal.woff2` (weight axis 200–700, latin subset)

## Mona Sans Variable

- Copyright 2022 The Mona Sans Project Authors (https://github.com/github/mona-sans),
  with Reserved Font Name "Mona".
- License: SIL Open Font License, Version 1.1 — https://openfontlicense.org
- File used: `mona-sans-latin-standard-normal.woff2` (weight axis 200–900, width axis 75–125 %,
  latin subset)

## Artwork

Every halftone illustration in `public/art/` (and its hi-res source in `src/assets/art/`) is
generated for this project by `../rea/site_art.py` and `scripts/gen-art-variants.py`. No
third-party images, icons or illustrations are used. The favicon, apple-touch-icon, PWA icons and
`og.png` are generated for this project (`../rea/gen_brand_assets.py`).

## SIL Open Font License 1.1 — summary of terms

Permission is hereby granted, free of charge, to any person obtaining a copy of the Font Software,
to use, study, copy, merge, embed, modify, redistribute, and sell modified and unmodified copies of
the Font Software, subject to the conditions that the Font Software is not sold by itself, that the
copyright notice and this license are included with any copy, and that modified versions use a name
that is not the Reserved Font Name. The Font Software is provided "as is", without warranty of any
kind. Full text: https://openfontlicense.org and https://scripts.sil.org/OFL.
