"""Source-relative placement and viewport geometry for indexed stage components."""


def intersection(a, b):
    box = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    return box if box[0] < box[2] and box[1] < box[3] else None


def translate(bounds, offset):
    return tuple(value + offset[axis % 2] for axis, value in enumerate(bounds))


def placement(mask, source_origin, viewport, *, anchor_local=(0, 0), floor_world_y=None):
    """Project a binary opacity mask using a world-space anchor and viewport.

    source_origin is the world location of local (0, 0). Re-anchoring is
    representational: the world position of painted pixels stays invariant.
    """
    visible = mask.getbbox()
    anchor = tuple(origin + local for origin, local in zip(source_origin, anchor_local))
    world = translate(visible, source_origin) if visible else None
    clipped = intersection(world, viewport) if world else None
    local_clip = translate(clipped, tuple(-v for v in source_origin)) if clipped else None
    visible_pixels = mask.histogram()[255]
    retained = mask.crop(local_clip).histogram()[255] if local_clip else 0
    return {
        'sourceOriginWorld': source_origin, 'sourceSize': mask.size,
        'visibleBoundsLocal': visible, 'visibleBoundsWorld': world,
        'anchorLocal': anchor_local, 'anchorWorld': anchor,
        'floorReferenceWorldY': floor_world_y, 'viewportWorld': viewport,
        'clippedBoundsViewport': translate(clipped, (-viewport[0], -viewport[1])) if clipped else None,
        'visiblePixels': visible_pixels, 'clippedPixels': visible_pixels - retained,
    }


def blit(indices, mask, source, opacity, origin):
    """Copy source indices and paint coverage, including painted zero."""
    size = source.size
    box = intersection(translate((0, 0, *size), origin), (0, 0, *indices.size))
    if box is None:
        return
    local = translate(box, (-origin[0], -origin[1]))
    opacity = opacity.crop(local)
    indices.paste(source.crop(local), box[:2], opacity)
    mask.paste(255, box, opacity)
