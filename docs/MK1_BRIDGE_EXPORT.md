# MK1 bridge export

Roadmap step 2. One command writes an MK1 fighter and the sounds the game code plays for him as ScummBucketBridge
bundles (`animbundle/1` and `soundbundle/1`). Only Kano is set up so far, in `headless/mk1-bridge-fighters.json`.

```powershell
npm run export:mk1 -- --game "F:\Dev\MKEXT\FIXTURES\mk1\mk1" --out "F:\Dev\ROMMAGE\OUTPUT\Bridge\mk1-kano"
```

The game folder is only read. The output holds game art: the command refuses a folder inside a Git checkout, and replaces
an older export of its own only with `--replace`.

## What is proven

Run on the original files on 2026-12-22 and looked at frame by frame in contact sheets.

- **Pixels, order and loops.** 80 sequences from the 101 slots of `KANO_ANITAB`, using 163 distinct pictures.
  15 slots hold no animation. Slots with identical content share one sequence.
- **Placement.** A descriptor's x and y give the object position *inside* the picture, so a part is drawn at
  `object - (x, y)`. The victory pose shows it: torso and legs only meet this way. `multiPartFrameLosslessIr.ts` adds
  x and y instead, which puts parts in the wrong place. That older code is unchanged.
- **Moves inside a sequence.** `MULTI_ADJUST_XY` adds to the object position and negates x while the object is flipped.
- **Timer.** `main_` sets the game timer to 60 Hz, and `WAIT_FOR_TIMER` waits for it.

## What is estimated

- **Timing.** 25 sequences use a wait read from the code that starts the slot. The rest use 4 ticks, the most common wait.
  None were compared with a running game. Each bundle says which applies.
- **Some colours.** The knife uses `BLADE_P`, chosen by name. Kano pictures stored in shared files (stance, victory legs,
  lying down) use his own palette. The heart uses `BLOOD_P`, traced earlier in the code.
- **Flipped pictures.** They are mirrored around the object position. One pixel of error is possible.
- **English names.** Our reading of the original frame names in `MK1.EXE`, such as `KUPPERC1`. The original names are kept in
  each bundle.
