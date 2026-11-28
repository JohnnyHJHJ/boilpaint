# Boilpaint — design

*Working name. Written 2026-11-29.*

## Intent

A small, playful drawing app for Jed's Galaxy Tab (S Pen, Android, Chrome) where lines **boil**: every stroke looks redrawn by hand several times a second, like After Effects' Turbulent Displace with Posterize Time. It's inspired by WigglyPaint, but fixes what Jed found limiting there: a few fixed aspect ratios, brushes too large, and no other effects. Drawings are shared as looping MP4s.

It should feel like a toy sketchbook, not a pro painting program.

## Goals

- Boiling brushes: several brushes, each with its own boil type (or none), and adjustable strength.
- Imported images can boil too, with an adjustable intensity.
- Any canvas size, with the usual presets: 16:9, 9:16, 4:3, 3:4, 1:1 (1080 on the short side by default), plus custom W × H.
- Brushes go down to 1 px.
- Export MP4 at any length the user types in. The boil cycle loops seamlessly for the whole video.
- Layers, including image layers.
- A better color palette than WigglyPaint's.
- Palm rejection.
- The everyday drawing tools: eraser, undo/redo, eyedropper, fill, lines/shapes, select-and-move.
- Works offline after the first load. Updates arrive by reload, with no APK.

## Non-goals

- Pressure sensitivity: none, on purpose. Width is constant.
- Frame-by-frame animation or a timeline. The only motion is the boil and the effects.
- Blend modes, filters, a brush editor, text tool, cloud sync, accounts.
- A desktop-first UI. A mouse should work for testing on the PC, but the tablet is the target.

## Anti-goals (a failure even if it works)

- It feels like Krita or Procreate: too many panels and settings.
- The boil looks mechanical (a uniform sine wobble) rather than hand-drawn.
- The pen lags noticeably, or palm touches leave marks.
- Losing drawings: a cleared cache or a crash wiping projects with no backup.

## Constraints

- Device: Galaxy Tab S-series, landscape-first, S Pen, Chrome on Android. The same setup as Stuhub / Study 98.
- Delivered as a web app (installable PWA) on GitHub Pages. Jed adds it to the home screen once. Every push is live on the next reload.
- Offline after first load (service worker caches the app). Network is only needed to install and to update.
- Everything runs on the tablet: rendering, export, storage. No server.

## Approaches considered

1. **Installable web app on GitHub Pages (chosen by Jed).** Updates by reload. WebGL handles the effects, and WebCodecs handles MP4 on the device. Cost: about 1 to 3 frames more pen latency than native, which is acceptable for a drawing toy. S Pen side-button support in Chrome is uncertain.
2. **Native Kotlin APK, like Study 98.** It has the best latency and the S Pen button, but every change needs an APK build and install, which Jed explicitly doesn't want.
3. **APK shell around a WebView.** It updates without reinstalling, but adds nothing over the PWA and is one more thing to maintain.

## How it works (decided)

### Stack *(builder's call, stated here)*
TypeScript + Vite, no UI framework needed. WebGL2 for drawing and effects. `vite-plugin-pwa` for offline/install. **Mediabunny** (successor to mp4-muxer) + WebCodecs `VideoEncoder` (H.264) for MP4. IndexedDB (via `idb`) for storage. GitHub Actions deploys to GitHub Pages on push to `main`. The repo is public, because free GitHub Pages needs that. The repo holds code only; drawings never leave the tablet.

### Screens
- **Projects:** a grid of thumbnails, with **+ New** (choose a preset or custom size and a background color) and a ⋯ menu per project (rename, duplicate, delete, save as file). It also has **Open file** to import a project file.
- **Canvas:** laid out like Jed's reference screenshot. A back button at top-left, with undo/redo and select at top center, and layers, import image and export at top-right. Tools go down the left and palette down the right. Tapping the active tool opens its settings popover (size, opacity, boil type, strength).

```
 [<]           [select] [undo] [redo]        [layers][img+][export]
 [pencil]   +-------------------------+                 [■][■]
 [pen]      |                         |                 [■][■]
 [marker]   |         canvas          |                 [■][■]
 [crayon]   |                         |                 ...
 [spray]    |                         |                 [recent]
 [pixel]    +-------------------------+                 [+ picker]
 [eraser] [fill] [eyedrop] [shape]
```

