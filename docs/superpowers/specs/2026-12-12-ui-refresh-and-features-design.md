# UI refresh, animation view, stickers, picture editing and torn paper — design

Date: 2026-12-12. Status: ready for approval.

## Why

Jed draws in Boilpaint mostly on a Galaxy Tab (S Pen), in the **Studio** layout, and is happy with that layout's
arrangement. What they want now:

- a friendlier look: Study 98's **Orchard** style, in colors other than green, with the **Fredoka** font, and brush
  pickers that show the brush's stroke more than its name ("more show, less tell");
- to stop fighting the frame bar on long animations (10+ s at 8 fps = 80+ frames means a lot of sideways scrolling);
- small conveniences: pick a color with a finger long press, import pictures and videos straight from the home
  screen, have imports fill the canvas, crop and erase pictures;
- reusable, still-boiling **stickers** made from their own drawings;
- new mixed-media looks: **torn paper brushes**, a **second color**, and strokes that **merge**.

Speed was raised and then dropped ("it's actually fine now"). Out of scope, but nothing here may make big drawings
slower.

## Order of work

Six pieces, built and shipped one at a time (each push to main deploys to the live site, so Jed can try each on the
Tab before the next):

1. Orchard theme in four colors, Fredoka, stroke-first brush tiles — small
2. Finger long press to pick a color — small
3. Importing: Fit / Fill / Original size, crop, eraser on pictures, import from the home screen — medium
4. Animation view: zoomable timeline with frame pictures, frame menu, color tags — medium
5. Stickers — large
6. Torn paper brushes, second color, Merge on every brush — large

Stickers come before torn paper because they reuse piece 3's picture work and don't change how existing strokes
render; Merge does, so it goes last.

## Goals, piece by piece

### 1. Orchard theme, Fredoka, stroke-first brush tiles

- Restyle the whole app (home screen, editor in all three layouts, popovers, dialogs) in the **Orchard** style from
  Study 98 (`Stuhub/android/app/src/main/assets/web/dominoes/index.html`, "Study 98: Orchard theme"): dotted pastel
  background, cream panels, 2 px darker outlines instead of drop shadows, rounded corners (10 px controls, 14–16 px
  panels), the selected thing filled with the accent color, pixel font (**Pixelify Sans**) for small panel titles
  (e.g. TOOLS, COLOR & LAYERS) in caps with a little letter spacing.
- Not green. Four color schemes, picked in the **Layout** menu (top bar) under a new "Colors" row; **Plum** is the
  default. Starting values (from the mockups Jed approved; tune for contrast):

  | | bg | dots | panel | line | line2 (outline) | ink | accent | accent soft |
  |---|---|---|---|---|---|---|---|---|
  | Plum | #e2d8f3 | #cdbdeb | #f7f3fb | #d6c8ee | #8a75b5 | #3c2e5c | #8a6cc4 | #ece4f8 |
  | Apricot | #f6dcc4 | #eac3a2 | #fff6ec | #ecd0b4 | #b47a4e | #5a3a22 | #d9824a | #fbe6d2 |
  | Sky | #cfe2f1 | #b4cfe6 | #f3f8fc | #c4d8ea | #5f86aa | #27445e | #4f8fc4 | #dcebf7 |
  | Rose | #f3d6dc | #e8bcc6 | #fdf4f6 | #ecc8d0 | #a8667a | #5a2a38 | #c9607e | #f8e1e7 |

- Orchard **replaces** today's purple look; there is no "classic" option.
- Font: **Fredoka** for all UI text, bundled with the app (offline PWA: no font CDN). Use regular/medium weights; today
  almost everything is weight 800, which should come down.
- Unchanged: the canvas (white paper, its frame), the colorful tool icons, every layout's arrangement, button size
  and left-hand settings.
