"""Compare private v02 blind-stage output with original-fixture discovery."""
import argparse
import hashlib
from io import BytesIO
import json
from pathlib import Path
from zipfile import ZipFile

from PIL import Image, ImageChops

from stage_discovery import discover
from stage_geometry import placement


def digest(data):
    return hashlib.sha256(data).hexdigest()


def compare(root, archive, stage):
    current, images = discover(root, stage, '2')
    prefix = f'random_pair/{stage}/'
    baseline = json.loads(archive.read(prefix + 'source_manifest.json'))
    if (baseline['original_exe_sha'], baseline['resource_sha']) != (
            current['exeSha256'], current['resourceSha256']):
        raise ValueError('Baseline fixture identity mismatch')
    render = baseline['secondpass']
    with Image.open(BytesIO(archive.read(prefix + render['preview']))) as full, \
         Image.open(BytesIO(archive.read(prefix + render['center_viewport']))) as center:
        left = (full.width - center.width) // 2
        crop = full.convert('RGB').crop((left, 0, left + center.width, center.height))
        if ImageChops.difference(crop, center.convert('RGB')).getbbox():
            raise ValueError('Stored center viewport differs from its parent render')
        viewport = (left, 0, left + center.width, center.height)

    prior_setups = {row['id']: row for row in baseline['setups']}
    results = {}
    for layer in render['layout']:
        old = prior_setups[layer['id']]
        key = f"setup-{old['setup']:05x}"
        index, mask = images[key]
        old_index = archive.read(prefix + old['id'] + '.indices.bin')
        old_mask = archive.read(prefix + old['id'] + '.mask.bin')
        if index.tobytes() != old_index or mask.point([0] * 255 + [1]).tobytes() != old_mask:
            raise ValueError(f'Indexed source changed for {key}')
        before = placement(mask, (layer['x'], layer['y']), viewport)
        after = current['components'][key]['geometry']
        results[key] = {
            'indexedPlanesMatch': True,
            'baselineProjectedFirstPaintedY': before['visibleBoundsWorld'][1],
            'initializerProjectedFirstPaintedY': after['visibleBoundsWorld'][1] - after['viewportWorld'][1],
            'baselineViewportPixelsBeforeOcclusion': before['visiblePixels'] - before['clippedPixels'],
            'initializerViewportPixelsBeforeOcclusion': after['visiblePixels'] - after['clippedPixels'],
            'baselineViewportBounds': before['clippedBoundsViewport'],
            'initializerViewportBounds': after['clippedBoundsViewport'],
        }

    tiles = {(row['packedRange'][0], tuple(row['dimensions'])): key
             for key, row in current['components'].items() if row['kind'] == 'setup_tile'}
    baseline_tiles = set()
    for tile in baseline['native_sprite_components']:
        key = (tile['source_offset'], tuple(tile['size']))
        index, mask = images[tiles[key]]
        stem = prefix + tile['path'].removesuffix('.png')
        if index.tobytes() != archive.read(stem + '.indices.bin') or (
                mask.point([0] * 255 + [1]).tobytes() != archive.read(stem + '.mask.bin')):
            raise ValueError(f'Indexed tile changed for {key}')
        baseline_tiles.add(key)
    floor_match = None
    if baseline['floor']:
        floor_match = images['packed-floor'][0].tobytes() == archive.read(prefix + 'floor.indices.bin')
        if not floor_match:
            raise ValueError('Packed floor indices changed')

    return {
        'resourceSha256': current['resourceSha256'],
        'baselineManifestSha256': digest(archive.read(prefix + 'source_manifest.json')),
        'baselineCenterViewportSha256': digest(archive.read(prefix + render['center_viewport'])),
        'setups': results,
        'addedSetups': {key: row['geometry'] for key, row in current['components'].items()
                        if row['kind'] == 'setup_layer' and key not in results},
        'matchingBaselineTiles': len(baseline_tiles),
        'addedTileOffsets': sorted(offset for offset, size in tiles.keys() - baseline_tiles),
        'floorIndicesMatch': floor_match,
        'addedSequenceFrames': current['counts'].get('source_sequence_frame', 0),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root', type=Path)
    parser.add_argument('private_archive', type=Path)
    args = parser.parse_args()
    with ZipFile(args.private_archive) as archive:
        print(json.dumps({stage: compare(args.root, archive, stage)
                          for stage in ('dedpool', 'armory')}, indent=2))


if __name__ == '__main__':
    main()
