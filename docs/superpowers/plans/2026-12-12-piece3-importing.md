# Piece 3: importing — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans.

**Goal:** Fit / Fill / Original placement for pictures and videos, a crop box for pictures, the eraser on picture layers, and a home-screen "Import photo or video" button with a Match canvas shape.
**Spec:** docs/superpowers/specs/2026-12-12-ui-refresh-and-features-design.md §3

## Global Constraints
- Old drawings open unchanged; no new required fields (an erased picture just points at a new PNG asset).
- Video layers are never cropped or erased. "Open file" keeps opening .boil files and videos.
- Default placement is Fit.

## Review Focus
- A picture much smaller than the canvas with Fit is enlarged (stored at source size, drawn larger), not tiny.
- Fill with a very tall/wide picture: the layer is bigger than the canvas and centered; nothing crashes when it is later moved.
- Erasing a rotated / scaled picture layer cuts where the eraser went (matrix from canvas to bitmap pixels).
- Undo after erasing a picture restores it (the old asset id is still in the cache).
- Crop box can't be dragged off the picture or below a minimum size.

### Task 1: placement, match size, crop math (model)
- `placeSize(iw, ih, cw, ch, mode: PlaceMode): { w; h; x; y }` in `src/model/presets.ts` (`PlaceMode = 'fit' | 'fill' | 'original'`).
- `matchCanvasSize(iw, ih): [number, number]` long side 1920, aspect kept, clamped 16..4096.
- `src/model/crop.ts`: `CropRect`, `CropHandle`, `fullCrop`, `dragCrop(r, handle, dx, dy, iw, ih, min = 16)`.
- `src/model/image-erase.ts`: `imageEraseMatrix(transform, w, h, bw, bh): Mat2D` canvas → bitmap pixels.
### Task 2: picture import window (crop + placement) and video placement chips
### Task 3: eraser on picture layers
### Task 4: home-screen Import button + Match preset
### Task 5: ship
