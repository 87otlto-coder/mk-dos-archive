# DOS MK2 stage palette extraction

The headless exporter reads an existing discovery manifest, verifies its decoded
index and mask hashes, and writes private RGBA components, atlases, a static
320 × 200 initializer preview and an enriched component manifest. The source
planes stay in the discovery directory. `palettes.json` carries the original
words, indexed RGB values, exact source spans, record hashes and comparison
export results.

| Stage | Setup palette table, Object 2 | Physical record in MK2.EXE | Colour indices | Qualified pointer slots |
| --- | --- | --- | --- | --- |
| Armory | 0x1693E | 0x89282–0x89324 exclusive | 1–80 | 0–6 |
| Dead Pool | 0x1AE98 | 0x8913E–0x891E0 exclusive | 1–80 | 0–6 |
| Pit II | 0x18D40 | 0x895AC–0x89650 exclusive | 1–81 | 0–9 |

The Armory and Dead Pool addresses 0x1687E and 0x1AE38 are in their
initializer data. The stage setup record's +0x0E relocation leads to the
actual palette pointer table. Every qualified slot in each table points to
the same stage record. Modes `1`, `2` and `other` select different sets of
layers. All selected setups for a given stage lead to the same record.
Neither their conditional selection nor the raw control field establishes
the live VGA palette bank. Dead Pool raw control values 14 and 15 exceed the
qualified seven-slot table. The layers and tiles with those controls use the
setup-linked record as a preview candidate, with unresolved control links
preserved in the manifest.

## Encoding and confidence

Each record begins with a little-endian 16-bit count followed by that
many little-endian packed RGB555 words. The O118 VGA conversion takes
each 5-bit channel, doubles it and sets the low bit to obtain DAC6.
Expand each DAC6 value with `(v << 2) | (v >> 4)`. Word 0 maps to image
index 1 for the three stage records. The mask independently determines
opacity. Hidden index zero stays transparent. The two painted zero pixels
in Armory's 896 × 56 floor stay opaque and use explicit preview black.
The source record has no entry for zero.

- **Armory.** Setup and tile links are static source evidence. The animation
  seed descriptor at Object-2 0x169EC carries a pointer at +0x0C, and the
  callback operand at physical 0x829FC independently resolves to the same
  80-word record. The twelve sequence frames use that record. The packed
  floor uses the architecture record as a candidate. Its live palette
  ownership remains unknown.
- **Dead Pool.** The seven setup-table entries converge on one record.
  Acid-surface extraction and placement remain unknown. The initializer
  preview therefore has uncovered space below some architecture.
- **Pit II.** The static and distant actor previews use the same 81-word
  record as P9/P10. O220 previously compared both actor groups to owner
  gameplay video and reported median held-out RGB errors of 17.660 and
  18.634 out of 255 for the two groups. The current run can compare to
  independently produced P9/P10 source-colour PNGs.

Scene composition uses source origins and the existing initializer
viewport. Descending draw-channel order, a centered Armory floor crop
and the backdrop behind uncovered pixels are presentation choices.
Sequence frames have a separate atlas. The scene stills omit dynamic
sequence placement and timing. Live palette banks and full-stage visual
parity remain unverified.

## DOSBox-X gameplay comparison

Three owner-supplied 30 fps clips were reviewed with the window chrome
cropped and the gameplay area resampled to 320 × 200. MP4 colour samples
describe the recorded display. Exact VGA DAC values and live bank changes
remain unresolved.

| Clip | Composition and animation | Palette evidence |
| --- | --- | --- |
| `1.mp4`, Pit II | The moon patch at the opening matched the preview at a displacement of +1 X, 0 Y. At 20 s its patch and a foreground lantern moved down about 9 and 8 rows respectively. This agrees with the earlier O208 shared vertical camera motion. The distant figures cycle above the rear bridge and are absent from the initializer still. | Two unobstructed sky probes repeatedly read RGB (3,18,50). The preview now uses that captured colour for uncovered pixels. The sky fill is recorded in the export manifest and remains separate from the 81-entry executable record. |
| `2.mp4`, Dead Pool | Foreground chains cross in front of the fighters. The green band behind them and the light stone ledge underfoot are distinct. The still shows part of the green band and lacks the walkable ledge. The clip establishes the missing composition, while its source path and any green surface animation remain unresolved. | A matched grate patch had a mean absolute RGB-channel error of about 14/255. The current footage supports retaining the existing wall candidate. |
| `3.mp4`, Armory | The opening composition shows the same emblem, pillars, weapon racks and floor. Bright molten drips change shape in place as the backdrop scrolls. The still retains static architecture and the sequence atlas remains separate. | A matched emblem patch at 2.2 s had a mean absolute RGB-channel error of about 6/255. The floor and warm accent colours are visually close in the sampled views. |