### Input and palm rejection
- **Pen draws. Fingers never draw** (`pointerType === "pen"`). Touch input is gesture-only, and so are palm contacts.
- One finger drags to pan. Pinch zooms (and rotates, *builder's call* whether rotation is in v1). Two-finger tap undoes, three-finger tap redoes, matching Stuhub's ink spike.
- A **mouse** draws too, for PC testing.
- **S Pen side button held = eraser**, if Chrome reports it (`buttons & 32` / `button === 5`, or `buttons & 2`). Spike this first on the tablet. If Chrome doesn't report it, the eraser is just a tool.
- Use `getCoalescedEvents()` for smooth curves and `getPredictedEvents()` to cut perceived lag.

### Brushes *(proposed set, Jed can change)*
All brushes have constant width, size 1 to 200 px, and opacity. Each brush has a **default boil type**, which can be changed per brush in its popover.

| Brush | Look | Default boil type |
|---|---|---|
| Pencil | thin, slightly grainy edge | Boil |
| Pen | clean round ink | Boil |
| Marker | flat, translucent, overlaps don't darken within one stroke | Boil (soft) |
| Crayon | waxy texture stamp | Boil |
| Spray | airbrush speckle | Sparkle boil |
| Pixel | hard square, no anti-aliasing | Boil (stepped) |
| Eraser | removes pixels on the current layer | — |

### Boil types (Jed: "just different types of boil")
Instead of separate effects, each brush picks a **boil type**, or **None** for a still line. Each boil type has a **strength** slider (0 to 100).

All types share the same core: turbulent displacement. A fractal noise field displaces the stroke's pixels, and a new noise seed is picked on each boil frame (posterize time). Strength sets the displacement distance. This core is the part to tune hardest so it looks hand-drawn.
- **Boil:** the plain hand-drawn wobble.
- **Shimmer boil:** boil plus a slight per-frame flicker in brightness and hue.
- **Sparkle boil:** boil plus small glints scattered along the stroke, re-rolled each boil frame.
- **Glow boil:** boil plus a soft halo whose shape boils with the line.
- **None:** a still line that never moves (Jed asked for it). It renders without the effect pass.

(Rainbow was dropped.)

### Boil timing
Timing uses animators' terms so that it always lands on whole video frames *(my call)*:
- **Boil speed:** "on 1s / 2s / 3s / 4s", meaning each boil frame holds for 1 to 4 video frames at 24 fps (24, 12, 8 or 6 boils per second). The default is on 3s (8 per second), the classic boil.
- **Boil frames:** how many distinct noise frames before repeating, default 3, range 2 to 8.
- One loop = boil frames × hold. All boil types, including the smooth parts like the Glow halo and Shimmer flicker, complete exactly one cycle per loop or a whole number of cycles, so everything loops together.
- The preview and exports run at **24 fps**, so every boil step is an even number of frames.
- **Export length:** Jed types any length, and the app rounds it to the nearest whole loop (for example 10 s becomes 10.125 s), shown in the dialog before exporting. The MP4 then loops with no seam.

### Layers
- Two layer types: **drawing layers** and **image layers**. Up to 20 layers *(builder's call on the limit, based on tablet performance)*.
- Per layer: visible, opacity, name, reorder by drag, duplicate, delete, merge down (drawing into drawing).
- **Image layers:** import from the gallery. Move/scale/rotate with the select tool. They get a **boil type + intensity** (Boil by default, None allowed) and an optional **posterize colors** (2 to 32 levels, off by default) for a crunchy, hand-made look.

### Rendering model
- Each drawing layer keeps an ordered list of **items** (strokes, fills, shapes, eraser strokes) as vectors plus parameters. Items are the source of truth, which is what makes undo/redo and re-rendering at any resolution possible.
- **Drawing order always holds** *(my call: anyone drawing expects a later stroke to sit on top)*. Each layer splits its items into **runs**: consecutive items with the same boil setting (boil type + strength). Each run rasterizes into one texture. Usually a layer is one or a few runs, since people draw many strokes with the same brush in a row. Eraser items cut every run beneath them in that layer. Textures re-render only when their run changes.
- Each displayed frame, the compositor runs each run's texture through its effect shader with the current boil frame. It composites runs in order within a layer, then layers bottom to top.
- If a layer passes a run budget (*builder's call*, about 8), the oldest runs bake. This is safe because effects depend only on the boil frame: each run is pre-rendered once per boil frame (2 to 8 frames), and those frames are cached as a flipbook. That keeps the frame cost flat.
- Fill works on what's visible on the current layer, without the boil (flood fill on the undisplaced render). The result is stored as a bitmap item that then boils like a stroke.

### Select tool (Jed's choice: whole strokes)
- On a drawing layer, you lasso with the pen. **Every item the lasso touches is picked up whole**: strokes, fills, shapes. Nothing is cut in half.
- The selection gets a box with handles to move, scale and rotate it. The change is stored as a transform on each item, so strokes stay sharp when scaled and undo is one step.
- Selection works on the current layer only. Selected items can be deleted, duplicated, or recolored to the current color.
- Eraser cuts stay where they are. Moving a stroke out from under an eraser cut uncovers the erased part. This follows from the vector model, and it's acceptable for a toy.
- On an image layer, the select tool transforms the whole image.

### Export
- **MP4:** Jed enters a length in seconds (any length, rounded to whole loops, see Boil timing), at 24 fps. Frames are rendered offscreen at full canvas resolution, encoded with H.264, and muxed. Because the boil cycle repeats, the video loops cleanly. Show a progress bar with cancel. Save via the Android share sheet (`navigator.share` with files) or fall back to a download.
- Also **PNG** of the current frame.
- Odd sizes: H.264 needs even dimensions, so round up by 1 px and pad with the background color.

### Storage and safety
- Projects in IndexedDB, with `navigator.storage.persist()` requested on first launch.
- Autosave after each change (debounced) and when the app goes to the background.
- **Save as file:** a `.boil` file (a zip of project JSON and image assets) for backups, plus import of the same.

### Colors *(proposed)*
- A curated palette of about 64 swatches in hue rows (skin tones, pastels, saturated colors, neutrals). A drawing palette, not a rainbow grid.
- An HSV picker for any color, the last 8 used colors, and a row of saved custom swatches.
- The eyedropper picks from the composited canvas.

## Left to the builder
- Exact noise function and shader details for each boil type, tuned by eye on the tablet.
- Stroke smoothing amount, texture stamps for crayon and pencil, sparkle density.
- Layer limit, max canvas size (suggest 4096 px on the long side), and memory budget.
- Whether pinch-rotate makes v1.
- Icons and visual style, which should match the cozy pixel-icon feel of the reference screenshot (`docs/reference/layout-reference.jpg`; WigglyPaint's new-canvas dialog is in `docs/reference/wigglypaint-new-canvas.jpg`).
- Repo and folder naming.

## Verification
- An S Pen side-button spike in Chrome on the tablet, first.
- Performance target: 60 fps compositing at 1080×1920 with 10 layers on the Tab S, and responsive drawing.
- Export check: a 10-second MP4 plays and loops cleanly in the Gallery and in a messaging app.
