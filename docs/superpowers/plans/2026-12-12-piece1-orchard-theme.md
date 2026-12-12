# Piece 1: Orchard theme, Fredoka, stroke-first brush tiles — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle Boilpaint in Study 98's Orchard style with four color schemes (Plum default, Apricot, Sky, Rose) chosen in the Layout menu, bundle Fredoka + Pixelify Sans, and make every brush picker show a sample stroke first with a small name under it.

**Architecture:** A pure `src/ui/theme.ts` holds the four schemes, loads/saves the choice, and writes them as CSS custom properties on `document.documentElement`; `style.css` reads only those variables (no hard-coded UI colors). Fonts come from `@fontsource` packages imported in `main.ts` and precached by the PWA. A shared `brushTile()` in `tools.ts` replaces the icon/text brush pickers.

**Tech Stack:** TypeScript, Vite 8, vite-plugin-pwa (workbox), Vitest (node environment, no DOM), `@fontsource/fredoka`, `@fontsource/pixelify-sans`.

**Spec:** `docs/superpowers/specs/2026-12-12-ui-refresh-and-features-design.md` (section "1. Orchard theme, Fredoka, stroke-first brush tiles")

## Global Constraints

- Orchard replaces today's purple look; no classic option. Default scheme: Plum.
- Scheme picker lives in the Layout menu (top bar), new "Colors" row.
- Scheme values (tune only for contrast; tests below set the floor):

  | id | bg | dot | panel | line | line2 | ink | mute | accent | accentSoft |
  |---|---|---|---|---|---|---|---|---|---|
  | plum | #e2d8f3 | #cdbdeb | #f7f3fb | #d6c8ee | #8a75b5 | #3c2e5c | #6a5c8a | #8a6cc4 | #ece4f8 |
  | apricot | #f6dcc4 | #eac3a2 | #fff6ec | #ecd0b4 | #b47a4e | #5a3a22 | #87603f | #c8743c | #fbe6d2 |
  | sky | #cfe2f1 | #b4cfe6 | #f3f8fc | #c4d8ea | #5f86aa | #27445e | #4a6a88 | #4f8fc4 | #dcebf7 |
  | rose | #f3d6dc | #e8bcc6 | #fdf4f6 | #ecc8d0 | #a8667a | #5a2a38 | #8a4f60 | #c9607e | #f8e1e7 |

- Orchard shape rules: 2px `line2` outlines instead of drop shadows on panels/buttons; radius 10px controls, 14–16px panels; selected = accent fill with `#fff` text (or accentSoft fill + accent outline for tiles); dotted `bg` with `dot` dots.
- Fonts bundled (offline): Fredoka for all UI text (weights 400/500/600 only; nothing at 800); Pixelify Sans 500 only for short caps panel titles (`.bp-side-title`, section headers like TOOLS / COLOR & LAYERS).
- Unchanged: canvas paper and its frame, colorful tool icons (`icons.ts`), every layout's arrangement, Button size, Drawing hand, Studio's Drawing / Mixed media tabs and grid shape.
- No saved drawing may look different; theme touches UI only.

## Review Focus

- A saved theme value that is unknown/garbled, or storage that throws → Plum, no crash (Task 1 test).
- Text and selected-chip contrast in every scheme stays readable on the Tab (Task 1 contrast tests).
- First launch offline after the update: fonts load from the precache, not the network (Task 2 build check).
- A white or very light current color makes brush samples invisible on a light tile → sample falls back to ink (Task 5 test).
- Opening the Simple brush popover / Studio list with 13 mixed-media samples must not visibly lag on color change → samples redraw only on open or when color/settings change (Task 5 note, checked in preview).

---

### Task 1: Theme model

**Files:**
- Create: `src/ui/theme.ts`
- Test: `tests/ui/theme.test.ts`

