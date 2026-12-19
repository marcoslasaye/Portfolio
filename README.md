# Marcos López Sapitri — Portfolio

Personal portfolio showcasing web development, graphic design, video editing, and digital marketing projects.

**Live site:** https://marcoslasaye.github.io/Portfolio/

## Stack

- Static HTML (`webs.html`, `sosmed.html`, `contact.html`)
- Tailwind CSS (`src/tailwind.css` -> `css/tailwind.css`) + custom CSS (`css/main.css`, `css/fonts.css`)
- Vanilla JavaScript (`js/main.js`)
- Local self-hosted `Orbitron` font (`@fontsource/orbitron`) and WebP-optimized images (`sharp`)

## Scripts

- `npm run copy:fonts` — Copies `@fontsource/orbitron` WOFF2 files into `fonts/` and generates `css/fonts.css`.
- `npm run optimize:images` — Converts and resizes referenced images into `img/optimized/` and updates `img/optimized/manifest.json`.
- `npm run build:css` — Builds and minifies `css/tailwind.css` from `src/tailwind.css`.
- `npm run watch:css` — Watches `src/tailwind.css` and rebuilds `css/tailwind.css` on change.
