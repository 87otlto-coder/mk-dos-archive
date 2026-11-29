"""Export DOS MK2 palette records and colour previews from a discovery manifest."""
import argparse
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory

from PIL import Image

from mk2_palette import OBJ1, PaletteSource, apply_palette, sha
from stage_palette_preview import backdrop_rgb, compose, initializer_plan, initializer_view, write_atlas
from stage_timeline import StageTimeline

STAGES = {
    'armory': (0x1693e, 0x89282),
    'dedpool': (0x1ae98, 0x8913e),
    'pit': (0x18d40, 0x895ac),
}
FLOOR_ZERO = (0, 0, 0)


def read_planes(root, key, row):
    if not re.fullmatch(r'(?:setup|frame|tile)-[0-9a-f]{5}|packed-floor', key):
        raise ValueError(f'Unsupported discovery component ID {key!r}')
    planes = []
    for label, digest in [('indices', 'indexSha256'), ('mask', 'maskSha256')]:
        relative = f'components/{key}.{label}.png'
        path = (root / relative).resolve()
        if row['files'][label] != relative or not path.is_relative_to(root.resolve()):
            raise ValueError(f'Unexpected {label} path for {key}')
        with Image.open(path) as image:
            if (image.mode != 'L' or list(image.size) != row['dimensions']
                    or sha(image.tobytes()) != row[digest]):
                raise ValueError(f'Invalid {label} plane for {key}')
            planes.append(image.copy())
    return tuple(planes)


def associate(report, source):
    stage = report['stage']
    table, default = STAGES[stage]
    source.record(default)
    setups = {}
    for setup in report['setupBindings']:
        if setup['kind'] != 'setup_pair':
            continue
        actual, slots = source.palettes_for_setup(setup['setupObject2'])
        if actual != table or actual != setup['paletteTableObject2']:
            raise ValueError('Discovery palette table disagrees with the source setup')
        setup['paletteSourcePointers'] = slots
        setup['paletteTableFixupObject2'] = setup['setupObject2'] + 14
        setups[f"setup-{setup['setupObject2']:05x}"] = setup

    # Armory's sequence seed descriptor and stage callback load the same record.
    if stage == 'armory':
        references = [(2, 0x169ec + 12), (1, 0x829fc - OBJ1)]
        if any(source.record_at_reference(*ref) != default for ref in references):
            raise ValueError('Armory sequence palette links disagree')
    for key, row in report['components'].items():
        kind = row['kind']
        association = dict(candidates=[default], confidence='HYPOTHESIS',
                           evidence='Single stage setup-table record used as preview candidate')
        if kind in ('setup_layer', 'setup_tile'):
            association.update(confidence='VERIFIED STATIC', evidence='Setup +0x0e table references')
            if kind == 'setup_layer':
                row['binding'] = setups[key]
                uses = [(key, control) for control in row['controls']]
            else:
                uses = [(control['setup'], control) for control in row['uses']]
            links = []
            for setup_id, control in uses:
                slot = control['paletteSlot']
                pointers = setups[setup_id]['paletteSourcePointers']
                physical = pointers[slot]['recordPhysical'] if slot < len(pointers) else None
                links.append(dict(setup=setup_id, controlObject2=control['controlObject2'],
                                  rawSlot=slot, recordPhysical=physical))
            association['controlLinks'] = links
            unresolved = sorted({link['rawSlot'] for link in links if link['recordPhysical'] is None})
            if unresolved:
                association.update(confidence='HYPOTHESIS', unresolvedControlSlots=unresolved,
                                   evidence='Setup-linked record used where raw controls exceed the table')
        elif kind == 'source_sequence_frame' and stage == 'armory':
            association.update(confidence='VERIFIED STATIC', evidence='Sequence seed and callback fixups',
                               references=[dict(object=obj, offset=site) for obj, site in references])
        elif kind == 'source_sequence_frame' and stage == 'pit':
            association.update(confidence='INFERRED', evidence='Shared upper-stage record used in P10')
        elif kind == 'packed_floor':
            association['paintedIndexZeroPreviewRGB'] = FLOOR_ZERO
        association['previewRecord'] = default
        row['paletteAssociation'] = association
    return default


def render_component(pair, association, source, override=None, colors=None):
    physical = association['previewRecord'] if override is None else override
    values = dict(source.record(physical)['colors'])
    if 'paintedIndexZeroPreviewRGB' in association:
        values[0] = association['paintedIndexZeroPreviewRGB']
    values.update(colors or {})
    return apply_palette(*pair, values)