**Interfaces:**
- Produces:
  - `type SchemeId = 'plum' | 'apricot' | 'sky' | 'rose'`
  - `const SCHEME_IDS: SchemeId[]` (in that order), `const SCHEME_LABELS: Record<SchemeId, string>` (`Plum`, `Apricot`, `Sky`, `Rose`)
  - `interface Scheme { bg; dot; panel; line; line2; ink; mute; accent; accentSoft: string }`, `const SCHEMES: Record<SchemeId, Scheme>` (table above)
  - `const THEME_KEY = 'boilpaint.theme.v1'`
  - `loadScheme(storage?: Pick<Storage,'getItem'> | null): SchemeId` — default arg `safeStorage()`; unknown/missing/throwing → `'plum'`
  - `saveScheme(id: SchemeId, storage?: Pick<Storage,'setItem'> | null): void` — swallows errors
  - `schemeVars(id: SchemeId): Record<string, string>` — keys `--bp-bg --bp-dot --bp-panel --bp-line --bp-line2 --bp-ink --bp-soft (=mute) --bp-accent --bp-accent-soft --bp-on-accent ('#ffffff')`
  - `applyScheme(target: { style: { setProperty(k: string, v: string): void } }, id: SchemeId): void`
  - `contrast(a: string, b: string): number` — WCAG ratio of two `#rrggbb` colors (reuse `hexToRgb` from `palette-panel.ts`)

- [ ] **Step 1: Write the failing tests** in `tests/ui/theme.test.ts`:
  - `loads plum when nothing saved` → `loadScheme({ getItem: () => null })` is `'plum'`
  - `loads a saved scheme` → getItem returns `'sky'` → `'sky'`
  - `bad values fall back` → `'green'`, `''`, `'{"x":1}'` each → `'plum'`; a getItem that throws → `'plum'`; `loadScheme(null)` → `'plum'`
  - `saveScheme writes the key` → setItem called with `(THEME_KEY, 'rose')`; a throwing setItem doesn't throw
  - `schemeVars covers every variable` → for each id, keys equal the 10 listed; `--bp-soft` equals `SCHEMES[id].mute`
  - `applyScheme sets each variable` → fake target records 10 `setProperty` calls with `schemeVars(id)` values
  - `contrast` → `contrast('#000000','#ffffff')` ≈ 21 (±0.01), `contrast('#777777','#777777')` = 1
  - `every scheme is readable` → for each id: `contrast(ink, panel) >= 7`, `contrast(ink, bg) >= 4.5`, `contrast(mute, panel) >= 4.5`, `contrast(line2, panel) >= 3`, `contrast('#ffffff', accent) >= 3`
- [ ] **Step 2: Run** `npx vitest run tests/ui/theme.test.ts` — expected: FAIL (module not found)
- [ ] **Step 3: Implement `src/ui/theme.ts`** with the interfaces above. If a readability assertion fails for a scheme, darken that scheme's `mute`/`line2`/`accent` in steps until it passes (keep the hue); record the final values in the table in this plan.
- [ ] **Step 4: Run** `npx vitest run tests/ui/theme.test.ts` — expected: PASS
- [ ] **Step 5: Commit** `git add src/ui/theme.ts tests/ui/theme.test.ts && git commit -m "feat(theme): Orchard color schemes"`

### Task 2: Bundle fonts and apply the scheme at startup

**Files:**
- Modify: `package.json` (deps), `src/main.ts`, `vite.config.ts`, `src/ui/style.css` (`:root` block only)

**Interfaces:**
- Consumes: `loadScheme`, `applyScheme` (Task 1)
- Produces: CSS variables `--bp-font: 'Fredoka', system-ui, sans-serif` and `--bp-display: 'Pixelify Sans', var(--bp-font)` on `:root`

- [ ] **Step 1:** `npm install @fontsource/fredoka @fontsource/pixelify-sans`
- [ ] **Step 2:** In `src/main.ts`, before `./ui/style.css`, import only `@fontsource/fredoka/400.css`, `500.css`, `600.css` and `@fontsource/pixelify-sans/500.css`; right after imports call `applyScheme(document.documentElement, loadScheme())` (before any screen is built, so the home screen is themed too).
- [ ] **Step 3:** In `style.css` `:root`, remove the old purple color values and the `ui-rounded…` font stack; keep the variable names (now set by `applyScheme`), add `--bp-font`, `--bp-display`, `font-family: var(--bp-font)`. Replace the `.bp-modal-back` font stack with `var(--bp-font)`.
- [ ] **Step 4:** In `vite.config.ts` workbox `globPatterns`, add `woff2` (`'**/*.{js,css,html,png,svg,webmanifest,woff2}'`). Set manifest `background_color`/`theme_color` to Plum `bg` `#e2d8f3`.
- [ ] **Step 5: Verify** `npm run build` succeeds, then `ls dist/assets/*.woff2` lists Fredoka and Pixelify files, and `grep -c woff2 dist/sw.js` is ≥ 1.
- [ ] **Step 6: Commit** `git commit -am "feat(theme): bundle Fredoka and Pixelify Sans, apply scheme at startup"` (include `package-lock.json`)

