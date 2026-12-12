# Piece 6: torn paper brushes, second color, Merge — implementation plan

> For agentic workers: executed inline (superpowers:executing-plans). Steps are test-first where there is logic to test.

**Goal:** two torn-paper brushes, a second color, and a Merge switch on every brush, as in section 6 of the spec.

**Architecture:** Merge is computed at render time. `mergeLayout(items)` (pure) turns a layer's items into render ops:
Merge-on strokes that overlap and match (brush, color, boil, inside settings) become one `MergeOp` at the newest
member's position. The erases that fall between members are kept in the op as `cuts` so they still cut the older
members. `splitRuns` runs `mergeLayout` first. A torn two-tone stroke whose inside uses a blend other than Normal splits
into an inside part and an edge part, each in its own run. The inside run carries the blend, and the compositor draws
it with a GL blend function. The torn look is made from a mask (the union of the members' swept paths, with the cuts
applied), roughened by thresholding a blurred mask plus a noise tile.

**Tech stack:** TypeScript, Vite, WebGL2, Vitest (node, no canvas).

**Spec:** docs/superpowers/specs/2026-12-12-ui-refresh-and-features-design.md, section 6, Anti-goals, Constraints.

## Global constraints
- Old drawings look exactly as before. New fields are optional, Merge is off by default, and only Merge-on strokes join.
- Drawing must not get laggy on big drawings. Layers without Merge strokes skip `mergeLayout` (fast scan, cached by
  the items array).
- Drawing order holds. Blend runs are never baked (the bake uses normal "over").

## Review focus
1. An undo or redo that removes or adds a member rebuilds the group correctly (no stale cached op).
2. An erase between members still cuts only the older members. An erase after the newest cuts the whole shape.
3. Big layers: a layer with no Merge strokes returns the same array (no new objects, so no re-raster).
4. A torn two-tone stroke with Multiply over a picture layer below darkens it. With layer opacity below 100% the
   blend works within the layer (ruling).
5. Files: a .boil with the new fields validates. Unknown blend/fill values fall back to defaults.

## Tasks
1. **Model and settings.**
   - `BrushId` gains `'torn' | 'torn2'`. StrokeItem gains `merge?: true`, `color2?: string` and `inside?: Inside`.
     `Inside = { fill: 'color' | PaperType; opacity: number; blend: InsideBlend }`, where
     `InsideBlend = 'normal'|'multiply'|'screen'|'add'|'overlay'`.
   - `BrushSettings.merge: boolean` (default false); `AllSettings.torn2.inside`.
   - Labels: 'Torn outline', 'Torn two-tone'.
   - `validLayer` checks the new fields.
   - Tests: loadSettings defaults and repair; file validation.
2. **mergeLayout** (`src/model/merge.ts`): `mergeKey`, `strokesOverlap`, `mergeLayout(items): RenderOp[]`.
   - Uses union-find in item order, and keeps op identity across calls when the members and cuts are the same objects.
   - Tests:
     - an unchanged array comes back as-is;
     - an overlapping pair joins at the newest's place;
     - a non-overlapping pair stays apart;
     - a different color doesn't join;
     - joining is transitive;
     - cuts land in the right place;
     - undo of the newest regroups;
     - identity is stable.
3. **Runs and blend split** (`runs.ts`): `Run.blend?`.
   - `splitRuns` uses mergeLayout. A torn2 op with a non-normal blend gives `PartOp` inside and edge in separate runs.
     The ids keep the boil hash.
   - `planBake(..., maxCount)` stops before the first blend run.
   - Tests for both.
4. **Torn renderer** (`src/render/torn.ts`): `tornParams(size)`, `drawTorn(ctx, members, cuts, part)`, plus
   `drawItem` for torn strokes, MergeOp (torn, or the see-through union at the newest's opacity) and PartOp.
   `opsBounds` and `strokeSpill` cover the new ops.
   - Tests: tornParams and opsBounds of a MergeOp (pure).
5. **Compositor blend:** `boilPass` takes a blend and uses `blendFuncSeparate`:
   - multiply: (DST_COLOR, ONE_MINUS_SRC_ALPHA);
   - screen: (ONE, ONE_MINUS_SRC_COLOR);
   - add: (ONE, ONE);
   - overlay: a multiply pass then a screen pass, each at half opacity (ruling: GL can't read dst for true overlay);
   - alpha is always (ONE, ONE_MINUS_SRC_ALPHA).
   - The 2D paths (thumbs) use globalCompositeOperation.
6. **Second color:**
   - The palette keeps `color2` and `editing`, saved in COLORS_KEY. `swapColors`.
   - A pair widget (main and second swatches, a swap button) sits in the Studio wheel section and next to the
     compact current color. Picking a color sets the one being edited.
   - The editor stamps `color2` and `inside` on torn2 strokes and `merge` on all strokes from the settings.
7. **Settings UI and icons:**
   - A Merge switch on every brush.
   - For torn2: Inside fill chips (Color + six papers, shown as swatches), an Inside opacity slider and blend chips.
   - Icons for the two brushes.
   - The live preview draws torn strokes as a plain band in the color while drawing; the full look appears on pen-up
     (ruling: the pixel pass is too slow per move).
8. **Check and ship:** browser check of both brushes, merge, undo, erase and blend; the full suite; build; the
   FEATURES docs if any; a fresh review; fixes; merge; push.
