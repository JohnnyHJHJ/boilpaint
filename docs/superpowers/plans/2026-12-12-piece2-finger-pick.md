# Piece 2: finger long press picks a color — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans.

**Goal:** One finger held still on the canvas ~450 ms starts the eyedropper (loupe follows the finger, lift keeps the color).
**Spec:** docs/superpowers/specs/2026-12-12-ui-refresh-and-features-design.md §2
**Architecture:** a pure, time-injected `FingerHold` in `src/input/finger-hold.ts`; the editor arms it on a one-finger touch, fires it from a timer, and routes moves to `pickAt` while picking.

## Global Constraints
- Same HOLD_MS (450) and slop (8 CSS px) as the pen hold. Palm rejection and pen-near ignoring unchanged (they run before onTouch).
- Moving past the slop before the hold is a pan; a second finger cancels; the pen coming down cancels.

## Review Focus
- A pan that starts slowly (under slop for 450 ms, then moves) becomes a pick, not a pan — accepted per spec (held still = pick).
- Two-finger undo tap must still work (second finger lands inside 450 ms → no pick).
- After a pick, lifting the finger must not fire a tap gesture or leave the view panned.

### Task 1: FingerHold + editor wiring
**Files:** Create `src/input/finger-hold.ts`, `tests/input/finger-hold.test.ts`; Modify `src/ui/editor.ts`.
- `class FingerHold { down(id,x,y,t,fingers): boolean /*armed*/; move(id,x,y): 'pick'|'none'; due(t): boolean; up(id): boolean /*was picking*/; cancel(): void; readonly picking: boolean }`
- Tests: arms on one finger; second finger disarms; moving > slop disarms; due() before 450 ms false, at 450 true once; moves while picking return 'pick' only for that finger; up returns true when picking and resets; cancel resets.
- Editor: arm on touch down, timer → `due(performance.now())` → `gesture.cancel()`, pick at the finger, vibrate; touch moves while picking → `pickAt`; up/cancel → end, redraw. Loupe draws while finger-picking.
- Ship: npm test, build, push to main.
