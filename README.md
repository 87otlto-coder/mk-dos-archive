# MK DOS Archive / Extractor

A command-line extractor for the original MS-DOS versions of Mortal Kombat 1, 2 and 3. It reads a local copy of the games and is being built to deliver graphics, animations, stages, sounds and music through ScummBucketBridge, as libraries that can be browsed in ScummBucket.

> **Current plan (2026-12-22):** MK1 first, then MK2, then MK3. See [the active direction and roadmap](docs/EXTRACTOR_DIRECTION.md). The exporter to ScummBucketBridge does not exist yet; it is the next step.

The old browser application in `src/` is frozen. It is kept because the decoders it uses are the base for the extractor. The earlier MK2-first, wallpaper-first plan is history.

## Checks

Run `npm ci`, then `npm run lint`, `npm test` and `npm run build`. Tests that need the original games are skipped when no local copy is configured.

## Historical current-on-main checkpoint (P16)

- **P16 is the verified, consolidated Git-safe source checkpoint on main** (2026-11-06). P11 and earlier P6 remain in Git history; new extractor work continues on develop.
- MK2 original-file scanner: **5,108 unique assets / 83 P15 cumulative checks previously passed**, up from P11 5,053 / 40. The P12–P15 cycle adds 31 original PROBE/ACCLAIM intro frames, 15 native Mountain images, seven neutral stage-floor projections and two screenshot-witnessed Tomb/Portal floor previews.
- P16 independently verified the canonical 614-file ZIP and 13 critical source hashes (**643 input-identity checks**), and independently reran the preserved P11 baseline (**5,053 assets / 40 checks**; original P8–P10 ZIP hashes unchanged). The P15 complete decoder suite was **not rerun in P16**, since no decoder code changed.
- [P16 source CI](https://github.com/87otlto-coder/mk-dos-archive/actions/runs/42261497116) passed strict dependency install, syntax, forbidden-media audit, Vite build, TypeScript and Chrome source-offline startup. CI now covers main and develop.
- The user verified MK1/MK2/MK3 browser import, previews and exports at P11. Browser interaction with newly added P12–P15 records remains pending independent confirmation. Existing MK1/MK3 known extraction limitations remain unchanged.
- Index pixels and source provenance are preserved. Conditional screenshot colour is **not proof of live DAC palette ownership**; normalised floor views are **not complete 320×200 gameplay stages**; animation timing and world placement are not invented.
- Commercial game binaries and extracted copyrighted media are excluded. Remaining optional browser QA and stage research are tracked in [Issue #5](https://github.com/87otlto-coder/mk-dos-archive/issues/5).

Read [the active direction](docs/EXTRACTOR_DIRECTION.md), [PROJECT_STATUS.md](PROJECT_STATUS.md) and [repository preservation rules](docs/REPOSITORY_POLICY.md) before continuing development.

## Scope

**Active:** a command-line export from decoded MK1 assets to bridge bundles, then MK2 and MK3. **Deferred:** wallpapers, the scene editor, emulator capture and unrelated research. Preserve source provenance and label estimated colours, timing, names and placement.

Gameplay controls, combat/damage/collision behavior and full generalized game reassembly are **not** first-milestone goals. The original research workbench is to be preserved intact; any future extractor-only application should branch or copy from verified code rather than destructively slim down the research source.

## Source cadence and evidence

- Deliver one user-visible feature/output at a time; test the changed mechanism and inspect actual media.
- Consolidate and run broader regressions at meaningful checkpoints; the historical five-pass cadence is optional, not a reason to create research work.
- Provenance labels distinguish **verified**, **inferred**, **hypothesis**, **unknown**, and **implemented / validation pending**.
- A headless-verified pipeline must not be described as a browser-verified application.

## Original game files

This repository **does not distribute commercial game installations, game executables, extracted commercial artwork/audio, or emulator dumps**. A user's legitimately obtained local game installation is required for fixture-based verification. Never add those source files to version control.

## GitHub branch use

- `main`: the default branch.
- `consolidation/mk2-integration`: contains the earlier research and headless lines. Build on it until it is merged into `main`.
- Other branches are kept as history. See the [consolidation audit](docs/BRANCH_CONSOLIDATION_AUDIT_20261206.md).

## Project continuity

Start new sessions by reading [the active direction](docs/EXTRACTOR_DIRECTION.md), then the top of [PROJECT_STATUS.md](PROJECT_STATUS.md), and check the current GitHub branches and commit before making changes.