The sampled footage provided no clear evidence of a stage-wide palette swap.
The comparison above uses visible landmarks and selected patches. It leaves
localized colour cycling, the exact frame cadence, occlusion order and
runtime palette events open.

## Windows PowerShell

Requires Node 24, Python and Pillow. The output leaf directories must be new.

```powershell
# Run from the repository root.
$env:PYTHONDONTWRITEBYTECODE = '1'
$env:MK2_DOS_FIXTURE = 'C:\path\to\local\mk2'
$validation = 'C:\path\to\local\validation'
$env:MK2_PALETTE_DISCOVERY = Join-Path $validation 'alignment-integration'
$output = Join-Path $validation 'stage-palettes-repro'
foreach ($stage in 'armory', 'dedpool', 'pit') {
  foreach ($mode in '1', '2', 'other') {
    $name = "$stage-$mode"
    $discovery = Join-Path $env:MK2_PALETTE_DISCOVERY $name
    if (!(Test-Path (Join-Path $discovery 'manifest.json'))) {
      python .\headless\stage_discovery.py $env:MK2_DOS_FIXTURE $stage $mode $discovery
      if ($LASTEXITCODE -ne 0) { throw "Discovery failed for $name" }
    }
    $manifest = Join-Path $discovery 'manifest.json'
    python .\headless\stage_palettes.py (Join-Path $env:MK2_DOS_FIXTURE 'mk2.exe') $manifest (Join-Path $output $name) --alternate 0x893c6
    if ($LASTEXITCODE -ne 0) { throw "Palette export failed for $name" }
  }
}
$env:MK2_P82_ARCHIVE = Join-Path $validation 'P82-LAYERS.zip'
# Set MK2_PIT_BASELINE to the private P9/P10 folder containing layers.zip and actors.zip.
# Set MK2_BLIND_BASELINE to the private blind-v01 ZIP when available.
python .\headless\test_stage_palettes.py -v
python .\headless\test_stage_discovery.py -v
python .\headless\test-stage-components.py -v
node --test .\headless\test.mts .\headless\source-sprites.test.mts .\headless\source-program.test.mts .\headless\stage-setup.test.mts
```

Repeat `--alternate` for more explicit comparison palettes from the supported
record inventory in `mk2_palette.py`. Those offsets are user-selected overrides.
The primary component association stays intact. The export reports the
components whose painted index ranges exceed an alternate's colours.
A comparison stage still is written when the palette covers every draw.

## Assemble a preview

From the repository root, add `--assemble` to discovery to run extraction and
colour preview in one command. Change the stage and initializer mode to reuse
the same assembly path. Output directories must be new.

```powershell
python .\headless\stage_discovery.py $env:MK2_DOS_FIXTURE armory 2 (Join-Path $validation 'armory-assembly') --assemble
```

The `preview` subdirectory contains `stage.png`, `palettes.json` and the enriched
`manifest.json`. Read `palettePreview.draws` for the component IDs and world
positions and `assembly` for the world viewport, unbound source programs and
whether the initializer requests a floor draw without a decoded floor plane.
Source layers start at `sourceOriginWorld`, including transparent padding, and
clip against the common viewport. The floor centering and draw-channel order
are preview conventions.

Pass `--scene-recipe path.json` to discovery or to `stage_palettes.py` when
reusing existing planes. A recipe adds sampled timeline frames alongside the
initializer still. For example, this recipe uses synthetic component IDs and
program addresses:

```json
{
  "ticks": [0, 2, 4, 6],
  "animations": [{
    "id": "glow", "programRootObject2": 42, "after": "setup-0002a",
    "anchorLocal": [24, 32], "frameTicks": 2, "playback": "loop"
  }],
  "paletteTracks": [{
    "target": "glow", "periodTicks": 4,
    "steps": [{"tick": 2, "colors": {"12": [248, 192, 64]}}]
  }]
}
```

- Obtain `programRootObject2` from `sourcePrograms` and `after` from
  `palettePreview.draws`. The animation is drawn directly after that component.
  Supply either `anchorLocal` relative to its uncropped source origin or
  `anchorWorld` in scene coordinates. Each frame adds its descriptor-local
  offset to this anchor before clipping. `frameTicks` sets the duration per
  frame in recipe ticks. Without a `playback` override, the preview uses the
  source loop marker or holds the final frame on stop.
- A palette track targets a static draw component ID or a recipe animation ID.
  Each step may select a supported physical EXE `record` offset as a JSON integer
  and/or overlay `colors` keyed by decimal pixel index. A step replaces the
  previous step in full. Before the first step the target uses its source preview
  palette. `periodTicks` optionally repeats the track independently of frame
  playback.
- The manifest records the selected sample ticks, draw order, frame ordinals,
  world positions and palette steps. The timeline uses the original masks and
  indexed pixels. Its placements and timing are creative settings. Armory's
  frame list is available to bind. Its live anchor and cadence, Dead Pool's
  shimmer mechanism, and full-stage blind visual parity remain open.
