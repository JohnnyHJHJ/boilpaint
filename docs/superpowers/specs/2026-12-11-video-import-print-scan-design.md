# Video import and Print & scan — design

Date: 2026-12-11. Status: ready for approval.

## Why

Jed wants to bring a video into Boilpaint and draw over it frame by frame. The footage stays in the finished piece:
the drawing sits on top of it and the export (MP4 and GIF) shows both.

Jed also wants a tactile, physical "scrapbook" feel. In their words: as if they printed each frame, drew on it,
then rescanned it, like Vox animations. This look works on any animation, with or without video.

## Goals

- Import a video clip as a layer whose picture changes with each animation frame.
- On import, choose the frame rate the clip is sampled at (fewer frames = choppier, hand-made, less storage) and trim
  it to a start and end.
- No audio anywhere.
- A **Print & scan** look for any animation. Each animation frame is its own printed sheet:
  - its own patch of paper grain;
  - printed-looking tones (slightly flat and faded colors, blacks not fully black, ink sitting in the grain);
  - rescanned slightly off: a small random shift and tilt of the whole picture (footage and drawn lines move together);
  - an optional faint edge or shadow where the sheet doesn't line up with the frame.
- One strength slider, from subtle to messy.
- Grain and print tones show live while drawing. The per-frame sheet shift shows in playback and in MP4, GIF and PNG exports.

## Non-goals

- Audio, in import or export.
- Keeping the original video file, or re-trimming or re-sampling after import (delete the layer and import again).
- Editing the footage: crop, color correction, speed changes.
- More than one video layer per drawing (v1).
- Clips longer than the frame limit (see below). The trim is how you choose the part you want.

## Anti-goals (failure even if it "works")

- Flipping through frames, onion skin or playback stutters because frames load slowly.
- The tablet runs out of memory with a long clip (every video frame held in memory as a full-size bitmap at once).
- With Print & scan on, the footage still looks crisp and digital, or the drawing shifts while the footage doesn't.
- The import window is confusing, or importing gives no progress and cannot be cancelled.

## Constraints

- Runs on a Galaxy Tab in the browser as an installed PWA. Offline, no server.
- Today an animation has at most 48 frames (`MAX_ANIM_FRAMES`), at 2, 3, 4, 6, 8, 12 or 24 fps (`ANIM_FPS`, each
  dividing `VIDEO_FPS` 24).
- Assets are Blobs in IndexedDB (`putAsset`), keyed `projectId/assetId`, and saved inside `.boil` files.
- `mediabunny` is already a dependency (MP4 export) and can also decode video.
- The paper texture is applied in the compositor's final quad pass (`Compositor.render` → `uPaper*` uniforms), after
  compositing, so the eyedropper (`readPixel`) still reads the true colors. Export uses the same `render`.

## Approaches considered

**Storing the video**

- **A. Each sampled frame saved as a picture (chosen).** Decode once on import at the chosen fps, shrink to the
  canvas, store each frame as an image asset. Scrubbing, onion skin, playback and export stay as fast as a normal
  drawing. Cost: storage, about 50–150 KB per frame (a 240-frame clip ≈ 12–36 MB).
- **B. Keep the original file, decode frames on demand.** Much less storage, but seeking is slow and stuttery on a
  tablet, especially when flipping frames to draw, and complicates export and onion skin.

**Applying Print & scan**

- **Final render step (chosen).** Extend the compositor's final pass where paper is already applied. Works on any
  animation, live and in export.
- Baking the look into the video frames on import was ruled out: it wouldn't touch drawn lines or plain animations,
  and couldn't be adjusted later.

Jed picked A plus the final render step.

## Design

### Model

- New layer kind:
  ```ts
  interface VideoLayer {
    kind: 'video'; id; name; visible; opacity;
    frames: string[];   // one asset id per animation frame
    w; h; transform: Mat2D;          // like ImageLayer
    boil: BoilSetting; posterize: number; // like ImageLayer
  }
  ```
  `Layer = DrawingLayer | ImageLayer | VideoLayer`. Its `frames` stays the same length as the animation's frame count,
  like an animated drawing layer's.
- Frame operations (`insertFrame`, `deleteFrame`, `moveFrame`, duplicate) treat the video layer like an animated
  layer. A new or duplicated frame repeats the neighbouring video frame (holds it). *(Builder's call noted: holding
  beats leaving a blank gap in footage.)*
- `MAX_ANIM_FRAMES` rises from 48 to **240** for all drawings (10 s at 24 fps, 30 s at 8 fps, 2 min at 2 fps).
- New project field `scan?: { strength: number /* 0..100 */; edge: boolean }`. Absent or strength 0 = off.
- `.boil` save/open and `sanitizeProject` handle both: video frames are ordinary assets; an unknown or broken video
  layer is dropped like a broken image layer.

### Importing a video

