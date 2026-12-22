"""Compose colourized components using the existing initializer viewport geometry."""
from PIL import Image, ImageDraw

from stage_geometry import intersection, translate

# Sampling the unobstructed sky in Pit II clip 1 gives this display RGB.
# This is a preview fill for uncovered pixels, separate from the EXE palette.
PIT_SKY_RGB = (3, 18, 50)


def backdrop_rgb(stage):
    return PIT_SKY_RGB if stage == 'pit' else (0, 0, 0)


def initializer_plan(report):
    layers = [(key, row) for key, row in report['components'].items()
              if row['kind'] == 'setup_layer']
    layers.sort(key=lambda item: item[1]['binding']['channel'], reverse=True)
    if not layers:
        raise ValueError('No initializer layers discovered')
    viewport = layers[0][1]['geometry']['viewportWorld']
    vx, _, right, _ = viewport
    draws = []
    for key, row in layers:
        geometry = row['geometry']
        if geometry['viewportWorld'] != viewport:
            raise ValueError(f'Inconsistent initializer viewport for {key}')
        draws.append(dict(component=key, worldXY=list(geometry['sourceOriginWorld'])))
    floor = report['components'].get('packed-floor')
    if floor is not None:
        left = (floor['dimensions'][0] - (right - vx)) // 2
        y = report['floorReferenceWorldY']
        draws.append(dict(component='packed-floor', sourceLeft=left, worldXY=[vx, y]))
    return viewport, draws


def compose(viewport, backdrop, draws, image_for):
    vx, vy, right, bottom = viewport
    canvas = Image.new('RGBA', (right - vx, bottom - vy), (*backdrop, 255))
    for draw in draws:
        image = image_for(draw)
        x, y = draw['worldXY']
        x -= draw.get('sourceLeft', 0)
        visible = image.getbbox(alpha_only=True)
        clipped = intersection(translate(visible, (x, y)), viewport) if visible else None
        if clipped:
            canvas.alpha_composite(image.crop(translate(clipped, (-x, -y))),
                                   (clipped[0] - vx, clipped[1] - vy))
    return canvas


def initializer_view(report, images):
    viewport, draws = initializer_plan(report)
    return compose(viewport, backdrop_rgb(report['stage']), draws,
                   lambda draw: images[draw['component']]), draws


def write_atlas(images, path):
    items = sorted(images.items())
    if not items:
        return
    columns, width, height = 4, 224, 132
    canvas = Image.new('RGB', (columns * width, ((len(items) + columns - 1) // columns) * height),
                       '#29303a')
    draw = ImageDraw.Draw(canvas)
    for slot, (name, image) in enumerate(items):
        x, y = slot % columns * width, slot // columns * height
        draw.text((x + 6, y + 5), f'{name}  {image.width}x{image.height}', fill='white')
        tile = image.copy()
        tile.thumbnail((width - 12, height - 24), Image.Resampling.NEAREST)
        canvas.paste(tile, (x + 6, y + 22), tile)
    canvas.save(path)
