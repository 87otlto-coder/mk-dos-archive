"""Inventory original MK2 stage setups and write private diagnostic atlases."""
import argparse
from collections import Counter
import json
from pathlib import Path
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory

from PIL import Image, ImageDraw

from stage_geometry import blit, placement

HERE = Path(__file__).resolve().parent
TOOLS = HERE.parent / 'tools'
sys.path[:0] = [str(TOOLS / name) for name in ('mk2_native_stage_palettes', 'mk2_packed_stage')]
from export_o122_indexed_mosaics import decode_stream, sha
from mk2_packed_stage import RESOURCES, STRIDE, resource_identity, verify_native_reference

HASHES = {
    **{name: value[3] for name, value in RESOURCES.items()},
    'dedpool.gra': 'c94023f2808b9af81134505a2f604528eb0d23cf44a07064ab35442c0ed4ba0e',
    'pit.gra': 'af6c10b676011cbbd0b8ef3fe4523cf52b36ebd3be15b2dcb4190b9a34c81d96',
}
OBJ2 = 0xa0c54
BINARY_TO_ALPHA = [0, 255] + [0] * 254


def inspect(root, stage, mode):
    return json.loads(subprocess.check_output(
        ['node', str(HERE / 'cli.mts'), 'stage', str(root), stage, mode]))


