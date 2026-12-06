# Branch consolidation audit — 6 December 2026

**Branch:** `consolidation/mk2-integration` (from `main` at `1e643b7`+ docs commits).
**Status:** consolidation merged and partially verified. **Not merged into `main`.** The owner reviews and decides.
**Scope:** owner-approved consolidation. No new decoders, research, UI or CI changes. MK1/MK3 code is preserved but not developed (SOP 2026-11-21 still applies).

## 1. Why this was needed

Before this branch, the repository's work was split into two unmerged lines:

| Line | Base | Contents |
|---|---|---|
| Research / legacy application | `develop` and descendants, forked 6 Nov at `c84acad` (P16) | P17–P91: per-stage MK2 sources, native stage ZIP (P82/P83), MK2 music provenance (P64), MK1/MK3 work, P51–P86 checkpoints, MK2 spelunks 001–010 |
| Headless product | `main` (P16) at 12 Nov, then `feat/headless-*`, split on 18 Nov at `0deaf71` into `feat/mk2-living-forest-wallpaper` and `feat/mk2-stage-assembly-source` | New Node/Python `headless/` engine, Living Forest wallpaper, stage discovery/palettes/timeline |

`develop` was 385 commits ahead of `main` and never merged. The research tips were 665–760 commits ahead.

**Root cause.** `headless/MIGRATION.md` (commit `48ff9c7`, 18 Nov) took `main`'s P16 checkpoint as its baseline. It migrated only P12 (intro LZW) and P13 (Mountain) and classified everything else as "deferred" or "retained on research branches". The P17–P91 work on `develop` was never considered for migration. The headless README coverage table records gameplay stages as VALIDATION PENDING and MK2 sound and music as Deferred.

The two headless product branches had also diverged from each other: the Living Forest wallpaper was not contained in the newer stage-assembly branch.

## 2. Branches merged (all 55 remote branches are now contained)

| Order | Branch | Result |
|---|---|---|
| 1 | `develop` | Conflicts (governance/docs only), resolved |
| 2 | `interim/p79-original-extraction` | Conflicts (governance only), resolved |
| 3 | `interim/p82-mk2-native-stage-pack` | Conflicts (governance + status), resolved |
| 4 | `research/spelunk-010-mk2-source-export-contract` | Conflicts (governance + status), resolved |
| 5 | `research/spelunk-20261118-final-execution-gate` | Clean |
| 6 | `research/p91-native-portable-gate` | Clean (code preserved; P91 stays paused) |
| 7 | `feat/mk2-living-forest-wallpaper` | Clean |
| 8 | `feat/mk2-stage-assembly-source` | Doc conflicts, resolved (see below) |
| 9–11 | `docs/mk2-creative-toolkit-priority-20261121`, `docs/chat-first-mk2-scenes-20261123`, `docs/future-scene-editor-20261127` | History only (`-s ours`): 0 lines unique to these branches; `main` already holds them as squashed commits |

All other remote branches (interim, CI, policy, research P89–P91, spelunk 001–009, `feat/headless-*`) were already ancestors of these tips. No source-code file conflicted in any merge.

## 3. Conflict resolutions

| File(s) | Resolution | Reason |
|---|---|---|
| `.github/workflows/p11-build-smoke.yml`, `.github/scripts/browser_retention.py` | Kept `main`'s version | AGENTS.md: do not alter Windows-only CI or retention. **See open decision 1.** |
| `AGENTS.md`, `README.md`, `docs/REPOSITORY_POLICY.md` | Kept `main`'s version | `main` holds the newer 21–27 Nov SOP text; the branch versions predate it |
| `docs/MK2_CREATIVE_TOOLKIT_SOP.md`, `AGENTS.md`, `README.md` (stage-assembly merge) | Kept `main`'s version | The branch lacked `main`'s 23/27 Nov chat-first and future-scene-editor sections and had no competing text |
| `PROJECT_STATUS.md` | `main`'s version on top; each merged branch's status appended verbatim as an appendix | Preserves the P17–P91 status records without overriding the active SOP |

## 4. Coverage: what the product line lacked (now present on this branch)

