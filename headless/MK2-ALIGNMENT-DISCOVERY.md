# MK2 stage alignment and component discovery

The diagnostic headless command reads the original DOS fixture, checks its
EXE and GRA identities, and writes a source-safe JSON manifest plus private
grayscale atlases, individual 320×200 setup previews, and lossless indexed
component planes. Each manifest lists the index/mask PNG filenames and
SHA-256 hashes of their decoded row-major bytes. The mask uses 255 for
painted pixels, including index zero. Existing output directories are refused. Modes 1, 2 and
other are conditional source branches. The previous wallpaper recipes
remain the reference for their creative framing.

The [stage palette exporter](MK2-STAGE-PALETTES.md) consumes these manifests
and lossless planes. Its enriched manifests record the authenticated setup
palette pointers and preview decisions alongside the original plane hashes.

## Pass 1 · Alignment

Coordinates use half-open boxes and positive-down Y. Each setup retains its
signed source origin and native canvas. The visible bound comes from the
command paint mask, including painted index zero. The anchor is the
visible top left in setup space. Its world position is the source origin
plus the local anchor. Trimming the source and placing it at that world
anchor yields the same coverage as projecting the full source canvas.
Viewport clipping occurs afterward. Initializer X uses the existing
per-channel horizontal value. The viewport starts at the existing
initializer Y operand. An explicit packed-floor draw supplies a separate
floor reference when present. Missing floor references remain null.

| Stage, mode 2 | Source and initializer evidence |
| --- | --- |
| Dead Pool | Chain-and-hook setup 0x16330 starts at source Y −74. Its first painted row is local Y 40, giving world Y −34. A crop placed at the old origin would move its artwork up by 40 px. The anchored preview retains 2,277 painted pixels and matches a direct untrimmed projection exactly. The other chain setups have 45 px and 4 px of top padding. |
| Armory | Setup 0x1691a begins at source Y 48 and visible Y 54. Uncompensated trimming would shift it up 6 px. Its visible bottom is world Y 160 exclusive. The separate floor command begins at world Y 159, viewport Y 156, and requests 56 source rows. The 200-row viewport has room for 44 of those rows. The other two architectural setups have zero top padding and different origins. |
| Pit II | The distant bridge setup 0x18b7a uses source Y 32 and visible Y 37. The existing 896-wide v3 wallpaper uses a creative source-canvas Y of 58, yielding visible Y 63 before viewport clipping, a 26 px shift. The foreground support setup extends to world Y 918, well below the 200-row viewport. Cropping accounts for this loss of visible support height. The source planes match P9/P10. |

## Pass 2 · Discovery

| Stage, mode 2 | Setups | Tiles | Packed floors | Sequence frames |
| --- | ---: | ---: | ---: | ---: |
| Dead Pool | 4 | 25 | 0 | 0 |
| Armory | 3 | 18 | 1 | 12 |
| Pit II | 6 | 28 | 0 | 14 |

The manifest records descriptor offsets, GRA byte ranges, source hashes,
setup and control relationships, position and coverage, atlas component IDs,
and original sequence relationships where a qualified source list exists.
Coverage and relative bounds suggest candidate roles. Roles remain UNKNOWN
when no independent evidence establishes their meaning. Unassigned byte
ranges remain in the manifest, including the spans absent from reduced modes.

- **Dead Pool acid surface · UNKNOWN.** Mode 2 has no packed-floor draw.
  Its 25 referenced setup streams cover the GRA byte span. The atlas shows
  the main masonry band and three chain/hook layers, with no separately
  identified acid surface. Coverage establishes ownership of those bytes
  by the decoded streams. Acid pixels could still belong to a decoded
  tile or a contribution outside the inspected GRA/setup path.
- **Armory architecture · VERIFIED STATIC extraction, HYPOTHESIS roles.**
  The atlas exposes support columns and weapons in 0x16908, frieze and
  weapon-rack shapes in 0x1691a, and tall wall panels in 0x1692c. Modes 1 and
  other select two setups, leaving 53,236 GRA bytes unassigned compared
  with mode 2. Initializer clipping and reduced mode selection provide
  concrete explanations for partial architecture. The cause of every
  omission in the earlier preview remains VALIDATION PENDING.
- **Pit II bridge alignment · VERIFIED STATIC source, UNKNOWN live
  placement.** P9/P10 indexed bytes and masks match for all six setups
  and fourteen frames. The 26 px v3 placement change is creative. The
  initializer diagnostic does not qualify a final actor or bridge anchor.