def discover(root, stage, mode):
    exe = (root / 'mk2.exe').read_bytes()
    verify_native_reference(exe)
    setup = inspect(root, stage, mode)
    name = setup['resource']['name'].lower()
    gra = (root / name).read_bytes()
    if sha(gra) != HASHES[name]:
        raise ValueError(f'{name} canonical SHA-256 mismatch')

    images, entries = {}, {}
    vertical = setup['headerSignedWords'][2]
    viewport = (0, vertical, 320, vertical + 200)
    floor_draw = next((op for op in setup['drawCommands'] if op['opcode'] == 'minus_one_draw'), None)
    floor_y = floor_draw['rawParameter2'] if floor_draw else None

    def add(key, kind, indices, mask, origin, **relations):
        bounds = mask.getbbox()
        anchor = bounds[:2] if bounds else (0, 0)
        images[key] = indices, mask
        entries[key] = dict(
            kind=kind, role='UNKNOWN', candidates=[],
            geometry=placement(mask, origin, viewport, anchor_local=anchor, floor_world_y=floor_y),
            dimensions=indices.size, visibleBoundsLocal=bounds,
            indexSha256=sha(indices.tobytes()), maskSha256=sha(mask.tobytes()), **relations)

    for binding in setup['setupBindings']:
        if binding['kind'] != 'setup_pair':
            continue
        key = f"setup-{binding['setupObject2']:05x}"
        size = tuple(binding['size'])
        indices, mask = Image.new('L', size), Image.new('L', size)
        controls = []
        for ordinal in range(binding['controlCount']):
            site = binding['controlPointerObject2'] + ordinal * 8
            flags, x, y, pair = struct.unpack_from('<HhhH', exe, OBJ2 + site)
            descriptor = binding['spriteTableObject2'] + (pair & 0xfff) * 4
            width, height, token = struct.unpack_from('<HHI', exe, OBJ2 + descriptor)
            offset = token & 0xffffff
            if token >> 24 != setup['resource']['id']:
                raise ValueError(f'Unexpected resource owner at descriptor {descriptor:#x}')
            part = f'tile-{descriptor:05x}'
            if part not in entries:
                sprite = decode_stream(gra, offset, width, height)
                tile = Image.frombytes('L', (width, height), sprite['indices'])
                alpha = Image.frombytes('L', tile.size, sprite['mask']).point(BINARY_TO_ALPHA)
                add(part, 'setup_tile', tile, alpha, (0, 0), sourceSpace='tile_local',
                    descriptorObject2=descriptor, packedRange=[offset, sprite['end']], uses=[])
                entries[part]['geometry'] = None
            tile, alpha = images[part]
            blit(indices, mask, tile, alpha, (x, y))
            relation = dict(component=part, ordinal=ordinal, controlObject2=site, localXY=[x, y],
                            paletteSlot=(flags & 15) | ((pair & 0xf000) >> 8), flags=flags)
            controls.append(relation)
            entries[part]['uses'].append(dict(setup=key, **relation))

        x, y = binding['originSignedXY']
        add(key, 'setup_layer', indices, mask, (x - binding['initialHorizontalInteger'], y),
            sourceSpace='initializer_camera_x_world_y', binding=binding, controls=controls)
        entry = entries[key]
        visible = entry['geometry']['visibleBoundsWorld']
        if visible:
            entry['geometry']['transparentTopRows'] = entry['visibleBoundsLocal'][1]
            entry['geometry']['uncompensatedTrimShiftY'] = -entry['visibleBoundsLocal'][1]
            if visible[1] <= vertical and visible[3] <= vertical + 100:
                entry['candidates'].append('ceiling')
            if visible[1] >= (floor_y if floor_y is not None else vertical + 150):
                entry['candidates'].append('floor_or_foreground')
            if visible[3] - visible[1] >= 64:
                entry['candidates'].append('architecture')
            if mask.histogram()[255] * 4 < mask.width * mask.height:
                entry['candidates'].append('decoration')

    if floor_draw and name in RESOURCES:
        _, _, offset, rows = resource_identity(name, gra)
        size = (STRIDE, rows)
        add('packed-floor', 'packed_floor', Image.frombytes('L', size, gra[offset:]),
            Image.new('L', size, 255), (0, 0), sourceOffset=offset, draw=floor_draw)
        entries['packed-floor'].update(geometry=None, sourceSpace='packed_source_rows',
                                      packedRange=[offset, len(gra)],
                                      role='VERIFIED STATIC packed-floor source')

    programs = []
    if name == 'armory.gra':
        cli = ['node', str(HERE / 'cli.mts')]
        programs = json.loads(subprocess.check_output(
            [*cli, 'relationships', str(root), name]))['programs']
        assets = json.loads(subprocess.check_output([*cli, 'list', str(root), name]))
        by_id = {item['id']: item for item in assets}
        with TemporaryDirectory() as temp:
            for program in programs:
                for frame in program['entries']:
                    asset = by_id[frame['assetId']]
                    key = f"frame-{frame['descriptorObject2']:05x}"
                    folder = Path(temp) / key
                    subprocess.run([*cli, 'extract', str(root), name, str(asset['ordinal']), str(folder)],
                                   check=True)
                    size = asset['width'], asset['height']
                    indices = Image.frombytes('L', size, (folder / 'indices.bin').read_bytes())
                    mask = Image.frombytes('L', size, (folder / 'opacity.bin').read_bytes()).point(BINARY_TO_ALPHA)
                    add(key, 'source_sequence_frame', indices, mask, (0, 0),
                        sourceSpace='descriptor_local', descriptorLocalXY=asset['descriptorLocalXY'],
                        packedRange=[asset['source']['offset'], asset['source']['endExclusive']])
                    entries[key].update(geometry=None, candidates=['animated_object'])
                    frame['component'] = key

    if name == 'pit.gra':
        # O221/P10 authenticated bridge lists, with native descriptor-local offsets.
        for label, start in (('green', 0x18afc), ('flame', 0x18b20)):
            *descriptors, marker, target = struct.unpack_from('<9I', exe, OBJ2 + start)
            if (marker, target) != (1, start):
                raise ValueError('Pit II source sequence loop mismatch')
            frames = []
            for descriptor in descriptors:
                width, height, x, y, token = struct.unpack_from('<HHhhI', exe, OBJ2 + descriptor)
                if token >> 24 != setup['resource']['id']:
                    raise ValueError('Pit II source sequence resource mismatch')
                offset = token & 0xffffff
                sprite = decode_stream(gra, offset, width, height)
                key = f'frame-{descriptor:05x}'
                indices = Image.frombytes('L', (width, height), sprite['indices'])
                mask = Image.frombytes('L', indices.size, sprite['mask']).point(BINARY_TO_ALPHA)
                add(key, 'source_sequence_frame', indices, mask, (0, 0),
                    sourceSpace='descriptor_local', descriptorLocalXY=[x, y],
                    packedRange=[offset, sprite['end']])
                entries[key].update(geometry=None, candidates=['animated_object'])
                frames.append(dict(component=key, descriptorObject2=descriptor))
            programs.append(dict(label=label, rootObject2=start, entries=frames,
                                 control=dict(kind='loop', sourceMarker=marker, targetObject2=target)))

    # Bytes beyond these source spans remain visible in the information model.
    gaps, cursor = [], 0
    for start, end in sorted(row['packedRange'] for row in entries.values() if 'packedRange' in row):
        if start > cursor:
            gaps.append([cursor, start])
        cursor = max(cursor, end)
    if cursor < len(gra):
        gaps.append([cursor, len(gra)])

    report = dict(schema=1, stage=stage, mode=mode, exeSha256=sha(exe), resource=name,
                  resourceSha256=sha(gra), rootObject2=setup['rootObject2'],
                  floorReferenceWorldY=floor_y, drawCommands=setup['drawCommands'],
                  sourcePrograms=programs, unassignedResourceRanges=gaps,
                  interpretation={'geometry': 'VERIFIED STATIC with conditional initializer projection',
                                  'candidateRoles': 'HYPOTHESIS',
                                  'runtimePlacementAndPalette': 'UNKNOWN',
                                  'runtimeComparison': 'VALIDATION PENDING'},
                  setupBindings=setup['setupBindings'], centerOverrides=setup['centerOverrides'],
                  counts=dict(Counter(row['kind'] for row in entries.values())),
                  unassignedRoles=sum(row['role'] == 'UNKNOWN' for row in entries.values()),
                  components=entries)
    return report, images