| Area | Research-line module(s) | Headless product line before consolidation |
|---|---|---|
| MK2 intro images | P12 `mk2IntroLzwP12` | Present (headless `engine.mts`, VERIFIED) |
| MK2 Mountain objects | P13 `mk2MountainSourceP13` | Present (headless `mountain.mts`, VERIFIED) |
| Armory / Dead Pool / Pit II palettes | P10/P82 docs, P23/P33/P34 | Partial: independently re-derived in `headless/stage_palettes.py` |
| Forest | P30, P32 | Partial: `forest-program.json` + Living Forest wallpaper recipe |
| Tomb, Portal | P27, P28, P59, P60, **P82/P83 native-width stage ZIP** | **Missing**. These are the SOP's milestone 3 stages |
| Tower, Cave, Battle, Arena, Armory tail | P29, P22, P24, P25, P35, P34 | Missing |
| MK2 source coverage / ordering | P17, P18, P19, P37, P38, P40, P43, `mk2NativeIndexedRows` | Missing |
| MK2 music provenance | P64 `mk2MusicProvenanceP64` | Missing (headless: "Deferred"). The SOP's milestone 2 |
| Asset search / directory gate / gallery | P55, P68, P57, P58 | Missing |
| MK1 / MK3 | P54, P65, P69, P70, P72, P76, P78, P80, MK1 audio | Missing (paused by SOP; now preserved) |

Individual module equivalence was checked for the stage, palette and audio families above. Other headless/legacy overlaps were not exhaustively compared; the two implementations coexist on this branch.

## 5. Verification performed (6 Dec 2026)

Environment: Linux, Node 22.23.5, Python 3.13. Original fixtures supplied by the owner in chat; ZIP SHA-256 prefixes MK1 `27123ee97d8d8a63`, MK2 `b68d4a6884b92760` (614 files, matching P16's canonical 614-file count), MK3 `f5794ad9e3a2056a`. Outputs were written to a private work directory, never to Git.

| Check | Consolidated branch | Original product branch (`0c9dc36`) |
|---|---|---|
| Headless Node suite, no fixture | 20 tests: 6 pass, 14 skip, 0 fail | identical |
| Headless Node suite, MK2 fixture | **20/20 pass**, 0 skip | identical |
| Headless Python stage tests, MK2 fixture | 11 pass, 5 skip (private baselines), 0 fail | identical |
| P13 independent Mountain verifier | **PASS, 2,198 checks**, 15 records | same |
| **P51 cumulative checkpoint** (MK1+MK2+MK3 originals) | **PASS**: census MK1 2,656 / MK2 5,369 / MK3 9,186; 25 standard suites; 12 independent image families | n/a (P51 code absent on product branch) |

The P51 census matches the counts recorded on `develop` exactly, so the merged research code behaves as it did on its own branch.

**Not run / BLOCKED here**
- `npm ci`, `tsc --noEmit`, `vite build`, `vitest`: the package registry was unreachable from the audit environment. **Must be run on Windows.**
- P86 checkpoint: refuses non-Windows by design (`sys.platform == "win32"`) and requires real Chrome.
- P61 checkpoint: refuses to run unless the branch is named `develop`, a P79–P81 branch or the P86 consolidation branch. Not bypassed. **See open decision 2.**
- Skipped headless tests that need private exports (`MK2_PIT_BASELINE`, `MK2_BLIND_BASELINE`, `MK2_P82_ARCHIVE`, P9/P10 references).
- Re-rendering Living Forest Wallpaper v0.1 and a stage-assembly preview, and visual inspection.

## 6. Open decisions for the owner

1. **CI regression coverage.** `develop`'s `p11-build-smoke.yml` ran ~270 extra lines of syntax/regression checks for P21–P88 (`verify-mk2-p22-cave.cjs` and so on). `main`'s slimmer workflow was kept, so those checks no longer run in CI for the merged code. Restoring them is a CI change and needs explicit approval under AGENTS.md.
2. **Checkpoint branch guards.** P61 (and possibly other checkpoints) hard-code accepted branch names. Either run them from a branch named as they expect, or approve a small change adding `consolidation/mk2-integration`.
3. **Duplicate implementations.** Headless and legacy code now coexist for Armory/Dead Pool/Pit II palettes and Forest. Decide which becomes canonical before Phase 2 wiring.
4. **Promotion.** Whether and when to merge this branch into `main`.

## 7. Recommended next steps (in order)

1. On Windows: `npm ci`, `npm run lint`, `npm run build`, `npm test`; rerun P86 and the skipped private headless tests; re-render Living Forest v0.1 and compare.
2. Resolve decisions 1–3.
3. Phase 2 per the SOP: MK2 audio using P64 and the O94D/O109 material, then Tomb and Portal wallpapers using the P82/P83 native stage layers and the headless stage-assembly preview.