def export(exe_path, manifest, output, alternatives=(), *, scene_recipe=None):
    if output.exists():
        raise FileExistsError(output)
    report = json.loads(manifest.read_text(encoding='utf-8'))
    exe = exe_path.read_bytes()
    if (report['schema'] != 1 or report['stage'] not in STAGES
            or report['mode'] not in ('1', '2', 'other') or report['exeSha256'] != sha(exe)):
        raise ValueError('Unsupported discovery manifest or EXE mismatch')
    source = PaletteSource(exe)
    default = associate(report, source)
    viewport, draws = initializer_plan(report)
    timeline = StageTimeline(report, draws, {} if scene_recipe is None else scene_recipe)
    for _, steps, _ in timeline.palette_tracks.values():
        for step in steps:
            if 'record' in step:
                source.record(step['record'])
    planes = {key: read_planes(manifest.parent, key, row) for key, row in report['components'].items()}
    previews = {key: render_component(pair, report['components'][key]['paletteAssociation'], source)
                for key, pair in planes.items()}
    alternate_previews = {}
    for offset in sorted(set(alternatives) - {default}):
        source.record(offset)
        images, failures = {}, {}
        for key, pair in planes.items():
            try:
                images[key] = render_component(pair, report['components'][key]['paletteAssociation'],
                                               source, override=offset)
            except ValueError as error:
                failures[key] = str(error)
        alternate_previews[offset] = images, failures

    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent) as temporary:
        staging = Path(temporary) / 'export'
        components = staging / 'components'
        components.mkdir(parents=True)
        for key, preview in previews.items():
            relative = f'components/{key}.rgba.png'
            preview.save(staging / relative)
            report['components'][key]['colourPreview'] = relative
        for label, kind in [('architecture-atlas', 'setup_layer'), ('tile-atlas', 'setup_tile'),
                            ('sprite-atlas', 'source_sequence_frame')]:
            write_atlas({key: im for key, im in previews.items()
                         if report['components'][key]['kind'] == kind}, staging / f'{label}.png')
        backdrop = backdrop_rgb(report['stage'])
        stage = compose(viewport, backdrop, draws, lambda draw: previews[draw['component']])
        stage.save(staging / 'stage.png')
        report['assembly'] = dict(
            viewportWorld=viewport, unboundPrograms=timeline.unbound,
            unresolvedFloorDraw=any(op['opcode'] == 'minus_one_draw' for op in report['drawCommands'])
            and 'packed-floor' not in report['components'])
        if scene_recipe is not None:
            def timeline_image(draw):
                key, step = draw['component'], draw['paletteStep']
                if not step:
                    return previews[key]
                association = report['components'][key]['paletteAssociation']
                return render_component(planes[key], association, source, step.get('record'),
                                        {int(index): tuple(rgb) for index, rgb in step.get('colors', {}).items()})

            (staging / 'timeline').mkdir()
            frames = []
            for tick in timeline.ticks:
                frame_draws = list(timeline.draws_at(tick))
                path = f'timeline/{tick:06d}.png'
                compose(viewport, backdrop, frame_draws, timeline_image).save(staging / path)
                frames.append(dict(tick=tick, path=path, draws=frame_draws))
            report['assembly'].update(confidence='CREATIVE', recipe=scene_recipe, frames=frames)
        variants = {}
        for offset, (images, failures) in alternate_previews.items():
            directory = staging / f'alternate-{offset:05x}'
            directory.mkdir()
            for key, preview in images.items():
                preview.save(directory / f'{key}.rgba.png')
            variants[f'{offset:#x}'] = dict(directory=directory.name, skipped=failures)
            if all(draw['component'] in images for draw in draws):
                alternate_stage, _ = initializer_view(report, images)
                alternate_stage.save(directory / 'stage.png')
                variants[f'{offset:#x}']['scene'] = 'stage.png'
        inventory = dict(schema=1, exeSha256=report['exeSha256'], stage=report['stage'],
                         encoding='LE u16 count followed by LE u16 packed RGB555 words',
                         conversion='O118 odd DAC6 channels, expanded via (v << 2) | (v >> 4)',
                         records=list(source.records.values()), alternatives=variants)
        report['palettePreview'] = dict(inventory='palettes.json', defaultRecord=default,
                                        scene='stage.png', draws=draws,
                                        backdropRGB=backdrop_rgb(report['stage']),
                                        backdropSource=('DOSBox-X gameplay clip 1 display RGB'
                                                        if report['stage'] == 'pit' else 'Preview black'),
                                        composition='CREATIVE initializer viewport, descending channel and centered floor crop',
                                        runtimeOwnership='UNKNOWN', originalColourComparison='VALIDATION PENDING')
        report['sourcePlanePathBase'] = 'Original discovery manifest directory'
        for filename, data in [('manifest.json', report), ('palettes.json', inventory)]:
            (staging / filename).write_text(json.dumps(data, indent=2) + '\n', encoding='utf-8')
        if output.exists():
            raise FileExistsError(output)
        staging.rename(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('exe', type=Path)
    parser.add_argument('manifest', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--alternate', action='append', default=[], type=lambda value: int(value, 0),
                        help='physical EXE record offset for an explicit comparison preview')
    parser.add_argument('--scene-recipe', type=Path,
                        help='JSON source-sequence bindings and palette tracks for timeline previews')
    args = parser.parse_args()
    recipe = json.loads(args.scene_recipe.read_text(encoding='utf-8')) if args.scene_recipe else None
    export(args.exe, args.manifest, args.output, args.alternate, scene_recipe=recipe)


if __name__ == '__main__':
    main()