def visible_preview(index, mask):
    preview = index.point([min(255, 28 + value * 3) for value in range(256)]).convert('RGBA')
    preview.putalpha(mask)
    return preview


def viewport_previews(report, images, output):
    for key, entry in report['components'].items():
        geometry = entry['geometry']
        if entry['kind'] != 'setup_layer':
            continue
        index, mask = images[key]
        vx, vy, right, bottom = geometry['viewportWorld']
        bounds = geometry['visibleBoundsLocal']
        viewport_index = Image.new('L', (right - vx, bottom - vy))
        viewport_mask = Image.new('L', viewport_index.size)
        if bounds:
            ax, ay = geometry['anchorWorld']
            blit(viewport_index, viewport_mask, index.crop(bounds), mask.crop(bounds), (ax - vx, ay - vy))
        visible_preview(viewport_index, viewport_mask).save(output / f'{key}-viewport.png')

def atlas(images, output):
    """Render index intensity with an explicit alpha mask; no palette inference."""
    columns, cell_w, cell_h, page_size = 4, 224, 136, 32
    images = sorted(images.items(), key=lambda item: (item[0].startswith('tile-'), item[0]))
    for page, start in enumerate(range(0, len(images), page_size), 1):
        items = images[start:start + page_size]
        sheet = Image.new('RGB', (columns * cell_w, ((len(items) + columns - 1) // columns) * cell_h), '#29303a')
        draw = ImageDraw.Draw(sheet)
        for slot, (key, (index, mask)) in enumerate(items):
            x, y = slot % columns * cell_w, slot // columns * cell_h
            preview = visible_preview(index, mask)
            preview.thumbnail((cell_w - 12, cell_h - 26), Image.Resampling.NEAREST)
            sheet.paste(preview, (x + 6, y + 22), preview)
            draw.text((x + 6, y + 5), f'{key}  {index.width}x{index.height}', fill='white')
        sheet.save(output / f'atlas-{page:02d}.png')


def write_discovery(report, images, output):
    output.mkdir(parents=True)
    components = output / 'components'
    components.mkdir()
    for key, (indices, mask) in images.items():
        entry = report['components'][key]
        files = dict(indices=f'components/{key}.indices.png',
                     mask=f'components/{key}.mask.png')
        indices.save(output / files['indices'])
        mask.save(output / files['mask'])
        entry['files'] = files
    report['planeEncoding'] = {'indices': 'PNG L, original 8-bit indices',
                               'mask': 'PNG L, 0 uncovered, 255 painted',
                               'hashes': 'SHA-256 of row-major decoded plane bytes'}
    atlas(images, output)
    viewport_previews(report, images, output)
    (output / 'manifest.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root', type=Path)
    parser.add_argument('stage', choices=('dedpool', 'armory', 'pit'))
    parser.add_argument('mode', choices=('1', '2', 'other'))
    parser.add_argument('output', type=Path)
    parser.add_argument('--assemble', action='store_true',
                        help='also export a colour preview under OUTPUT/preview')
    parser.add_argument('--scene-recipe', type=Path,
                        help='JSON timeline recipe, implies --assemble')
    args = parser.parse_args()
    recipe = json.loads(args.scene_recipe.read_text(encoding='utf-8')) if args.scene_recipe else None
    report, images = discover(args.root, args.stage, args.mode)
    write_discovery(report, images, args.output)
    if args.assemble or recipe is not None:
        from stage_palettes import export

        export(args.root / 'mk2.exe', args.output / 'manifest.json', args.output / 'preview',
               scene_recipe=recipe)


if __name__ == '__main__':
    main()
