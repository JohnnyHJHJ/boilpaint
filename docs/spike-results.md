# S Pen spike results

Spike URL: https://johnnyhjhj.github.io/boilpaint/spike/pen.html

## What to test (Galaxy Tab + S Pen)

1. Draw with the pen tip. Note `pointerType`, `pressure`, `buttons` (expect 1).
2. Hold the S Pen side button while hovering and while drawing. Read the `buttons` value in the big readout.
3. Flip the pen to the eraser end, if it has one. Read `button` / `buttons`.
4. Rest a palm on the screen while drawing with the pen. Note whether touch events arrive (red paths) and their `width`/`height`.
5. Hover the pen above the screen (pointermove with `buttons` 0, tagged HOVER in the log); this matters for palm rejection.

Result: pending — default rule `buttons & 2` for side button, `buttons & 32` / `button === 5` for eraser end
