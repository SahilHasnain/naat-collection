#!/usr/bin/env python3
"""Generate Android notification (status bar) icons.

Android renders notification small icons as a monochrome white alpha mask at
~24 dp. Photographic/calligraphic app-icon artwork cannot be reduced to a
readable silhouette at that size, so every brand gets a bold white-on-
transparent initial letter that stays clearly visible in the status bar:

    Owais Raza Qadri (naat-collection)  -> O
    Naat Production (naat-production)   -> N
    Anas Raza Attari (anas-raza-attari) -> A
    Hafiz Tahir Qadri (hafiz-tahir-qadri) -> H

Every generated icon is checked for size, monochrome white pixels, padding,
ink coverage, connected components, and minimum stroke thickness. If an
optional foreground-derived icon fails those checks, the brand letter is used
instead.

Usage:
    python scripts/generate-status-bar-icons.py
    python scripts/generate-status-bar-icons.py --brand naat-collection
    python scripts/generate-status-bar-icons.py --from-foreground
"""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

SIZE = 96
PADDING = 6
MIN_PADDING = PADDING - 2
SUPERSAMPLE = 4
MIN_COVERAGE = 0.20
MAX_COVERAGE = 0.60
MAX_COMPONENTS = 3
MIN_COMPONENT_FRACTION = 0.005
MIN_STROKE_RADIUS = 2.5
BRANDS_ROOT = Path(__file__).resolve().parent.parent / "brands"
BRAND_LETTERS = {
    "anas-raza-attari": "A",
    "hafiz-tahir-qadri": "H",
    "naat-collection": "O",
    "naat-production": "N",
}


def otsu_threshold(gray: np.ndarray) -> int:
    histogram, _ = np.histogram(gray, bins=256, range=(0, 256))
    total = gray.size
    sum_all = float(np.dot(np.arange(256), histogram))
    sum_background = 0.0
    weight_background = 0
    best_variance = 0.0
    threshold = 0

    for value in range(256):
        weight_background += int(histogram[value])
        if weight_background == 0:
            continue

        weight_foreground = total - weight_background
        if weight_foreground == 0:
            break

        sum_background += value * histogram[value]
        mean_background = sum_background / weight_background
        mean_foreground = (sum_all - sum_background) / weight_foreground
        variance = (
            weight_background
            * weight_foreground
            * (mean_background - mean_foreground) ** 2
        )
        if variance > best_variance:
            best_variance = variance
            threshold = value

    return threshold


def clean_mask(mask: np.ndarray) -> np.ndarray:
    """Remove noise and tiny detached specks from a silhouette mask."""
    iterations = max(1, round(min(mask.shape) * 0.002))
    mask = ndimage.binary_opening(mask, iterations=iterations)
    mask = ndimage.binary_closing(mask, iterations=iterations)

    labels, count = ndimage.label(mask)
    if count == 0:
        return mask

    sizes = ndimage.sum(mask, labels, range(1, count + 1))
    minimum = mask.size * 0.001
    keep = np.zeros_like(mask)
    for index, size in enumerate(sizes, start=1):
        if size >= minimum:
            keep |= labels == index
    return keep


def build_mask(image: Image.Image) -> np.ndarray:
    """Return a boolean mask of the artwork in `image` (for --from-foreground)."""
    rgba = image.convert("RGBA")
    alpha = np.asarray(rgba)[..., 3]
    alpha_mask = alpha > 8
    coverage = float(alpha_mask.mean())

    bbox = Image.fromarray(alpha_mask).getbbox()
    if bbox is None:
        raise ValueError("image has no visible pixels")

    # A filled (rounded) rectangle is a background plate, not a silhouette.
    bbox_area = (bbox[2] - bbox[0]) * (bbox[3] - bbox[1])
    fill_ratio = float(alpha_mask[bbox[1] : bbox[3], bbox[0] : bbox[2]].mean())

    if 0.02 < coverage < 0.95 and fill_ratio < 0.9:
        return clean_mask(alpha_mask)

    # Opaque artwork (photo/calligraphy on a solid plate): treat the bright
    # artwork as the foreground. `p85` keeps the silhouette readable at 96px
    # while Otsu handles low-contrast icons.
    cropped = rgba.crop(bbox)
    gray = np.asarray(cropped.convert("L"))
    threshold = max(otsu_threshold(gray), int(np.percentile(gray, 85)))
    mask = clean_mask(gray > threshold)

    if not mask.any():
        return clean_mask(alpha_mask)

    full = np.zeros(alpha.shape, dtype=bool)
    full[bbox[1] : bbox[3], bbox[0] : bbox[2]] = mask
    return full


