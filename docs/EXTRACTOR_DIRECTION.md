# Extractor direction

**Approved by the owner on 2026-12-22.** This is the active plan. It replaces the priorities and scope in
[MK2_CREATIVE_TOOLKIT_SOP.md](MK2_CREATIVE_TOOLKIT_SOP.md) (MK2 only, Living Forest wallpaper first) and in every older
status file, handoff and checkpoint. The factual results in those documents still stand as history.

## Goal

Extract the graphics, animations, stages, sounds and music from the original MS-DOS versions of Mortal Kombat 1, 2 and 3
with a command-line tool, and deliver them through ScummBucketBridge as libraries that can be browsed in ScummBucket.

- The extractor has no interface of its own.
- The old browser application is frozen. Keep it building, but do not extend it.
- The game order is MK1, then MK2, then MK3.
- Wallpapers and the future scene editor are not scheduled. Their recipes and requirements are kept.

## Roadmap

Work on one step at a time. Every step after the first ends with something the owner can open in ScummBucket.

| Step | Work | Done when |
| --- | --- | --- |
| 1. Clean base | Start from the consolidated code, save unpushed work, fix the failing checks, replace old instructions | The type check and tests pass on a clean copy |
| 2. First export | One command that writes bridge bundles, starting with one MK1 fighter and a few sounds | The fighter can be browsed and its sounds played in the ScummBucket Workbench |
| 3. Everything already decoded | Export all decoded frames, pictures, sounds and playable music. Label grey items as grey | Each game opens as its own library with a coverage report |
| 4. Quick gains | MK1 title, story and ending pictures, then MK2 fighter colours, tiled screens and stage pictures | The results look right to the owner, not only to the tests |
| 5. Animations | Turn MK1 sequences into named moves, then decode the MK2 and MK3 tables | Basic moves play in the right order, with timing labelled confirmed or estimated |
| 6. MK3 fighter colours | Match the colour tables in the program to fighters | Every playable fighter has believable colours |
| 7. Full stages | Assemble full-width stages with separate layers | Each stage matches a reference picture of the game |
| 8. Leftovers | MK1 music, remaining MK2 files, MK3 dragon-logo format | Each is solved, or recorded as unsolved with a reason |

### Step 8, item by item (2026-12-26)

| Item | State | Result or reason |
| --- | --- | --- |
| MK1 music: where each piece plays | Solved | Read from MK1.EXE; 001 to 01F, each with its own label |
| MK1 `ICON`, the last 680 bytes of picture data | Solved | One new picture. That it is a menu marker is estimated |
| MK1 `SAMPLES.DAT` | Solved as data | 53 sounds: 45 proven and 6 estimated copies of WAV files, 2 without a counterpart. What those 2 were for is unknown, because nothing in the program names the file |
| MK1 songs in `ADLIB.DRV` and `ROLAND.DRV` | Notes solved | Ten songs as MIDI and as our own rendering. Tempo and instruments are estimated, because the program that set the timer is not in this edition |
| MK2 `MONKS.GRA` | Solved | 14 empty pictures |
| MK2 start of `CAVE.GRA` and grey pictures in `FONTS.GRA` | Solved | 51 pictures of MK1, with names, sizes and colours |
| MK2 sounds without a name | 86 of 89 named | 37 proven by the program, 49 estimated from the file name. `OHMAW`, `SKB1L` and `SKB2L` stay unknown: no use and no telling name |
| MK3 dragon logo | Format solved, speed unsolved | 216 pictures. The program sets no speed, so 15 a second stays our choice |

Nobody has listened to the sounds and songs to check them.

## What counts as done

- Label every result **proven**, **estimated** or **unknown**. Proven means it was run on the real game files and the
  output was looked at or listened to.
- A passing test is not enough for graphics or sound. Show the owner a sample.
- Report coverage as distinct frames and the share of file data decoded. Never count colour variants or undecoded data
  as extra assets.
- Say when colours, timing, names or placement are estimated, and carry that label into the exported bundle.
- Treat completeness claims in older documents as unproven until they are run again.
- Keep original pixels, masks, samples and music events intact and separate from any presentation choice.

## Limits

- Never put game files, extracted art or sound, or bundles made from them in Git, CI, uploads or public pages.
- Do not start emulator, debugger or memory-capture research (including P90/P91) without the owner's approval.
- If an unknown format blocks a step, record what is known and move on.
- Do not edit the ScummBucket repository from this project without the owner's approval.
- The Actions, retention and P77/P78/P80 protection rules in [AGENTS.md](../AGENTS.md) still apply.

## Checks

```powershell
npm ci
npm run lint
npm test
npm run build
```

`npm test` runs the Vitest suite and then the `headless/` tests, which use Node's own test runner. Tests that need the
original games are skipped unless `MK2_DOS_FIXTURE` points at a local MK2 folder. The Python stage tests run separately:
`headless/test-stage-components.py`, `test_stage_discovery.py`, `test_stage_palettes.py` and `test_stage_timeline.py`.

## Known overlap

The original application code and the newer `headless/` folder both handle parts of MK2. Neither has been chosen as the
single route. Leave the overlap alone until MK2 work starts.