- Entry points:
  - the existing image import button also accepts video files;
  - on the drawings list, picking a video in "Open file" creates a **new drawing from the video**, sized to the
    clip's aspect ratio at the app's usual canvas size.
- An import window opens before anything is added:
  ```
  ┌ Import video ──────────────────────┐
  │ [ preview of the clip ]            │
  │ Start ──●────────●── End    0:04   │
  │ Frame rate  [2][3][4][6][8][12][24]│
  │ → 32 frames · about 3 MB           │
  │             [Cancel] [Import]      │
  └────────────────────────────────────┘
  ```
  - Default frame rate: 8 fps (the app's default), or the drawing's current fps if it already has frames.
  - The end handle can't go past 240 frames' worth at the chosen fps. The window says so when it clamps.
  - The storage estimate is a rough number.
- Import shows a progress bar with Cancel. Cancelling stores nothing.
- Frames are decoded at times `start + i / fps`, scaled to fit the canvas like `importImage`, and encoded as
  JPEG or WebP at about 0.85 quality. Video has no transparency, so PNG is wasted space.
- After import:
  - the video layer goes at the bottom of the layer stack, with a drawing layer above it;
  - the drawing's fps becomes the chosen fps;
  - the frame count becomes max(current count, video frames). If the drawing is longer than the clip, the video's
    last frame holds to the end.
  - If the drawing already had frames at a different fps, the window warns that its timing will change.
- The whole import is one undo step.

### Showing video frames (memory)

- Video frames are not all decoded into memory. The editor keeps a small window of decoded bitmaps around the current
  frame (the current frame, onion-skin neighbours and a few ahead for playback) and drops the rest.
- Playback and export read ahead so they don't wait on decoding.
- The compositor treats a video layer as an image layer showing `frames[cel]`.

### Print & scan

- Lives in the Paper menu (where paper type and strength already are): a **Print & scan** toggle, a **Strength**
  slider, and an **Edge** toggle.
- Applied in the compositor's final quad pass, after compositing (so the eyedropper still reads true colors):
  1. **Sheet shift.** The whole composed picture is offset and rotated by a seeded random amount per animation frame.
     At full strength that's up to about 1% of the canvas size and about 1.5°. It holds steady through that frame's
     boil frames.
  2. **Grain.** The paper patch changes per animation frame. If the drawing's paper is Plain, Print & scan uses a light
     Sketch grain so there is always some tooth.
  3. **Print tones.** Blacks lift slightly, saturation drops a little, a gentle contrast curve, and dark ink is
     modulated by the grain height so it sits in the paper.
  4. **Edge.** Where the shifted sheet leaves the frame, a slightly darker "scanner bed" shows, with a soft shadow along
     the sheet's edge.
- For a still drawing (one frame), the sheet changes per boil frame instead, so it still feels rescanned.
- **The sheet shift shows only in playback and export (Jed's choice).** While drawing, the sheet sits straight, and
  only the grain and print tones show. That way tracing lines up exactly. The pen, the live stroke, onion skin and the
  eyedropper all work in unshifted canvas coordinates. Pressing play or exporting adds each frame's shift, and the
  footage and lines move together.
- `render` needs to know the animation frame (cel). Today it gets only the boil frame, so the cel is passed in, or
  set alongside `setProject`.
- Exports go through the same `render`, so MP4, GIF and PNG match the screen.

### Export length *(builder's call)*

Exports today round to whole loops of both boil and animation (`projectLoopFrames`). With up to 240 frames, that can
mean exports of several minutes. Video footage isn't a seamless loop anyway. So when the animation is longer than the
boil loop, the shortest export is one pass of the animation and the boil may be cut mid-loop. The export dialog counts
passes of the animation rather than boil loops in that case. Short animations keep today's whole-loop rule.

### Cleaning up unused frames *(builder's call)*

Nothing deletes assets today, and every asset under a project is loaded when it opens and saved into `.boil` files.
A retried or undone video import would leave 12–36 MB behind each time. So:

- When a drawing is closed (undo history is in memory only, so nothing can need them afterwards), assets that no
  layer or item refers to are deleted from IndexedDB.
- `.boil` save writes only referenced assets.
- Opening a drawing does not decode video frames up front (see "Showing video frames"); they load on demand.

## Left to the builder

- The video decoding path: mediabunny's decoding sinks, with a `<video>`-element seek fallback if WebCodecs decoding
  isn't available on the device.
- Exact shader math and default numbers for Print & scan, within the look described above.
- The size of the decoded-frame window and the read-ahead strategy, within the memory anti-goal.
- JPEG vs WebP, and how the import window's preview scrubs.
- Tests: model functions (frame ops with video layers, sanitizing, the 240 limit) and the frame-time sampling math get
  unit tests. Shader output and import are checked in the browser.
- Adding the new checks to `docs/tablet-checklist.md`.