### Task 3: Orchard styling of the editor

**Files:**
- Modify: `src/ui/style.css` (top bar, rail, palette, size box, popovers/panels, chips, sliders, Studio sidebars and sections, Sidebar (`.bp-compact`) layout, frame bar, selection bar, toast, layers panel, unfocus/showtop buttons)
- Modify: `src/ui/pressure-ui.ts`, `src/ui/selection.ts` (canvas-drawn accent colors)
- Create: `cssVar(name: string, fallback: string): string` in `src/ui/theme.ts` (reads `getComputedStyle(document.documentElement)`; returns fallback when empty or without a DOM)

**Interfaces:**
- Consumes: CSS variables from Tasks 1–2
- Produces: `cssVar` for later pieces

- [ ] **Step 1:** Replace every hard-coded UI color in these rules with the variables: whites/near-whites (`#fff`, `#faf9fd`, `#f6f5fb`, `#f1eff8`, `#f4f2fb`, `#ecebf3`, `#e3e1ee`, `rgba(234,238,248,…)`) → `--bp-panel` / `--bp-accent-soft` / `--bp-line`; `rgba(43,40,64,…)` text/borders → `--bp-ink` / `--bp-soft` / `--bp-line2`. Keep danger reds (`#c0334d`, `#b4235a`) and the canvas `.bp-frame`.
- [ ] **Step 2:** Orchard shapes: panels, popovers, sidebars, frame bar → `border: 2px solid var(--bp-line2)`, `box-shadow: none`, radius 14–16px; buttons/chips/inputs → radius 10px, `1.5px solid var(--bp-line)`; `.on`/`.active` chips → `background: var(--bp-accent); color: var(--bp-on-accent)`; active tool buttons → `var(--bp-accent-soft)` fill + `2px var(--bp-accent)` outline. Editor background keeps the dot grid using `--bp-bg`/`--bp-dot`.
- [ ] **Step 3:** Typography: change every `font-weight: 800`/`700` to 600 (titles) or 500 (labels, numbers); `.bp-side-title` and Studio section titles → `font: 500 12px var(--bp-display); letter-spacing: .04em; text-transform: uppercase`.
- [ ] **Step 4:** In `pressure-ui.ts` and `selection.ts`, replace `#7a5cff`/`#7a5cf0`/`#ece7ff`/`rgba(122,92,240,0.08)` with `cssVar('--bp-accent', …)` / `cssVar('--bp-accent-soft', …)` read at draw time. Leave onion-skin tints and the loupe's ink/white as they are.
- [ ] **Step 5: Verify** `npm test` passes and `npm run build` succeeds. Then, with the dev server (`preview_start`), open a drawing at 1280×800 and check Simple, Sidebar and Studio layouts: no purple left, outlines instead of shadows, Fredoka everywhere, pixel font only on caps titles, canvas unchanged. Screenshot Studio.
- [ ] **Step 6: Commit** `git commit -am "feat(theme): Orchard styling for the editor"`

### Task 4: Home screen, dialogs, and the Colors row

**Files:**
- Modify: `src/ui/style.css` (projects screen, new-canvas modal, `.bp-modal*`, export dialog, video import dialog, menus, save banner)
- Modify: `src/ui/editor.ts` (`layoutPanel()`)

**Interfaces:**
- Consumes: `SCHEME_IDS`, `SCHEME_LABELS`, `SCHEMES`, `loadScheme`, `saveScheme`, `applyScheme` (Task 1)