- **Brush tiles show the stroke first.** Wherever brushes are picked (Studio's brush list, the Simple layout's brush
  popover, Sidebar's grids, "Drawn with" / "Boils like" lists), each brush shows a sample stroke big and its name
  small underneath, as in the approved mockup (today the name overlaps the stroke). Studio keeps its grid shape. Studio keeps its Drawing / Mixed media tabs.

### 2. Finger long press picks a color

- One finger held still on the canvas for about half a second (same `HOLD_MS` and slop as the pen) starts the
  eyedropper: the loupe appears, sliding the finger aims it, lifting takes the color.
- Moving before the hold time is a pan, as today. A second finger cancels the hold and becomes pinch-zoom.
- Palm rejection and "ignore touch while the pen is near" stay exactly as they are. Jed doesn't rest a thumb on the
  canvas, so there is no extra guard.

### 3. Importing pictures and videos

- **Fit / Fill / Original size** chips in the video import window and in a new picture import step. **Fit** (default):
  scaled up or down so the whole picture shows, centered. **Fill**: covers the canvas, edges cropped. **Original**:
  today's behavior (only shrunk if bigger). Today pictures are never enlarged, so a small clip sits tiny in the middle.
- **Crop**: the picture import step shows the picture with a crop box (drag the corners and edges, drag inside to
  move). Pictures only; videos keep only the trim they have now.
- **Eraser on picture layers**: the eraser works on picture (image) layers, not just drawing layers. Undo restores.
  Applies to imported photos (and to a sticker PNG imported back as a photo). Not to video layers.
- **Home screen**: a new **Import photo or video** button. It opens the New Canvas window, already set to a new
  **Match** shape (the file's own aspect ratio, sized like the presets); Jed can switch to a preset. Then: a photo
  becomes a picture layer (via the crop / fit step) with a drawing layer above it; a video goes to the existing video
  import window. "Open file" keeps opening .boil files (and keeps accepting videos as today).

### 4. Animation view and frames

- A button on the frame bar opens the **animation view**: the timeline docked along the bottom, full width (in Studio
  it runs under both sidebars, which get shorter). Tapping it again returns to today's floating bar. Remembered.
- **Timeline**: one row of frames with a seconds ruler above (ticks every second at the current fps). Pinch it, or use
  a zoom slider, to go from big frames to all frames fitting the width. Dragging along the ruler scrubs. Play, + and
  the frame-count / fps readout sit at its left.
- **Frame pictures**: each frame shows a small picture of itself, made the way home-screen thumbnails are (small,
  Canvas 2D, only when drawing pauses or the app is hidden). When zoomed far out, pictures may give way to plain
  cells. Must not slow drawing.
- **Frame menu**: tapping a frame jumps to it (as now); tapping the frame you're already on opens its menu, in both
  the timeline and the small bar: Duplicate, Delete, Move left, Move right, Insert blank before, Insert blank after,
  Copy, Paste over, and a row of **color tags** (about six colors plus none). The ⋯ button keeps onion skin and speed.
- **Color tags** are just for Jed's own sorting: shown as a colored strip on the frame in the timeline and as a tint on
  the number in the small bar. Saved in the drawing.

### 5. Stickers

- Any drawing has **Save as sticker** (in its menu on the home screen and in the editor). The sticker is the drawing's
  strokes, picture layers and frames, with the paper background left out (see-through).
- A **sticker library** lists saved stickers (with thumbnails, animated ones marked). From the editor, Jed opens the
  library and taps a sticker to place it in the current drawing.
- **Placed stickers are copies of the strokes**, not flat pictures, so they keep boiling the way they did. They can be
  moved, scaled and turned like a selection or picture layer.
- **Updating**: editing the source drawing changes nothing by itself. Tapping **Save as sticker** again on that
  drawing replaces the library sticker **and updates every drawing that placed it**, the next time each is opened.
- **On every frame**: a placed sticker shows on every animation frame of the drawing (like a "Same on every frame"
  layer), not just the frame it was placed on.
- **Animated stickers**: a source drawing with frames makes an animated sticker; it loops its own frames at its own
  speed (its source's fps) inside the drawing it's placed in, whatever that drawing's frame count, **including a
  drawing with no animation at all** (it plays there too, in the editor and in exports).
- **Boil timing**: a placed sticker boils with the timing of the drawing it is placed in (its strokes keep their boil
  type and strength); the source's timing isn't carried over.
- **Outside Boilpaint**: export a sticker as a transparent **PNG** (still) or a transparent **GIF** (animated).
- Library can delete a sticker (placed copies stay as they are).
- *Builder's call (from review):* the source drawing's layers are flattened into the sticker in layer order; video
  layers are left out. A placed sticker is one movable object on its own new layer ("Sticker: <name>"), so it can be
  hidden, reordered and deleted like any layer.

### 6. Torn paper brushes, second color, Merge

- **Second color**: the color picker gets a second swatch beside the current color (like a background color in paint
  apps). Tap to make it the one being edited; a swap button exchanges them. Saved like the current color.
- Two new **Mixed media** brushes. Painted like any brush: the area the stroke covers becomes a torn piece of paper.
  Grungier than today's lasso "Torn paper" look (rougher, fibrous, flecked edge):
  - **Torn outline**: the torn edge band in the current color, with the white fibrous rim and soft shadow; the middle
    is see-through.
  - **Torn two-tone**: the same edge; the middle filled with the **second color** or a **paper texture** (the app's
    papers: Sketch, Watercolor, Canvas, Kraft, Newsprint, Rice paper) tinted with the second color. Its own
    **Inside opacity** slider and **Inside blend** chips: Normal, Multiply, Screen, Add, Overlay.
- **Merge** is a switch in every brush's settings (default off). With it on, strokes on the same layer with the same
  brush and same color that overlap become one shape, whenever they were drawn:
  - torn brushes: inner edges vanish, one outline around the union;
  - see-through brushes (marker, watercolor…): overlaps don't darken, as if drawn in one stroke;
  - opaque pen: no visible change.
  - The merged shape sits **on top, at the position of its newest stroke** (Jed's choice: "I just added more paper"),
    so things drawn between the merged strokes end up under it.
  - Undo of the newest stroke takes it back out of the merged shape. Erasing works on the merged shape.
- Both brushes boil like other brushes; a merged shape boils as one.
- *Builder's calls (from review), keeping old drawings unchanged:*
  - The Merge switch is recorded on each stroke when it is drawn. Only Merge-on strokes merge, and only with other
    Merge-on strokes; strokes drawn before this feature, or with Merge off, never join. Turning the switch off later
    doesn't split shapes already merged.
  - Strokes merge only when brush, color and boil setting match (and, for two-tone, the inside settings). Size and
    opacity may differ; the shape uses the newest stroke's opacity.
  - An erase keeps cutting the part it cut: when a merged shape moves up to its newest stroke, erases made before
    that stroke still apply to the older strokes they covered.

## Non-goals

- Changing the arrangement of any layout (Jed: "I already like the layout right now").
- Speed work for its own sake.
- Linked stickers that change live while you edit the source.
- Cropping or erasing video layers; audio.
- A classic / green theme option.

## Anti-goals

- **Existing drawings change or break.** Every saved drawing and .boil file must open and look exactly as before;
  Merge is off unless switched on; new fields are optional with defaults.
- Drawing gets laggy on big drawings because of frame pictures, merge or stickers.
- The S Pen draws something when a finger hold was meant, or a finger hold triggers while panning.
- Text becomes hard to read on the Tab (contrast, pixel font used for anything but short titles).
- Placed stickers stop boiling or look different from their source.

## Constraints

- TypeScript + Vite PWA, WebGL2 compositor, Vitest; offline after first load (fonts and textures bundled).
- Galaxy Tab first (about 1280×800 CSS px, S Pen), computer second.
- Saved data: IndexedDB (`projects`, `meta`, `assets` stores in `src/storage/db.ts`) and .boil files. New data
  (stickers, tags, second color, merge flag) must migrate cleanly; old app versions don't need to read new files.
- Rendering groups a layer's items into runs by boil setting and bakes old runs (`src/model/runs.ts`,
  `src/render/bake.ts`); Merge and stickers must keep drawing order and that memory budget.

## Approaches considered

- **Order and packaging** — chosen: six pieces shipped separately, quick visible ones first, rendering changes last.
  Rejected: one big release (a breakage would be hard to trace).
- **Stickers: linked vs copied** — chosen: copies that update when the sticker is saved again. Rejected: always
  linked (live edits ripple everywhere), plain copies (no way to update).
- **Animation timeline: zoomable one-row timeline vs a seconds grid** — chosen: zoomable timeline (handles 240
  frames, scrubbing, keeps the canvas big). Rejected: grid (taller, smaller canvas, no room for frame pictures).
- **Theme**: Orchard style in four colors chosen in settings, replacing today's look. Font: Fredoka (chosen over
  Nunito, Rubik, Inter).
- **Studio brush shelf redesign and vertical sliders** — explored and dropped by Jed; layout stays.
- **APK for speed** — not pursued: a wrapped APK runs the same engine.

## Left to the builder

- How the theme is implemented (CSS variables, how the scheme setting is stored), exact weights and sizes, Orchard
  contrast tuning, and the swap button's look.
- How Merge is computed (at render time vs stored), as long as undo, erase, drawing order and saved files behave as
  above.
- How placed stickers are stored in a drawing (a group of items, a new layer kind…) and how "update on re-save" finds
  them, as long as old files still open.
- How a still drawing with an animated sticker plays and exports (e.g. it plays when Play is pressed and the export
  length covers whole sticker loops), as long as the sticker visibly loops.
- How picture erasing is stored (a mask, erase items on picture layers…), the crop UI details, and the Match canvas
  size.
- The torn edge's look, within "grungier than the lasso look, fibrous, flecked, white rim, soft shadow".
- Tests: model and pure logic test-first with Vitest; UI checked on the live preview at Tab size.
