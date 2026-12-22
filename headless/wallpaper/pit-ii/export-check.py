"""Export lossless PNG frames and GIF, decode all outputs and record focused QA."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import subprocess
import zipfile
from PIL import Image, ImageChops, ImageStat, ImageDraw
from render_pit import prepare, render


def mae(a, b):
    return sum(ImageStat.Stat(ImageChops.difference(a, b)).mean) / 3


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('private', type=Path)
    ap.add_argument('out', type=Path)
    ap.add_argument('--ffmpeg', required=True)
    args = ap.parse_args()
    c = json.loads(Path(__file__).with_name('pit-scene.json').read_text())
    assets = prepare(c, args.private)
    frames = [render(c, assets, i) for i in range(c['frames'])]
    palette = json.loads(zipfile.ZipFile(args.private/'actors.zip').read('manifest.json'))['originalPalette']['rgb']
    palette += [0] * (768-len(palette))
    pal = Image.new('P', (1, 1)); pal.putpalette(palette)
    indexed = [im.quantize(palette=pal, dither=Image.Dither.NONE) for im in frames]
    assert all(a.convert('RGB').tobytes() == b.tobytes() for a, b in zip(indexed, frames))
    gif = args.out/'MK2_Pit_II.gif'
    indexed[0].save(gif, save_all=True, append_images=indexed[1:], optimize=False,
                    duration=[30, 40, 30] * (len(frames)//3), loop=0, disposal=1)
    total_ms = 0
    with Image.open(gif) as g:
        assert g.n_frames == len(frames)
        for n, expected in enumerate(frames):
            g.seek(n); total_ms += g.info['duration']
            assert g.convert('RGB').tobytes() == expected.tobytes(), f'GIF frame {n}'
    assert total_ms == 21000
    pngzip = args.out/'MK2_Pit_II_PNG_Frames.zip'
    with zipfile.ZipFile(pngzip, 'w', zipfile.ZIP_DEFLATED) as z:
        for n, im in enumerate(frames):
            buf = io.BytesIO(); im.save(buf, format='PNG'); z.writestr(f'frame_{n:04d}.png', buf.getvalue())
    with zipfile.ZipFile(pngzip) as z:
        assert z.testzip() is None
        assert len(z.namelist()) == len(frames)
        for n, name in enumerate(z.namelist()):
            assert Image.open(io.BytesIO(z.read(name))).convert('RGB').tobytes() == frames[n].tobytes()
    mp4 = args.out/'MK2_Pit_II.mp4'
    cmd = [args.ffmpeg, '-v', 'error', '-xerror', '-i', str(mp4), '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']
    size = c['size'][0]*c['size'][1]*3
    samples = {}; errors = []; count = 0
    with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as proc:
        while True:
            data = proc.stdout.read(size)
            if not data: break
            assert len(data) == size
            im = Image.frombytes('RGB', tuple(c['size']), data)
            errors.append(mae(im, frames[count]))
            if count in [0, 3, 210, 420, 628, 629]: samples[count] = im
            count += 1
        stderr = proc.stderr.read().decode(); assert proc.wait() == 0, stderr
    assert count == 630
    # Original static geometry is identical throughout; only clouds and actors change.
    static = Image.new('1', tuple(c['size']))
    for f in c['foreground']:
        static.paste(assets[0][f['setup']].getchannel('A').point(lambda v: 255 if v else 0).convert('1'),(f['x'], f['y']))
    moon = assets[0][6].crop((0,0,320,40)).getchannel('A').convert('1')
    static.paste(moon,(c['sky']['x'],c['sky']['y']))
    b=c['bridge']; static.paste(assets[0][4].getchannel('A').convert('1'),(b['x'],b['y']))
    d=ImageDraw.Draw(static)
    for a in c['actors']: d.rectangle((a['x'],a['y'],a['x']+15,a['y']+31),fill=0)
    for f in frames:
        assert ImageChops.multiply(ImageChops.difference(f,frames[0]).convert('L'),static.convert('L')).getbbox() is None
    sheet=Image.new('RGB',(1400,246*len(samples)))
    for row,(n,im) in enumerate(samples.items()):
        sheet.paste(im,(0,row*246));ImageDraw.Draw(sheet).text((10,row*246+5),f'Decoded MP4 frame {n}',fill='white')
    sheet.save(args.out/'decoded-contact.png')
    report={'baseline_commit':c['baseline_commit'],'dimensions':c['size'],'mp4_decoded_frames':count,
            'fps':30,'duration_seconds':21,'gif_frames':len(frames),'gif_duration_ms':total_ms,
            'gif_timing':'30/40/30 ms repeating, preserves exact 21-second duration',
            'gif_pixels':'all frames lossless against renderer','png_frames':630,'png_zip_crc':'PASS',
            'png_pixels':'all frames exact','static_geometry':'all 630 raw frames unchanged',
            'raw_loop_endpoint_identical':render(c,assets,630).tobytes()==frames[0].tobytes(),
            'raw_seam_mae':mae(frames[-1],frames[0]),'raw_penultimate_step_mae':mae(frames[-2],frames[-1]),
            'decoded_seam_mae':mae(samples[629],samples[0]),'decoded_penultimate_step_mae':mae(samples[628],samples[629]),
            'mean_video_rgb_error':sum(errors)/len(errors),'max_frame_mean_video_rgb_error':max(errors),
            'sha256':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in [mp4,gif,pngzip]}}
    (args.out/'verification.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(report,indent=2))


if __name__=='__main__': main()
