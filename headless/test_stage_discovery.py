"""Original DOS regression for stage alignment and component discovery."""
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from PIL import Image

from compare_blind_stage_baseline import compare
from stage_discovery import discover, viewport_previews, write_discovery
from stage_geometry import blit, placement

FIXTURE = os.environ.get('MK2_DOS_FIXTURE')
PIT_BASELINE = os.environ.get('MK2_PIT_BASELINE')


class StageDiscoveryTests(unittest.TestCase):
    def test_crop_and_anchor_preserve_painted_index_zero(self):
        indices = Image.new('L', (3, 3), 0)
        mask = Image.new('L', (3, 3))
        mask.putpixel((1, 2), 255)
        out, alpha = Image.new('L', (2, 2), 99), Image.new('L', (2, 2))
        blit(out, alpha, indices, mask, (-1, -1))
        self.assertEqual(out.tobytes(), bytes([99, 99, 0, 99]))
        self.assertEqual(alpha.getbbox(), (0, 1, 1, 2))
        anchored = placement(mask, (-1, -1), (0, 0, 2, 2), anchor_local=(1, 2), floor_world_y=9)
        self.assertEqual(anchored['anchorWorld'], (0, 1))
        self.assertEqual(anchored['floorReferenceWorldY'], 9)
        self.assertEqual(anchored['clippedPixels'], 0)
        self.assertEqual(placement(mask, (8, 8), (0, 0, 2, 2))['clippedPixels'], 1)

    def test_export_is_deterministic_and_never_overwrites(self):
        indices = Image.frombytes('L', (2, 1), b'\x00\x01')
        mask = Image.frombytes('L', (2, 1), b'\xff\x00')
        images = {'tile-00000': (indices, mask)}
        with TemporaryDirectory() as temp:
            first, second = Path(temp) / 'first', Path(temp) / 'second'
            report = {'components': {'tile-00000': {'kind': 'setup_tile', 'geometry': None}}}
            write_discovery(report, images, first)
            write_discovery(report, images, second)
            with self.assertRaises(FileExistsError):
                write_discovery(report, images, first)
            for path in first.rglob('*'):
                if path.is_file():
                    self.assertEqual(path.read_bytes(), (second / path.relative_to(first)).read_bytes())
            files = report['components']['tile-00000']['files']
            for kind, plane in [('indices', indices), ('mask', mask)]:
                with Image.open(first / files[kind]) as exported:
                    self.assertEqual(exported.mode, 'L')
                    self.assertEqual(exported.tobytes(), plane.tobytes())

    @unittest.skipUnless(FIXTURE, 'MK2_DOS_FIXTURE required')
    def test_original_mode_two_geometry_and_attribution(self):
        cases = {
            'dedpool': (29, 'setup-16330', 40, 2277, None),
            'armory': (34, 'setup-1691a', 6, 8779, 159),
            'pit': (48, 'setup-18b7a', 5, 8524, None),
        }
        for stage, (total, key, padding, retained, floor) in cases.items():
            with self.subTest(stage=stage), TemporaryDirectory() as temp:
                report, images = discover(Path(FIXTURE), stage, '2')
                self.assertEqual(len(images), total)
                self.assertEqual(report['floorReferenceWorldY'], floor)
                self.assertEqual(report['unassignedResourceRanges'], [])
                geo = report['components'][key]['geometry']
                self.assertEqual(geo['transparentTopRows'], padding)
                self.assertEqual(geo['visiblePixels'] - geo['clippedPixels'], retained)
                viewport_previews(report, images, Path(temp))
                with Image.open(Path(temp) / f'{key}-viewport.png') as preview:
                    self.assertEqual(preview.size, (320, 200))
                    alpha = preview.getchannel('A')
                    self.assertEqual(alpha.histogram()[255], retained)
                    sx, sy = geo['sourceOriginWorld']
                    vx, vy, right, bottom = geo['viewportWorld']
                    original = images[key][1].crop((vx - sx, vy - sy, right - sx, bottom - sy))
                    self.assertEqual(alpha.tobytes(), original.tobytes())
                for component in report['components'].values():
                    if component['kind'] == 'source_sequence_frame':
                        self.assertIsNotNone(component['visibleBoundsLocal'])
                self.assertTrue(any(v['role'] == 'UNKNOWN' for v in report['components'].values()))

    @unittest.skipUnless(FIXTURE, 'MK2_DOS_FIXTURE required')
    def test_conditional_modes_preserve_unassigned_ranges(self):
        reduced = {
            'dedpool': (1, [[115232, 132996]]),
            'armory': (2, [[37960, 93196]]),
            'pit': (3, [[22328, 42980]]),
        }
        for stage, (setups, gaps) in reduced.items():
            for mode in ('1', 'other'):
                with self.subTest(stage=stage, mode=mode):
                    report, _ = discover(Path(FIXTURE), stage, mode)
                    self.assertEqual(report['counts']['setup_layer'], setups)
                    self.assertEqual(report['unassignedResourceRanges'], gaps)

    @unittest.skipUnless(FIXTURE and PIT_BASELINE, 'MK2_DOS_FIXTURE and MK2_PIT_BASELINE required')
    def test_pit_matches_p9_p10_indexed_baselines(self):
        _, images = discover(Path(FIXTURE), 'pit', '2')
        for archive, collection, address, prefix in (
                ('layers.zip', 'layers', 'sourceObject2', 'setup'),
                ('actors.zip', 'frames', 'originalDescriptorPhysical', 'frame')):
            with ZipFile(Path(PIT_BASELINE) / archive) as package:
                rows = json.loads(package.read('manifest.json'))[collection]
                for row in rows:
                    offset = row[address] - (0xa0c54 if prefix == 'frame' else 0)
                    index, mask = images[f'{prefix}-{offset:05x}']
                    self.assertEqual(index.tobytes(), package.read(row['paths']['indices']))
                    self.assertEqual(mask.point([0] * 255 + [1]).tobytes(), package.read(row['paths']['mask']))


    @unittest.skipUnless(FIXTURE and os.environ.get('MK2_BLIND_BASELINE'),
                         'MK2_DOS_FIXTURE and MK2_BLIND_BASELINE required')
    def test_private_blind_baselines(self):
        with ZipFile(os.environ['MK2_BLIND_BASELINE']) as package:
            dead_pool = compare(Path(FIXTURE), package, 'dedpool')
            armory = compare(Path(FIXTURE), package, 'armory')
        self.assertEqual(dead_pool['matchingBaselineTiles'], 24)
        self.assertEqual(set(dead_pool['addedSetups']), {'setup-16342'})
        self.assertEqual(dead_pool['addedTileOffsets'], [127136])
        self.assertEqual(armory['matchingBaselineTiles'], 18)
        self.assertTrue(armory['floorIndicesMatch'])
        self.assertFalse(armory['addedSetups'])
        frieze = armory['setups']['setup-1691a']
        self.assertEqual(frieze['baselineProjectedFirstPaintedY'], 94)
        self.assertEqual(frieze['initializerProjectedFirstPaintedY'], 51)


if __name__ == '__main__':
    unittest.main()
