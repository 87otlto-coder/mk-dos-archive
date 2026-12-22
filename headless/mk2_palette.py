"""Read canonical DOS MK2 counted records and apply them to lossless image planes."""
from pathlib import Path
import sys

from PIL import Image, ImageChops

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools/mk2_native_stage_palettes'))
from native_stage_palettes import decode_record
from trace_o120_setup_graph import OBJ1, OBJ2, fixups, sha, u16, u32

# Authenticated setup-table extents and bounded counted records, physical EXE offsets.
TABLES = {0x1693e: 7, 0x1ae98: 7, 0x18d40: 10}
COUNTS = {0x89282: 80, 0x8913e: 80, 0x895ac: 81}
# Additional bounded records from the O118 palette inventory, available for comparison.
COUNTS.update({0x891e0: 80, 0x893c6: 80, 0x8cd1e: 79, 0x8cdbe: 79})
ALTERNATE_BASE_TWO = {0x8cd1e, 0x8cdbe}


class PaletteSource:
    def __init__(self, exe):
        self.exe = exe
        self.fixups = fixups(exe)
        self.records = {}

    def pointer(self, object_id, site, target_object):
        link = self.fixups.get((object_id, site))
        base = OBJ1 if object_id == 1 else OBJ2
        if (not link or (link['kind'], link['flags'], link['targetObject']) != (7, 16, target_object)
                or u32(self.exe, base + site) != link['targetOffset']):
            raise ValueError(f'Unsupported palette pointer at object {object_id}:{site:#x}')
        return link

    def record(self, physical):
        if physical not in COUNTS:
            raise ValueError(f'Unsupported counted palette record {physical:#x}')
        count = COUNTS[physical]
        end = physical + 2 + count * 2
        if not OBJ1 <= physical < end <= OBJ2:
            raise ValueError('Palette crosses the Object-1 file image')
        if physical not in self.records:
            first = 2 if physical in ALTERNATE_BASE_TWO else 1
            colors = decode_record(self.exe, physical, count, first)
            self.records[physical] = dict(
                physicalOffset=physical, object1Offset=physical - OBJ1, endExclusive=end,
                count=count, firstIndex=first, recordSha256=sha(self.exe[physical:end]),
                words=[u16(self.exe, offset) for offset in range(physical + 2, end, 2)],
                colors=colors)
        return self.records[physical]

    def palettes_for_setup(self, setup):
        link = self.pointer(2, setup + 14, 2)
        table = link['targetOffset']
        if table not in TABLES:
            raise ValueError(f'Unsupported setup palette table {table:#x}')
        slots = []
        for slot in range(TABLES[table]):
            pointer = self.pointer(2, table + 4 * slot, 1)
            physical = OBJ1 + pointer['targetOffset']
            self.record(physical)
            slots.append(dict(slot=slot, pointerSiteObject2=pointer['sourceObjectOffset'],
                              recordPhysical=physical))
        return table, slots

    def record_at_reference(self, object_id, site):
        physical = OBJ1 + self.pointer(object_id, site, 1)['targetOffset']
        self.record(physical)
        return physical


def apply_palette(indices, mask, colors, *, zero_rgb=None):
    """Map covered indices to RGB and copy the binary alpha plane verbatim."""
    if indices.mode != 'L' or mask.mode != 'L' or indices.size != mask.size:
        raise ValueError('Expected a matching pair of grayscale PNG planes')
    if sum(mask.histogram()[1:255]):
        raise ValueError('Opacity mask must be binary')
    values = dict(colors)
    if zero_rgb is not None:
        values[0] = zero_rgb
    painted = indices.histogram(mask)
    missing = [index for index, count in enumerate(painted) if count and index not in values]
    if missing:
        raise ValueError(f'Palette has no RGB mapping for painted indices {missing}')
    lut = [values.get(index, (0, 0, 0)) for index in range(256)]
    channels = [ImageChops.multiply(indices.point(component), mask) for component in zip(*lut)]
    return Image.merge('RGBA', (*channels, mask))
