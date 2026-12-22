# MK2 DOS — The Pit II fixed-stage wallpaper

Original DOS assets only. Full 1,400-pixel source bridge width, fixed camera,
fixed moon/rocks/bridges, moving clouds and both original distant fighters.
Output: 1400×246, 630 frames, 21 seconds; silent MP4 at 30 fps, looping GIF,
and a ZIP of lossless PNG frames. Frames are numbered 0000–0629. Do not append
frame 630: it equals frame 0 and would introduce a duplicate hold.

## Reproduce on Windows

Use a checkout containing baseline `8b8f83f13e2baf35e55a70cac3b0edf96f54c8fe`
and this directory. Install Node 24, TypeScript, Python 3 with Pillow, and FFmpeg
with libx264. Tested: Node 24.20.0, Pillow 13.0.0, FFmpeg 9.0.2.
Run from the checkout root; choose a new private output directory.

```powershell
$repo = (Get-Location).Path
$scripts = Join-Path $repo 'headless\wallpaper\pit-ii'
$original = 'F:\Dev\MKEXT\FIXTURES\mk2\mk2'
$private = 'F:\Dev\MKEXT\FIXTURES\VALIDATION\Pit-II-fixed-v01'
$out = Join-Path $private 'output'
$ffmpeg = 'C:\Tools\ffmpeg\bin\ffmpeg.exe' # replace with your installed encoder
$typescript = Join-Path $repo 'node_modules\typescript'
node "$scripts\extract-pit.cjs" $repo $original $private $typescript
if ($LASTEXITCODE) { throw 'Original extraction failed' }
python "$scripts\render_pit.py" $private "$out\MK2_Pit_II.mp4" --ffmpeg $ffmpeg
if ($LASTEXITCODE) { throw 'Render failed' }
python "$scripts\export-check.py" $private $out --ffmpeg $ffmpeg
if ($LASTEXITCODE) { throw 'Export or verification failed' }
```

The MP4 renderer refuses to overwrite an existing MP4. The GIF/PNG export
checker regenerates its named outputs. Keep all generated output private.
For the standalone source ZIP, set `$scripts` to its extracted directory.
Change `pit-scene.json` to adjust placements. The export checker currently
enforces this delivered preset's 630-frame, 21-second acceptance target.

## Provenance and presentation choices

The adapter calls the unchanged committed P9 and P10 extractors. Both pin
MK2.EXE and PIT.GRA hashes, decode original source commands, and export indices,
opacity and PNGs. All 20 PNGs are checked against the exported palette and
index/mask buffers before rendering. Four mutated-input negative checks pass.
P10 also verifies the executable's two seven-pose animation pointer lists and
callback bytes. O220/O221/O223 support the actors; O205/O208 support the scenery.

This reuses Forest v05's Pillow composition, editable JSON and raw RGB-to-FFmpeg
pipeline pattern. It does not import any Forest artwork or change its files.
The current SOP is preserved; the user's explicit Pit II request selects this
sprint's deliverable over its older Forest-only milestone text.

Creative choices, not verified DOS runtime: centered distant scenery, draw order,
21-second cloud wrapping, reflection of alternate cloud copies to remove hard
tile joins, and three 30-fps frames per actor pose (approximately O223's observed
0.7-second cycle). The moon remains fixed. Sky setup 6 splits at row 40, between
the isolated moon and clouds. No pixels are painted or synthesized; cloud source
buffers remain intact. The EXE-linked 81-color palette is not a sampled live DAC.
Source Y operands are retained. The viewport shows gameplay and the entire bridge
width, not the full 768-row fatality descent. No floor extension or foreground
reflection is used. This is a creative wallpaper, not framebuffer parity.

GIF has centisecond timing limits: repeating 30/40/30 ms gives exactly 21 seconds
and retains all 630 frames. PNGs are lossless RGB. MP4 uses lossy H.264/yuv420p;
use PNG frames or GIF for exact source-color composition pixels.

## Acceptance evidence

See `verification.json` and `extraction-checks.json`. All GIF and PNG frames
decode pixel-exactly against the renderer; ZIP CRC passes. All 630 MP4 frames
decode without errors. Static geometry is unchanged across every raw frame.
Frame 630 equals frame 0 exactly; the last-to-first transition is compared with
an ordinary adjacent step. Decoded samples include the first, changing actor
pose, intermediate cloud phases, and last two frames for visual review.

Private assets, exports, and original binaries are excluded from Git. Only this
source directory and hash/measurement reports belong in the review branch.
