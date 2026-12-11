# Video import and Print & scan Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Import a video as a layer that changes with each animation frame, and add a Print & scan look that makes
every animation frame feel printed, drawn on and rescanned.

**Architecture:**
- **The video layer.** A new `VideoLayer` stores one image asset id per animation frame. `atFrame` turns it into an
  image-like view (`asset` = that frame's id), so the compositor, thumbnails and the layers panel reuse the image-layer
  path.
- **Loading frames.** Video frames are decoded lazily through a small window cache, not all at project open.
- **Print & scan** lives in the compositor's final quad pass, next to the paper texture. It is driven by a pure model
  module (`sheetPose`, the grain offset). The sheet shift is applied only when the caller asks: during playback and in
  exports.

**Tech Stack:** TypeScript, Vite, Vitest (node, no DOM), WebGL2, `mediabunny` (already a dependency) for decoding,
IndexedDB via `idb`, `fflate` for `.boil` files.

**Spec:** `docs/superpowers/specs/2026-12-11-video-import-print-scan-design.md`

## Global Constraints

- No commits or pushes unless Jed asks. Leave the "Commit" checkpoints as stopping points to report, not commands.
- No audio anywhere.
- `MAX_ANIM_FRAMES` = 240, for every drawing.
- Frame rates are exactly the existing `ANIM_FPS` `[2, 3, 4, 6, 8, 12, 24]`. The import default is 8, or the
  drawing's fps if it already has more than one frame.
- One video layer per drawing.
- Print & scan sheet shift: up to 1% of `max(width, height)` and up to 1.5°, both times `strength / 100`. The shift
  shows only in playback and exports. While editing, only the grain and print tones show.
- Video frames are stored as JPEG at quality 0.85, scaled with `fitImageSize` to the canvas.
- Exports: when one pass of the animation is longer than the boil loop, the export unit is one pass of the animation.
- Text in the UI is plain and short, matching existing panels (`bp-panel`, `bp-row`, `chips`).
- Checks: `npx tsc --noEmit`, `npx vitest run`, `npm run build` must all pass at the end of each task.

## Review Focus

1. **Portrait phone clips** (rotation metadata, e.g. 1080×1920 stored as 1920×1080 + 90°): frames must come out
   upright. Task 8 tests `sampleSize` with rotation.
2. **A clip shorter than one frame at the chosen fps, or a zero/unknown duration**: import must refuse with a message,
   not create an empty layer. Task 8 tests `sampleTimes` returning `[]` and Task 9 shows the message.
3. **Importing into a drawing whose frame count is longer than the clip**: the last video frame holds to the end.
   Task 1 tests `addVideoLayer` padding.
4. **Undo right after an import, then closing the drawing**: the frames are deleted, and redo is impossible after close
   so nothing breaks. Task 3 tests `referencedAssets` ignoring dropped layers.
5. **Fast scrubbing across many frames**: frames arriving late for a cel that is no longer shown must not be shown or
   leak. Task 5 tests that the window evicts and closes bitmaps outside it.

---

### Task 1: Video layer in the model

**Files:**
- Modify: `src/model/types.ts`, `src/model/anim.ts`, `src/model/project.ts`
- Create: `src/model/video.ts`
- Test: `tests/model/video.test.ts`, `tests/model/anim.test.ts`

**Interfaces:**
- Produces:
  - `interface VideoLayer { kind: 'video'; id: string; name: string; visible: boolean; opacity: number; asset: string; frames: string[]; w: number; h: number; transform: Mat2D; boil: BoilSetting; posterize: number }`.
    In storage, `asset === frames[0]`. In an `atFrame` view, `asset` is that frame's id.
  - `Layer = DrawingLayer | ImageLayer | VideoLayer`.
  - `isVideo(l: Layer): l is VideoLayer` in `anim.ts`.
  - `MAX_ANIM_FRAMES = 240`.
  - In `src/model/video.ts`:
    - `videoLayerFor(p: Project, iw: number, ih: number, frames: string[]): Omit<VideoLayer, 'id' | 'kind'>`: like
      `imageLayerFor`, named `Video`, boil `{ type: 'none', strength: 0 }`, posterize 0.
    - `addVideoLayer(p: Project, layer: Omit<VideoLayer, 'id' | 'kind'>, fps: AnimFps): Project`. It:
      - removes any existing video layer (one per drawing);
      - inserts the new one at index 0;
      - adds a drawing layer above it if none exists above;
      - sets `anim.fps = fps` and `anim.count = max(count, frames.length)`;
      - pads `frames` with its last id up to `count`;
      - pads animated drawing layers to `count` with `[]`;
      - makes the drawing layer above the active layer.
    - `videoAssetsAt(p: Project, cel: number): string[]`: the frame ids of visible video layers at that cel.

- [ ] **Step 1: Write the failing tests** in `tests/model/video.test.ts`:
  - `addVideoLayer puts the video at the bottom with a drawing layer above`: `layers[0].kind === 'video'`, and the
    active layer is a drawing layer at index ≥ 1.
  - `addVideoLayer sets fps and count and pads short clips`:
    - a project with `anim.count = 10` plus a 4-frame clip gives `count === 10`, `frames.length === 10`, and
      `frames[9] === frames[3]`;
    - an 8-frame clip into a still drawing gives `count === 8` and `anim.fps === 12` when passed 12.
  - `addVideoLayer replaces an existing video layer`: there is exactly one `kind === 'video'` layer after two imports.
  - `atFrame shows each cel's frame`: `atFrame(p, 2).layers[0].asset === frames[2]`; `atFrame(p, 12)` wraps like
    drawings do.

  In `tests/model/anim.test.ts`:
  - `insertFrame holds the video frame`: after `insertFrame(p, 1, false, active)`, the video `frames[2] === frames[1]`
    and its length is `count`.
  - `deleteFrame and moveFrame keep video frames in step`.
  - `sanitizeAnim pads or trims video frames to count`.
  - `MAX_ANIM_FRAMES is 240`.
- [ ] **Step 2: Run** `npx vitest run tests/model` and confirm the new tests fail.
- [ ] **Step 3: Implement.**
  - Add the type and `isVideo`.
  - `atFrame`: also map video layers to `{ ...l, asset: l.frames[i] ?? l.frames[l.frames.length - 1] }`. Its early
    return checks animated *or* video layers.
  - `storeFrame`: set video layers back to `asset: frames[0]`.
  - `insertFrame`: always copy the neighbour for video. `deleteFrame` and `moveFrame`: treat video like animated
    drawing layers.
  - `sanitizeAnim`: pad with the last id, or trim.
  - `layerHasContent`: true for video.
  - Fix every `l.kind === 'image'` switch that no longer narrows (tsc will list them) by treating `'video'` like
    `'image'` where the code reads `asset`, `w`, `h` or `transform`.
- [ ] **Step 4: Run** `npx vitest run tests/model` and `npx tsc --noEmit`. Expect both to pass.
- [ ] **Step 5: Checkpoint.** Report; commit only if Jed asked.

### Task 2: Print & scan settings in the model

**Files:**
- Modify: `src/model/types.ts`, `src/storage/file.ts`
- Create: `src/model/scan.ts`
- Test: `tests/model/scan.test.ts`, `tests/storage/file.test.ts`

**Interfaces:**
- Produces:
  - `interface Scan { strength: number /* 0..100 */; edge: boolean }`. `Project.scan?: Scan`.
  - In `src/model/scan.ts`:
    - `scanOn(p: Project): boolean`: true when `scan` exists and `strength > 0`.
    - `sheetSeed(cel: number, boilFrame: number, count: number): number`: returns `cel` when `count > 1`, else
      `boilFrame`.
    - `sheetPose(seed: number, strength: number, w: number, h: number): { dx: number; dy: number; rot: number }`.
      It is seeded and deterministic. `|dx|, |dy| ≤ 0.01 * max(w, h) * strength / 100`, and
      `|rot| ≤ 1.5° (in radians) * strength / 100`.
    - `scanGrainOffset(seed: number): [number, number]`: a new spot in the 512 tile per seed, using the same rng as
      `paperOffset`.
    - `setScan(p: Project, scan: Scan | undefined): Project`.

- [ ] **Step 1: Write the failing tests:**
  - `sheetPose stays within the limits`: over seeds 0..500, at strength 100 on 1920×1080, `|dx| ≤ 19.2` and
    `|rot| ≤ 0.0262`. At strength 0, all three values are 0.
  - `sheetPose is the same for the same seed and differs between seeds`.
  - `sheetSeed uses the cel for animations and the boil frame for stills`.
  - In `file.test.ts`, `sanitizeProject keeps a valid scan and clamps strength`:
    - `{ strength: 150, edge: true }` becomes `{ strength: 100, edge: true }`;
    - a non-object scan becomes `undefined`.
- [ ] **Step 2: Run** `npx vitest run tests/model/scan.test.ts tests/storage/file.test.ts`. Expect FAIL.
- [ ] **Step 3: Implement** `src/model/scan.ts` and the scan sanitizing next to `paper` in `sanitizeProject`. Use
  `rng` the same way `paper.ts` does; export it from `paper.ts` or copy the six lines into `scan.ts`.
- [ ] **Step 4: Run** the tests and tsc. Expect PASS.
- [ ] **Step 5: Checkpoint.**

### Task 3: Files, saving and cleanup of unused frames

**Files:**
- Modify: `src/storage/file.ts`, `src/storage/db.ts`, `src/main.ts`
- Create: `src/model/assets.ts`
- Test: `tests/storage/file.test.ts`, `tests/model/assets.test.ts`, `tests/storage/db.test.ts`

**Interfaces:**
- Consumes: `VideoLayer` (Task 1).
- Produces:
  - `referencedAssets(p: Project): Set<string>`. It collects:
    - image `asset` ids;
    - every video `frames` id;
    - fill `mask` ids in drawing `items` and in every `frames` list.
  - `deleteAssetsExcept(projectId: string, keep: Set<string>): Promise<number>` in `db.ts`. It returns how many it
    deleted.
  - `saveBoilFile` writes only `referencedAssets(p)`.

- [ ] **Step 1: Write the failing tests:**
  - `referencedAssets finds images, video frames and masks in every frame`.
  - `referencedAssets ignores layers no longer in the project`.
  - `validLayer accepts a video layer and rejects one with no frames or non-string frames` (through
    `sanitizeProject`).
  - `saveBoilFile skips unreferenced assets` (open the zip with `unzipSync` and check its entries).
  - In `db.test.ts` (it already uses fake-indexeddb), `deleteAssetsExcept removes only unkept assets of that project`.
- [ ] **Step 2: Run** them. Expect FAIL.
- [ ] **Step 3: Implement.**
  - `validLayer` for `'video'`: `frames` is a non-empty array of strings of at most 240 entries; `w` and `h` are
    numbers; `asset` is a string.
  - Keep the `assets/<id>.png` entry name for every asset. Video frames are JPEG bytes under that name, and
    `createImageBitmap` sniffs the type. Note this in a comment.
  - In `main.ts`, when the editor session closes and storage is OK:
    `void deleteAssetsExcept(latest.id, referencedAssets(latest))`, and drop those ids from `blobs`.
- [ ] **Step 4: Run** the tests and tsc. Expect PASS.
- [ ] **Step 5: Checkpoint.**

### Task 4: Export length for long animations

**Files:**
- Modify: `src/model/anim.ts`, `src/export/mp4.ts`, `src/export/gif.ts`, `src/ui/export-dialog.ts`
- Test: `tests/export/plan.test.ts`, `tests/export/gif.test.ts`

**Interfaces:**
- Produces: `exportLoopFrames(p: Project): number`. With `anim = count * animHold(anim)` and
  `boil = loopVideoFrames(p.timing)`, it returns `anim` when `count > 1 && anim > boil`, else
  `projectLoopFrames(p)`. `planExport`, `gifImages` and the dialog's loop count use it instead of
  `projectLoopFrames`.

- [ ] **Step 1: Write the failing tests:**
  - `exportLoopFrames is one pass for a long animation`: 240 frames at 8 fps (hold 3) with timing `{hold: 3, frames: 7}`
    gives 720.
  - `exportLoopFrames keeps whole loops for short animations`: 2 frames at 8 fps with the same timing gives
    `projectLoopFrames(p)`.
  - `planExport rounds to the animation pass`: `planExport(p, 1).frames === 720`.
- [ ] **Step 2: Run** them. Expect FAIL.
- [ ] **Step 3: Implement** and switch the three callers. In the dialog, when the unit is an animation pass, the
  wording says "passes" instead of "loops".
- [ ] **Step 4: Run** the tests. Expect PASS.
- [ ] **Step 5: Checkpoint.**

### Task 5: Loading video frames on demand

**Files:**
- Create: `src/render/frame-window.ts`
- Modify: `src/main.ts`, `src/ui/editor.ts`, `src/render/brushes.ts` (the `AssetCache` type), `src/export/mp4.ts`,
  `src/export/gif.ts`
- Test: `tests/render/frame-window.test.ts`

**Interfaces:**
- Consumes: `videoAssetsAt` (Task 1).
- Produces:
  - `AssetCache` gains `ensure?(ids: string[]): Promise<void>`. Exports and the editor await it before showing a cel.
  - `class FrameWindow` with
    `constructor(load: (id: string) => Promise<ImageBitmap | null>, capacity: number)`:
    - `get(id): ImageBitmap | undefined`;
    - `ensure(ids: string[]): Promise<void>`: loads the missing ones and keeps the newest `capacity`, least recently
      ensured first out;
    - `close()`.
  - Evicted bitmaps are `close()`d. A load that finishes after its id was evicted, or after `close()`, is closed and
    not kept.

- [ ] **Step 1: Write the failing tests** with a fake loader returning objects that have a `close` spy:
  - `ensure loads only missing ids`.
  - `capacity evicts and closes the oldest`.
  - `a late load for an evicted id is closed and not kept`.
  - `close closes everything`.
- [ ] **Step 2: Run** them. Expect FAIL.
- [ ] **Step 3: Implement**, then wire it in.
  - **`main.ts`:**
    - `decodeAll` skips ids that appear only in video layers' frames.
    - `assets.get` falls back to the window.
    - `assets.ensure` uses a `FrameWindow` that loads through `decodeBitmap(blobs.get(id))`.
    - Capacity: `max(12, 2 × onion range + 8)`, at least 12.
  - **`editor.ts`:**
    - When the current cel changes, or onion skin or playback needs neighbours, call
      `deps.assets.ensure(ids for cur-1..cur+1, and cur..cur+6 while playing)`.
    - When it resolves and the cel still matches, `pushGL()` so the compositor uploads the texture.
    - While playing, read ahead so the next cel is ready before it is due.
  - **Exports:** `await assets.ensure?.(videoAssetsAt(p, cel))` before `comp.setProject(atFrame(p, cel), …)`.
- [ ] **Step 4: Run** the tests and tsc. Expect PASS.
- [ ] **Step 5: Checkpoint.**

### Task 6: Video layers on screen, in thumbnails and in the layers panel

**Files:**
- Modify: `src/render/compositor.ts`, `src/storage/thumb.ts`, `src/ui/layers-panel.ts`, `src/ui/editor.ts`
  (selection and transform of image layers)

**Interfaces:**
- Consumes: an `atFrame` view, where a video layer has `asset` set (Task 1).

- [ ] **Step 1: Implement.** Everywhere that handles `kind === 'image'` by reading `asset`, `w`, `h`, `transform`,
  `boil` and `posterize` also handles `'video'`. That covers:
  - compositor `setProject` and `drawLayer`;
  - thumbnails, which skip a missing bitmap;
  - the layers panel preview and its image settings (boil and posterize);
  - moving and scaling with the select tool.

  The layers panel labels a video layer "Video" with its frame count. Its Duplicate action is disabled (one video per drawing).
- [ ] **Step 2: Check in the browser.** Run `preview_start boilpaint-dev`. In the console, build a project with a
  3-frame video layer from three solid-color JPEG blobs via `addVideoLayer`, and open it. Flipping frames must show
  each color, and onion skin must work. Screenshot it.
- [ ] **Step 3: Run** tsc, vitest and the build. Expect PASS.
- [ ] **Step 4: Checkpoint.**

### Task 7: Print & scan in the renderer and the Paper menu

**Files:**
- Modify: `src/render/shaders.ts` (the quad fragment), `src/render/compositor.ts`, `src/ui/editor.ts`
  (`paperPanel`, the render call), `src/export/mp4.ts`, `src/export/gif.ts`
- Test: `tests/render/shaders.test.ts`

**Interfaces:**
- Consumes: `scanOn`, `sheetSeed`, `sheetPose`, `scanGrainOffset` (Task 2).
- Produces: `Compositor.render(boilFrame: number, view: View | null, opts?: { cel?: number; sheet?: boolean })`.

- [ ] **Step 1: Write the failing test**
  `quad shader declares the scan uniforms`: the quad fragment source contains `uScanK`, `uSheet`, `uEdge`.
- [ ] **Step 2: Run** it. Expect FAIL.
- [ ] **Step 3: Implement.** In the quad pass, when `scanOn(p)`:
  - **Grain.** The paper offset is `scanGrainOffset(seed)` instead of `paperOffset`. With Plain paper, use the Sketch
    tile at strength 35.
  - **Print tones.** Scale everything by `k = strength / 100`:
    - lift blacks to `0.08k`;
    - desaturate by `0.15k`;
    - apply a gentle S-curve;
    - darken ink where the grain is low, so it sits in the tooth.
  - **Sheet.** Only when `opts.sheet`: sample the composed picture through the inverse of `sheetPose` around the canvas
    centre. Outside the sheet, draw the "scanner bed": the background color darkened by 12%. When `edge` is on, add a
    soft 0.4%-wide shadow along the sheet's edge.
  - **Who passes what.** The editor passes `{ cel: cur, sheet: playing }`. Exports pass `{ cel, sheet: true }`.
    `readPixel` is unchanged.
  - **Paper menu.** Add a "Print & scan" section under the paper strength:
    - an Off/On chip, with On defaulting to strength 60, edge on;
    - a Strength slider (5–100);
    - an Edge Off/On chip.
- [ ] **Step 4: Check in the browser.** Draw a stroke on a 3-frame animation with Print & scan at 100:
  - While editing, the stroke stays under the pen (check `readPixel` and a screenshot).
  - While playing, frames shift and tilt by different amounts.
  - Export a PNG of cel 1 and compare it to a playback screenshot.
- [ ] **Step 5: Run** tsc, vitest and the build. Expect PASS.
- [ ] **Step 6: Checkpoint.**

### Task 8: Sampling and decoding a clip

**Files:**
- Create: `src/model/video-sampling.ts`, `src/media/video-decode.ts`
- Test: `tests/model/video-sampling.test.ts`

**Interfaces:**
- Produces:
  - `sampleTimes(start: number, end: number, fps: AnimFps, max = 240): number[]`. It returns
    `start + i / fps` for each `i` while that time is less than `end`, capped at `max`. It returns `[]` when
    `end - start < 1 / fps` or the duration is not finite.
  - `maxEnd(start: number, fps: AnimFps, duration: number, max = 240): number`, which is
    `min(duration, start + max / fps)`.
  - `sampleSize(w: number, h: number, rotation: 0 | 90 | 180 | 270, canvasW: number, canvasH: number): [number, number]`.
    It swaps the sides for 90 and 270, then applies `fitImageSize`.
  - `estimateBytes(frames: number, w: number, h: number): number`, which is `frames * w * h * 0.08` (rough JPEG size).
  - `probeVideo(file: Blob): Promise<{ duration: number; width: number; height: number; rotation: 0|90|180|270 }>`.
  - `decodeFrames(file: Blob, times: number[], w: number, h: number, onFrame: (i: number, jpeg: Blob) => void, signal: AbortSignal): Promise<void>`.
    It uses mediabunny: `Input` + `BlobSource` + `ALL_FORMATS`, `getPrimaryVideoTrack()`, and `CanvasSink` with
    `{ width: w, height: h, fit: 'fill' }` and `canvasesAtTimestamps(times)`. Each frame is encoded with
    `convertToBlob({ type: 'image/jpeg', quality: 0.85 })`.
    If the track can't decode (`canDecode()` is false), it falls back to a hidden `<video>` element: seek to each time,
    wait for `seeked`, then `drawImage`. It throws `AbortError` when aborted.

- [ ] **Step 1: Write the failing tests:**
  - `sampleTimes at 8 fps over 1 s gives 8 times starting at start`.
  - `sampleTimes caps at 240`.
  - `sampleTimes returns [] for a clip shorter than one frame or NaN duration`.
  - `maxEnd clamps to 240 frames' worth`: start 0 at 2 fps with a 300 s clip gives 120.
  - `sampleSize swaps sides for a rotated portrait clip`: `(1920, 1080, 90, 1080, 1920)` gives `[1080, 1920]`.
- [ ] **Step 2: Run** them. Expect FAIL.
- [ ] **Step 3: Implement** both files. `video-decode.ts` has no unit tests (it needs a browser) and is checked in
  Task 9.
- [ ] **Step 4: Run** the tests and tsc. Expect PASS.
- [ ] **Step 5: Checkpoint.**

### Task 9: The import window and where it opens

**Files:**
- Create: `src/ui/import-video.ts`
- Modify: `src/ui/editor.ts` (`fileInput.accept`, `importFile`), `src/ui/projects.ts` (Open file accepts video → new
  drawing), `src/ui/style.css`, `docs/tablet-checklist.md`

**Interfaces:**
- Consumes: `probeVideo`, `decodeFrames`, `sampleTimes`, `maxEnd`, `sampleSize`, `estimateBytes` (Task 8), and
  `videoLayerFor` and `addVideoLayer` (Task 1).
- Produces: `openVideoImport(file: Blob, p: Project, assets: EditorAssets, opts: { defaultFps: AnimFps; hasFrames: boolean }): Promise<{ layer: Omit<VideoLayer,'id'|'kind'>; fps: AnimFps } | null>`.
  Each decoded frame gets a `newId()` and is stored with `assets.putBlob(id, jpeg)` as it arrives. Its bitmap is not
  `put` (frames load through the window, Task 5).
  It returns `null` on cancel. Any frames stored before a cancel are not referenced, so Task 3 cleans them up.

- [ ] **Step 1: Implement the window**, a modal following the sketch in the spec:
  - **Preview:** a `<video>` preview, muted, with `playsInline`.
  - **Trim:** start and end range inputs that seek the preview. End is clamped by `maxEnd`; when it clamps, show
    "Up to 240 frames at this frame rate".
  - **Frame rate:** chips for `ANIM_FPS`.
  - **Summary:** a line reading `→ N frames · about X MB`.
  - **Warning:** when `hasFrames` and the fps differs, show "This drawing's timing will change to N fps".
  - **Buttons:** Cancel and Import.
  - **While importing:** a progress bar and Cancel, using an `AbortController`.
  - **Messages:** a clip too short says "That clip is too short". A decode failure says "That video did not open".
  - Revoke object URLs on close.
- [ ] **Step 2: Wire the entry points:**
  - **Editor:**
    - `fileInput.accept = 'image/*,video/*'`.
    - In `importFile`, when `f.type.startsWith('video/')`, open the import window. On a result, `commitProject`
      `addVideoLayer(...)` as one undo step.
    - The layer limit check applies.
  - **Projects screen:**
    - Open file also accepts `video/*`.
    - A video creates a new drawing whose size is the `CANVAS_PRESETS` entry closest in aspect ratio to the rotated
      clip.
    - It then opens the editor and immediately opens the import window with fps 8.
    - Cancelling still leaves the empty drawing open, which is ordinary.
- [ ] **Step 3: Check in the browser.** Make a test clip by exporting an MP4 from a 6-frame animation in the app (the
  export path already exists) and import it back:
  - frames match the source;
  - trim and fps change the count;
  - Cancel mid-import adds nothing;
  - undo removes the layer;
  - the frame strip shows the right count.

  Then check Print & scan on the video drawing during playback, and export a GIF.
- [ ] **Step 4: Update `docs/tablet-checklist.md`** with a new section: importing a phone video (portrait), trim, fps,
  drawing over it, Print & scan while drawing vs playing, export, and storage after deleting a video drawing.
- [ ] **Step 5: Run** `npx tsc --noEmit`, `npx vitest run` and `npm run build`. Expect all to pass. Reset the browser
  viewport.
- [ ] **Step 6: Checkpoint.** Report to Jed and ask before committing or publishing.