## Direct comparison with the private blind trial

Visually checked both stored v02 center views, the DOS-derived atlases and
representative initializer viewports, and the Pit II v3 still. The verification
command below also checks the stored center views against their parent PNG
crops, compares indexed planes, then measures the old and new positions before
occlusion. RGB/palette and final draw order remain unqualified.

- **Dead Pool:** all three shared setup planes and 24 tiles match exactly.
  Setup 0x16342 and one tile at GRA byte 127,136 were absent from the old
  inventory. The added setup contributes 1,017 painted pixels in the
  conditional viewport before occlusion. The old chain canvas was top-aligned,
  which left its first painted row at Y 40. The initializer places that row
  at viewport Y −37 before clipping and retains 2,277 painted pixels.
- **Armory:** all three old architecture planes, all 18 tiles, and the packed
  floor match exactly. No static setup was missing from the mode 2 baseline
  inventory. The frieze was bottom-aligned at source-canvas Y 88, placing its
  first painted row at Y 94. The initializer places it at viewport Y 51.
  Both projections retain 8,779 frieze pixels before occlusion. The old
  rendered center view shows only fragments of that architecture, so
  composition and occlusion remain relevant. Final runtime draw order is
  UNKNOWN. Discovery adds 12 ordered animation frames to the baseline census.
- **Pit II:** P9/P10 remain the indexed comparison. The v3 still and recipe
  show the creative lowering of the distant bridge relative to source Y.

## Windows PowerShell

Run from a source checkout with the integration branch checked out. Use Node 24 and
Python with Pillow. Output leaf directories must be new.

```powershell
# Run from the repository root.
$env:MK2_DOS_FIXTURE = 'C:\path\to\local\mk2'
$env:MK2_P82_ARCHIVE = 'C:\path\to\local\validation\P82-LAYERS.zip'
$env:PYTHONDONTWRITEBYTECODE = '1'
$private = 'C:\path\to\local\validation\alignment-discovery'
foreach ($stage in 'dedpool', 'armory', 'pit') {
  foreach ($mode in '1', '2', 'other') {
    python .\headless\stage_discovery.py $env:MK2_DOS_FIXTURE $stage $mode (Join-Path $private "$stage-$mode")
    if ($LASTEXITCODE -ne 0) { throw "Discovery failed for $stage mode $mode" }
  }
}

node --test .\headless\test.mts .\headless\source-sprites.test.mts .\headless\source-program.test.mts .\headless\stage-setup.test.mts
python .\headless\test-stage-components.py -v
# For P9/P10 parity, set MK2_PIT_BASELINE to the private folder with
# layers.zip and actors.zip produced by headless/wallpaper/pit-ii/extract-pit.cjs.
# Set MK2_BLIND_BASELINE to the private v01 ZIP under FIXTURES.
python .\headless\test_stage_discovery.py -v
python .\headless\compare_blind_stage_baseline.py $env:MK2_DOS_FIXTURE $env:MK2_BLIND_BASELINE
```

Verified on Node 24.20.0 and Pillow 13.0.0. The original-fixture runs
passed 20 Node tests, two P82 projection tests and six discovery tests,
including the optional Pit II and blind archive baseline checks. The fixture outputs cover
nine stage/mode combinations.


## Integration validation

The local Pit II checkpoint is on `feat/pit-ii-fixed-wallpaper` at
`7084d020033276f3bafa7ff964de7149b6d1f489`. The primary local branch
`feat/headless-mk2-stages` was at `0deaf71ee66f9dbf8b06ae63f684620381891dcf`.
The integration branch descends from the Pit II checkpoint. The primary
checkout and fixture files were read-only for this session.

The original-free run passed six Node tests, one P82 test and two
discovery tests, with fixture-dependent cases skipped. With fixtures
enabled, the corresponding runs passed 20, two and six tests with zero
skips. Reduced-mode tests pin the unassigned ranges for all three stages.
The deterministic export test checks the PNG plane round trip, identical
output from a repeat export, and refusal to overwrite.

The comparisons use the existing headless diagnostic projection and
earlier creative renders. The wallpaper compositor consumes creative
scene recipes and has no adapter for discovery manifests. Its output does
not establish initializer draw order or native palette. The next pass
should add a manifest-to-recipe adapter that separates supported source
draw relationships from explicit creative choices. Validate the adapter
on these same three stages before selecting a new blind stage.