- [ ] **Step 1:** Same color/shape/weight treatment as Task 3 for the home screen and every modal/dialog. The New Canvas background swatches (`BACKGROUNDS` in `projects.ts`) stay as they are (they are drawing colors).
- [ ] **Step 2:** In `layoutPanel()`, add a "Colors" sub-label and a row of four chips after the Layout chips. Each chip shows a small `accent`-filled dot plus the label; the current one is `.on`. Picking one: `applyScheme(document.documentElement, id)`, `saveScheme(id)`, re-open the panel (like the layout chips do), and mark Studio/Sidebar sample tiles dirty so they redraw (Task 5's tiles draw on the panel color).
- [ ] **Step 3: Verify** in the preview: switch through all four schemes from the Layout menu; reload → choice kept; back to home screen → themed; New Canvas, export and video import windows themed. Screenshot one scheme other than Plum.
- [ ] **Step 4: Commit** `git commit -am "feat(theme): Orchard home screen and dialogs, Colors row in the Layout menu"`

### Task 5: Stroke-first brush tiles

**Files:**
- Modify: `src/ui/tools.ts`, `src/ui/editor.ts` (`brushesPanel`, `shapePanel`), `src/ui/studio.ts` (`renderList` brush rows), `src/ui/compact.ts` (`mixedBtns`, `brushBtns`), `src/ui/style.css`
- Test: `tests/ui/tools.test.ts`

**Interfaces:**
- Consumes: `preview()` (existing, `tools.ts`), `contrast` (Task 1)
- Produces:
  - `sampleColor(color: string, tileBg: string, ink: string): string` — returns `color`, or `ink` when `contrast(color, tileBg) < 1.6`
  - `brushTile(b: BrushId, s: BrushSettings, color: string, opts: { curve?: () => PressureCurve; w: number; h: number; name: boolean }): HTMLButtonElement` — class `bp-btile`, `data-brush`, `title`/`aria-label` = brush label; contains the `preview()` canvas drawn with `sampleColor(color, cssVar('--bp-panel', '#ffffff'), cssVar('--bp-ink', '#3c2e5c'))` and, when `name`, a `span.bp-btile-name` under it

- [ ] **Step 1: Write the failing test** in `tests/ui/tools.test.ts`, `describe('sampleColor')`:
  - `keeps a visible color` → `sampleColor('#d85a30', '#f7f3fb', '#3c2e5c')` is `'#d85a30'`
  - `swaps white for ink on a light tile` → `sampleColor('#ffffff', '#f7f3fb', '#3c2e5c')` is `'#3c2e5c'`
  - `swaps a near-panel color` → `sampleColor('#f2eef8', '#f7f3fb', '#3c2e5c')` is `'#3c2e5c'`
- [ ] **Step 2: Run** `npx vitest run tests/ui/tools.test.ts` — expected: FAIL (`sampleColor` not exported)
- [ ] **Step 3: Implement** `sampleColor` and `brushTile` in `tools.ts`.
- [ ] **Step 4: Run** `npx vitest run tests/ui/tools.test.ts` — expected: PASS
- [ ] **Step 5: Use the tiles:**
  - Studio `renderList` `brushRow`: build with `brushTile(br, …, { w: 120, h: 30, name: true })`; keep its `on` state, click handler and the existing `listKey` cache so samples only redraw when tool/brush/color/group/settings change. CSS: name moves under the sample (no overlap), small (11px, `--bp-soft`), sample area larger; grid shape unchanged.
  - Simple layout `brushesPanel` row: `brushTile(b, settings[b], palette.color(), { curve: curveHost.curve, w: 72, h: 28, name: true })` instead of `iconButton`; `.bp-brushrow` becomes 3 columns for Drawing and 4 for Mixed media.
  - `shapePanel` "Drawn with": replace the text `chips(BRUSHES…)` with a tile grid (Drawing group, then Mixed media), same click behavior.
  - Sidebar layout (`compact.ts`) `mixedRow` and `brushRow`: `brushTile(…, { w: 40, h: 18, name: false })` (title keeps the name); the tool grid's brush slots keep their icons.
- [ ] **Step 6: Verify** in the preview at 1280×800: Studio Drawing and Mixed media tabs, Simple brush popover (tap pen twice), Shapes "Drawn with", Sidebar mixed row — each shows strokes first, names small under them (none overlapping), selected tile outlined in accent. Pick white as the color: samples turn ink. Change color with the Studio list open: no visible stall. Screenshot Studio's Mixed media tab.
- [ ] **Step 7: Commit** `git commit -am "feat(brushes): stroke-first brush tiles in every picker"`

### Task 6: Ship

- [ ] **Step 1:** `npm test` — all pass; `npm run build` — succeeds.
- [ ] **Step 2:** Open an existing drawing made before this change in the preview: strokes, paper and background look the same as before (compare with a screenshot from the live site).
- [ ] **Step 3:** `git push origin main` (deploys to https://johnnyhjhj.github.io/boilpaint/). After the deploy, load the live site and confirm the Plum theme and Fredoka show.
