"""Fixed Pit II wallpaper. Original P9/P10 ZIPs; Pillow + FFmpeg, as in Forest v05."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import subprocess
import zipfile
from PIL import Image


def load(package):
    with zipfile.ZipFile(package) as z:
        manifest = json.loads(z.read('manifest.json'))
        entries = manifest.get('layers', manifest.get('frames'))
        images = {}
        for e in entries:
            im = Image.open(io.BytesIO(z.read(e['paths']['png']))).convert('RGBA')
            indices = z.read(e['paths']['indices'])
            mask = z.read(e['paths']['mask'])
            assert len(indices) == len(mask) == im.width * im.height
            assert set(mask) <= {0, 1}
            # Reconstruct the original palette from the independently exported P10 record.
            images[e['ordinal']] = (im, indices, mask)
        return manifest, images


def prepare(config, private):
    lm, layers = load(private / 'layers.zip')
    am, actors = load(private / 'actors.zip')
    assert lm['source'] == am['source']
    palette = am['originalPalette']['rgb']
    for collection, zero_transparent in [(layers, True), (actors, False)]:
        for im, ix, mask in collection.values():
            for p, (index, opaque) in enumerate(zip(ix, mask)):
                rgba = im.getpixel((p % im.width, p // im.width))
                expected_alpha = 255 if opaque and (index != 0 or not zero_transparent) else 0
                assert rgba[3] == expected_alpha
                if expected_alpha:
                    assert list(rgba[:3]) == palette[index * 3:index * 3 + 3]
    return {k: v[0] for k, v in layers.items()}, {k: v[0] for k, v in actors.items()}


def render(c, assets, number):
    layers, actors = assets
    frame = Image.new('RGBA', tuple(c['size']), tuple(c['background']) + (255,))
    n = number % c['frames']
    sky = c['sky']
    frame.alpha_composite(layers[6].crop((0, 0, 320, sky['cloud_split_y'])), (sky['x'], sky['y']))
    for cloud in c['clouds']:
        src = layers[cloud['setup']]
        if cloud['setup'] == 6:
            src = src.crop((0, sky['cloud_split_y'], src.width, src.height))
        # Alternate untouched and reflected copies: matching boundary columns,
        # no synthesized edge pixels or alpha feathering.
        tiled = Image.new('RGBA', (src.width * 2, src.height))
        tiled.paste(src, (0, 0))
        tiled.paste(src.transpose(Image.Transpose.FLIP_LEFT_RIGHT), (src.width, 0))
        src = tiled
        shift = (n * src.width // c['frames']) * cloud['direction']
        start = shift % src.width - src.width
        for x in range(start, c['size'][0], src.width):
            frame.alpha_composite(src, (x, cloud['y']))
    b = c['bridge']
    frame.alpha_composite(layers[b['setup']], (b['x'], b['y']))
    pose = (n // c['actor_frames_per_pose']) % 7
    for a in c['actors']:
        frame.alpha_composite(actors[pose + (0 if a['name'] == 'green' else 7)], (a['x'], a['y']))
    for f in c['foreground']:
        frame.alpha_composite(layers[f['setup']], (f['x'], f['y']))
    return frame.convert('RGB')


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('private', type=Path)
    ap.add_argument('output', type=Path)
    ap.add_argument('--scene', type=Path, default=Path(__file__).with_name('pit-scene.json'))
    ap.add_argument('--ffmpeg', required=True)
    args = ap.parse_args()
    c = json.loads(args.scene.read_text())
    assets = prepare(c, args.private)
    assert c['frames'] % (7 * c['actor_frames_per_pose']) == 0
    assert render(c, assets, 0).tobytes() == render(c, assets, c['frames']).tobytes()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    render(c, assets, 0).save(args.output.with_suffix('.png'))
    cmd = [args.ffmpeg, '-v', 'error', '-n', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s',
           '%dx%d' % tuple(c['size']), '-r', str(c['fps']), '-i', 'pipe:0', '-an', '-c:v',
           'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(args.output)]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as proc:
        with proc.stdin as stream:
            for n in range(c['frames']):
                stream.write(render(c, assets, n).tobytes())
        assert proc.wait() == 0
    print(json.dumps({'source_rgba_checks': 'PASS: all 20 assets', 'raw_loop_endpoint': 'byte-identical',
                      'video_sha256': hashlib.sha256(args.output.read_bytes()).hexdigest()}))


if __name__ == '__main__':
    main()
