"""Palette application negatives and original fixture regression checks."""
import json
from io import BytesIO
import os
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

from PIL import Image

from mk2_palette import PaletteSource, apply_palette, sha
from stage_palettes import export

FIXTURE = os.environ.get('MK2_DOS_FIXTURE')
DISCOVERY = os.environ.get('MK2_PALETTE_DISCOVERY')
PIT_BASELINE = os.environ.get('MK2_PIT_BASELINE')


def files(path):
    return {item.relative_to(path): sha(item.read_bytes())
            for item in path.rglob('*') if item.is_file()}


class PaletteTests(unittest.TestCase):
    def test_index_zero_and_immutable_planes(self):
        index = Image.frombytes('L', (4, 1), bytes([0, 0, 1, 255]))
        mask = Image.frombytes('L', index.size, bytes([0, 255, 255, 0]))
        colors = {1: (4, 12, 20)}
        with self.assertRaisesRegex(ValueError, 'painted indices'):
            apply_palette(index, mask, colors)
        result = apply_palette(index, mask, colors, zero_rgb=(7, 8, 9))
        self.assertEqual(result.tobytes(), bytes([0, 0, 0, 0, 7, 8, 9, 255,
                                                  4, 12, 20, 255, 0, 0, 0, 0]))
        self.assertEqual(index.tobytes(), bytes([0, 0, 1, 255]))
        self.assertEqual(mask.tobytes(), bytes([0, 255, 255, 0]))

    def test_invalid_inputs(self):
        bad = Image.new('L', (1, 1), 2)
        with self.assertRaisesRegex(ValueError, 'binary'):
            apply_palette(bad, bad, {})
        with self.assertRaisesRegex(ValueError, 'matching pair'):
            apply_palette(bad, Image.new('L', (1, 2)), {})
        with self.assertRaisesRegex(ValueError, 'noncanonical'):
            PaletteSource(b'LE')

    @unittest.skipUnless(FIXTURE, 'MK2_DOS_FIXTURE required')
    def test_canonical_records_and_boundaries(self):
        source = PaletteSource((Path(FIXTURE) / 'mk2.exe').read_bytes())
        for start, count, end in [(0x89282, 80, 0x89324), (0x8913e, 80, 0x891e0),
                                  (0x895ac, 81, 0x89650)]:
            with self.subTest(start=hex(start)):
                record = source.record(start)
                self.assertEqual((record['count'], record['endExclusive']), (count, end))
                self.assertEqual(list(record['colors']), list(range(1, count + 1)))
                # Packed RGB555 as consumed by the odd-DAC6 path.
                for i, word in enumerate(record['words'], 1):
                    dac = [((word >> shift) % 32) * 2 + 1 for shift in (10, 5, 0)]
                    self.assertEqual(record['colors'][i], tuple(v * 4 + v // 16 for v in dac))
        with self.assertRaisesRegex(ValueError, 'Unsupported counted'):
            source.record(0x1693e)
        with self.assertRaisesRegex(ValueError, 'Unsupported palette pointer'):
            source.record_at_reference(2, 0x1687e)

    @unittest.skipUnless(FIXTURE and DISCOVERY, 'fixture and discovery exports required')
    def test_all_modes_and_repeat_export(self):
        original = Path(DISCOVERY)
        before = files(original)
        exe = Path(FIXTURE) / 'mk2.exe'
        expected = {'armory': (0x89282, [2, 3, 2]), 'dedpool': (0x8913e, [1, 4, 1]),
                    'pit': (0x895ac, [3, 6, 3])}
        with tempfile.TemporaryDirectory(dir=original.parent) as temp:
            for stage, (record, counts) in expected.items():
                for mode, count in zip(('1', '2', 'other'), counts):
                    with self.subTest(stage=stage, mode=mode):
                        name = f'{stage}-{mode}'
                        manifest = original / name / 'manifest.json'
                        output = Path(temp) / name
                        repeat = Path(temp) / (name + '-repeat')
                        alternate = 0x891e0
                        export(exe, manifest, output, [alternate])
                        export(exe, manifest, repeat, [alternate])
                        self.assertEqual(files(output), files(repeat))
                        with self.assertRaises(FileExistsError):
                            export(exe, manifest, output)
                        enriched = json.loads((output / 'manifest.json').read_text())
                        self.assertEqual(enriched['palettePreview']['defaultRecord'], record)
                        self.assertEqual(enriched['counts']['setup_layer'], count)
                        if stage == 'pit' and mode == '2':
                            self.assertEqual(enriched['palettePreview']['backdropRGB'], [3, 18, 50])
                            with Image.open(output / 'stage.png') as preview:
                                self.assertEqual(preview.getpixel((100, 65)), (3, 18, 50, 255))
                        for row in enriched['components'].values():
                            with Image.open(manifest.parent / row['files']['mask']) as original_mask:
                                with Image.open(output / row['colourPreview']) as rgb:
                                    self.assertEqual(rgb.getchannel('A').tobytes(), original_mask.tobytes())
                        inventory = json.loads((output / 'palettes.json').read_text())
                        self.assertIn(hex(alternate), inventory['alternatives'])
                        if stage == 'pit' and mode == '2':
                            self.assertIn('setup-18b7a', inventory['alternatives'][hex(alternate)]['skipped'])
        self.assertEqual(files(original), before)

    @unittest.skipUnless(FIXTURE and DISCOVERY and PIT_BASELINE, 'P9/P10 reference exports required')
    def test_pit_rgba_matches_p9_p10(self):
        manifest = Path(DISCOVERY) / 'pit-2' / 'manifest.json'
        with tempfile.TemporaryDirectory(dir=manifest.parent.parent.parent) as temp:
            output = Path(temp) / 'pit'
            export(Path(FIXTURE) / 'mk2.exe', manifest, output)
            for archive, collection, address, prefix, base in (
                    ('layers.zip', 'layers', 'sourceObject2', 'setup', 0),
                    ('actors.zip', 'frames', 'originalDescriptorPhysical', 'frame', 0xa0c54)):
                with ZipFile(Path(PIT_BASELINE) / archive) as package:
                    rows = json.loads(package.read('manifest.json'))[collection]
                    for row in rows:
                        key = f'{prefix}-{row[address] - base:05x}'
                        with Image.open(BytesIO(package.read(row['paths']['png']))) as reference:
                            with Image.open(output / 'components' / f'{key}.rgba.png') as actual:
                                self.assertEqual(actual.size, reference.size, key)
                                self.assertEqual(actual.tobytes(), reference.convert('RGBA').tobytes(), key)


if __name__ == '__main__':
    unittest.main()