def render_icon(mask: np.ndarray) -> Image.Image:
    bbox = Image.fromarray(mask).getbbox()
    if bbox is None:
        raise ValueError("silhouette mask is empty")

    art = Image.fromarray((mask * 255).astype(np.uint8)).crop(bbox)
    inner = SIZE - 2 * PADDING
    art.thumbnail((inner, inner), Image.Resampling.LANCZOS)

    icon = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    opaque = Image.new("RGBA", art.size, (255, 255, 255, 0))
    opaque.putalpha(art)
    icon.alpha_composite(
        opaque,
        ((SIZE - art.width) // 2, (SIZE - art.height) // 2),
    )
    return icon


def build_letter_silhouette(letter: str) -> Image.Image:
    """Bold geometric white letter silhouette, drawn at 4x then downsampled."""
    scale = SUPERSAMPLE
    alpha = Image.new("L", (SIZE * scale, SIZE * scale), 0)
    draw = ImageDraw.Draw(alpha)
    s = scale

    if letter == "O":
        draw.ellipse([8 * s, 8 * s, 88 * s, 88 * s], fill=255)
        draw.ellipse([24 * s, 24 * s, 72 * s, 72 * s], fill=0)
    elif letter == "N":
        draw.rectangle([14 * s, 10 * s, 32 * s, 86 * s], fill=255)
        draw.rectangle([64 * s, 10 * s, 82 * s, 86 * s], fill=255)
        draw.polygon(
            [(14 * s, 10 * s), (32 * s, 10 * s), (82 * s, 86 * s), (64 * s, 86 * s)],
            fill=255,
        )
    elif letter == "A":
        draw.line([(48 * s, 14 * s), (18 * s, 84 * s)], fill=255, width=18 * s)
        draw.line([(48 * s, 14 * s), (78 * s, 84 * s)], fill=255, width=18 * s)
        draw.rectangle([26 * s, 58 * s, 70 * s, 76 * s], fill=255)
    elif letter == "H":
        draw.rectangle([14 * s, 10 * s, 36 * s, 86 * s], fill=255)
        draw.rectangle([60 * s, 10 * s, 82 * s, 86 * s], fill=255)
        draw.rectangle([14 * s, 44 * s, 82 * s, 66 * s], fill=255)
    else:
        raise ValueError(f"no silhouette defined for letter {letter!r}")

    alpha = alpha.resize((SIZE, SIZE), Image.Resampling.BOX)
    icon = Image.new("RGBA", (SIZE, SIZE), (255, 255, 255, 0))
    icon.putalpha(alpha)
    return icon


def validate_icon(icon: Image.Image) -> None:
    """Raise ValueError if the icon will not read cleanly in the status bar."""
    if icon.size != (SIZE, SIZE):
        raise ValueError(f"expected {SIZE}x{SIZE}, got {icon.size}")

    rgba = icon.convert("RGBA")
    arr = np.asarray(rgba)
    mask = arr[..., 3] > 127

    opaque = arr[..., 3] > 8
    if opaque.any() and not np.all(arr[opaque, :3] == 255):
        raise ValueError("status bar icon must be pure white on transparent")

    bbox = Image.fromarray(mask).getbbox()
    if bbox is None:
        raise ValueError("silhouette is empty")
    if (
        bbox[0] < MIN_PADDING
        or bbox[1] < MIN_PADDING
        or SIZE - bbox[2] < MIN_PADDING
        or SIZE - bbox[3] < MIN_PADDING
    ):
        raise ValueError(f"artwork touches the edge: bbox={bbox}")

    coverage = float(mask.mean())
    if not MIN_COVERAGE <= coverage <= MAX_COVERAGE:
        raise ValueError(
            f"ink coverage {coverage:.1%} outside {MIN_COVERAGE:.0%}-{MAX_COVERAGE:.0%}"
        )

    labels, count = ndimage.label(mask)
    sizes = ndimage.sum(mask, labels, range(1, count + 1))
    significant = [float(s) for s in sizes if s >= mask.size * MIN_COMPONENT_FRACTION]
    specks = float(sum(s for s in sizes if s < mask.size * MIN_COMPONENT_FRACTION))
    if not 1 <= len(significant) <= MAX_COMPONENTS:
        raise ValueError(f"{len(significant)} disconnected shapes (max {MAX_COMPONENTS})")
    if specks > mask.size * 0.01:
        raise ValueError("too many tiny specks")

    stroke = float(ndimage.distance_transform_edt(mask).max())
    if stroke < MIN_STROKE_RADIUS:
        raise ValueError(f"strokes too thin for 24dp (half-width {stroke:.1f}px)")


def generate(brand_dir: Path, from_foreground: bool = False) -> None:
    letter = BRAND_LETTERS.get(brand_dir.name)
    if letter is None:
        raise ValueError(
            f"no status bar letter configured for {brand_dir.name}; add it to BRAND_LETTERS"
        )

    source = brand_dir / "assets" / "images" / "android-icon-foreground.png"
    target = brand_dir / "assets" / "images" / "status_bar_icon.png"

    if from_foreground:
        if not source.exists():
            raise FileNotFoundError(f"missing foreground: {source}")
        try:
            icon = render_icon(build_mask(Image.open(source)))
            validate_icon(icon)
            origin = source.name
        except ValueError as error:
            icon = build_letter_silhouette(letter)
            print(f"{brand_dir.name}: foreground rejected ({error}); using '{letter}'")
            origin = f"'{letter}' silhouette"
    else:
        icon = build_letter_silhouette(letter)
        origin = f"'{letter}' silhouette"

    validate_icon(icon)
    icon.save(target, "PNG", optimize=True)
    print(f"{brand_dir.name}: {origin} -> {target.name}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--brand",
        help="Only regenerate this brand (default: every brand)",
    )
    parser.add_argument(
        "--from-foreground",
        action="store_true",
        help="Try deriving from android-icon-foreground.png, falling back to the master silhouette",
    )
    args = parser.parse_args()

    brands = (
        [BRANDS_ROOT / args.brand]
        if args.brand
        else sorted(path for path in BRANDS_ROOT.iterdir() if path.is_dir())
    )
    for brand_dir in brands:
        generate(brand_dir, from_foreground=args.from_foreground)


if __name__ == "__main__":
    main()
