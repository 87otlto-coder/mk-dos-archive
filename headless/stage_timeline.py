"""Bind discovered source sequences and palette changes to a preview timeline."""
from bisect import bisect_right


def fields(row, required, optional=()):
    if not isinstance(row, dict) or not set(required) <= row.keys() <= set(required) | set(optional):
        raise ValueError(f'Expected fields {required}, with optional fields {optional}: {row!r}')


def integer(value, minimum):
    return type(value) is int and value >= minimum


def xy(value):
    return isinstance(value, (list, tuple)) and len(value) == 2 and all(type(v) is int for v in value)


class StageTimeline:
    def __init__(self, report, draws, recipe):
        fields(recipe, (), ('animations', 'paletteTracks', 'ticks'))
        ticks = recipe.get('ticks', [0])
        if not isinstance(ticks, list) or not ticks or not all(integer(tick, 0) for tick in ticks):
            raise ValueError('Preview ticks must be nonnegative integers')
        self.ticks = sorted(set(ticks))
        self.components = report['components']
        self.draws = draws
        self.animations = {}
        self.palette_tracks = {}
        static = {draw['component']: draw for draw in draws}
        programs = {program['rootObject2']: program for program in report.get('sourcePrograms', [])}
        bound = set()
        for binding in recipe.get('animations', []):
            fields(binding, ('id', 'programRootObject2', 'after', 'frameTicks'),
                   ('playback', 'anchorWorld', 'anchorLocal'))
            name, after, duration = (binding[key] for key in ('id', 'after', 'frameTicks'))
            anchor = binding.get('anchorWorld', binding.get('anchorLocal'))
            root = binding['programRootObject2']
            if (not isinstance(name, str) or not name or name in static or name in self.animations
                    or after not in static or root not in programs or not xy(anchor)
                    or ('anchorWorld' in binding) == ('anchorLocal' in binding)
                    or not integer(duration, 1)):
                raise ValueError(f'Invalid animation binding: {binding!r}')
            if 'anchorLocal' in binding:
                parent = static[after]
                x, y = parent['worldXY']
                anchor = (x - parent.get('sourceLeft', 0) + anchor[0], y + anchor[1])
            program = programs[root]
            frames = [entry['component'] for entry in program['entries']]
            if not frames or any(self.components[key]['kind'] != 'source_sequence_frame'
                                 or not xy(self.components[key]['descriptorLocalXY']) for key in frames):
                raise ValueError(f'Invalid sequence frames for {name}')
            playback = binding.get('playback', program['control']['kind'])
            if playback not in ('loop', 'stop'):
                raise ValueError(f'Unsupported playback {playback!r} for {name}')
            loop_start = program['control'].get('targetOrdinal') if playback == 'loop' else None
            loop_start = 0 if loop_start is None else loop_start
            if not integer(loop_start, 0) or loop_start >= len(frames):
                raise ValueError(f'Invalid loop target for {name}')
            self.animations[name] = (after, anchor, duration, playback, loop_start, frames)
            bound.add(root)
        self.unbound = [dict(rootObject2=root, label=program['label'], reason='Missing scene binding',
                             frameComponents=[entry['component'] for entry in program['entries']])
                        for root, program in programs.items() if root not in bound]

        for track in recipe.get('paletteTracks', []):
            fields(track, ('target', 'steps'), ('periodTicks',))
            target = track['target']
            if (target not in static and target not in self.animations) or target in self.palette_tracks:
                raise ValueError(f'Invalid or duplicate palette track target {target!r}')
            period = track.get('periodTicks')
            if period is not None and not integer(period, 1):
                raise ValueError(f'Invalid palette period for {target}')
            steps = track['steps']
            times = []
            for step in steps:
                fields(step, ('tick',), ('record', 'colors'))
                tick = step['tick']
                if (not integer(tick, 0) or (times and tick <= times[-1])
                        or (period is not None and tick >= period)):
                    raise ValueError(f'Invalid palette step time for {target}')
                if 'record' in step and not integer(step['record'], 0):
                    raise ValueError(f'Invalid palette record for {target}')
                colors = step.get('colors', {})
                if not isinstance(colors, dict) or ('record' not in step and 'colors' not in step):
                    raise ValueError(f'Expected palette record or indexed colors for {target}')
                for index, rgb in colors.items():
                    if (not isinstance(index, str) or not index.isascii() or not index.isdecimal()
                            or len(index) > 3 or str(int(index)) != index or int(index) > 255
                            or not isinstance(rgb, list) or len(rgb) != 3
                            or not all(integer(channel, 0) and channel <= 255 for channel in rgb)):
                        raise ValueError(f'Invalid palette color for {target}: {index!r} {rgb!r}')
                times.append(tick)
            if not times:
                raise ValueError(f'Palette track for {target} has no steps')
            self.palette_tracks[target] = (times, steps, period)

    def palette_at(self, target, tick):
        if target in self.palette_tracks:
            times, steps, period = self.palette_tracks[target]
            index = bisect_right(times, tick if period is None else tick % period) - 1
            if index >= 0:
                return steps[index]
        return {}

    def draws_at(self, tick):
        for draw in self.draws:
            key = draw['component']
            yield dict(draw, paletteStep=self.palette_at(key, tick))
            for name, (after, anchor, duration, playback, loop_start, frames) in self.animations.items():
                if after != key:
                    continue
                index = tick // duration
                if index >= len(frames):
                    index = (len(frames) - 1 if playback == 'stop' else
                             loop_start + (index - loop_start) % (len(frames) - loop_start))
                frame = frames[index]
                dx, dy = self.components[frame]['descriptorLocalXY']
                yield dict(component=frame, animation=name, sourceOrdinal=index,
                           worldXY=[anchor[0] + dx, anchor[1] + dy],
                           paletteStep=self.palette_at(name, tick))
