import unittest

from PIL import Image

from mk2_palette import apply_palette
from stage_palette_preview import compose, initializer_plan
from stage_timeline import StageTimeline


class TimelineTests(unittest.TestCase):
    def setUp(self):
        self.report = dict(stage='synthetic', components={
            'layer': dict(kind='setup_layer', binding={'channel': 2}, geometry={
                'viewportWorld': [10, 20, 14, 24], 'sourceOriginWorld': [9, 21],
                'visibleBoundsLocal': [1, 1, 3, 3]}),
            'a': dict(kind='source_sequence_frame', descriptorLocalXY=[-1, 0]),
            'b': dict(kind='source_sequence_frame', descriptorLocalXY=[1, -1]),
        }, sourcePrograms=[dict(rootObject2=42, label='source', control={'kind': 'stop'},
                                entries=[{'component': 'a'}, {'component': 'b'}])])
        self.viewport, self.draws = initializer_plan(self.report)
        self.binding = dict(id='fixture', programRootObject2=42, after='layer',
                            anchorLocal=[2, 1], frameTicks=2)

    def test_source_offsets_and_palette_changes_share_a_timeline(self):
        timeline = StageTimeline(self.report, self.draws, dict(animations=[self.binding], paletteTracks=[
            dict(target='fixture', periodTicks=4, steps=[dict(tick=2, colors={'1': [0, 9, 0]})]),
        ]))
        layer = Image.new('RGBA', (3, 3))
        layer.putpixel((1, 1), (0, 0, 9, 255))
        indices = Image.frombytes('L', (2, 1), b'\x01\xff')
        mask = Image.frombytes('L', (2, 1), b'\xff\x00')

        def image_for(draw):
            if draw['component'] == 'layer':
                return layer
            rgb = draw['paletteStep'].get('colors', {}).get('1', (9, 0, 0))
            return apply_palette(indices, mask, {1: rgb})

        for tick, ordinal, point, rgb in [(0, 0, (0, 2), (9, 0, 0)),
                                          (2, 1, (2, 1), (0, 9, 0)),
                                          (4, 1, (2, 1), (9, 0, 0))]:
            with self.subTest(tick=tick):
                draws = list(timeline.draws_at(tick))
                self.assertEqual(draws[1]['sourceOrdinal'], ordinal)
                frame = compose(self.viewport, (0, 0, 0), draws, image_for)
                self.assertEqual(frame.getpixel(point), (*rgb, 255))
                self.assertEqual(frame.getpixel((point[0] + 1, point[1])), (0, 0, 0, 255))
        self.assertEqual(timeline.unbound, [])

    def test_unbound_and_invalid_bindings_are_visible(self):
        timeline = StageTimeline(self.report, self.draws, {})
        self.assertEqual(timeline.unbound[0]['frameComponents'], ['a', 'b'])
        with self.assertRaisesRegex(ValueError, 'Invalid animation binding'):
            StageTimeline(self.report, self.draws, dict(animations=[dict(self.binding, after='missing')]))
        with self.assertRaisesRegex(ValueError, 'Invalid palette step time'):
            StageTimeline(self.report, self.draws, dict(paletteTracks=[
                dict(target='layer', periodTicks=2, steps=[dict(tick=2, record=123)]),
            ]))

    def test_source_loop_target_is_preserved(self):
        self.report['sourcePrograms'][0]['control'] = dict(kind='loop', targetOrdinal=1)
        timeline = StageTimeline(self.report, self.draws, dict(animations=[self.binding]))
        self.assertEqual([list(timeline.draws_at(tick))[1]['sourceOrdinal']
                          for tick in (0, 2, 4, 6)], [0, 1, 1, 1])


if __name__ == '__main__':
    unittest.main()
