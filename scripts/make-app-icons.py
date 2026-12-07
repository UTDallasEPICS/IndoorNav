"""Draws the app icons (iOS + Android) from the app's navigation-arrow logo.

The arrow is the same shape as app/components/AppLogo.vue (a 24x24 outline polygon, stroke 2, round joins), in
--color-on-primary on --color-primary (app/assets/css/main.css). Re-run after changing the logo or those colours:

    python3 scripts/make-app-icons.py

Writes:
  ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png    1024x1024, no transparency (App Store rule)
  android/app/src/main/res/mipmap-*/ic_launcher.png                    square legacy icon
  android/app/src/main/res/mipmap-*/ic_launcher_round.png              round legacy icon
  android/app/src/main/res/mipmap-*/ic_launcher_foreground.png         adaptive icon foreground (transparent)
  android/app/src/main/res/values/ic_launcher_background.xml           adaptive icon background colour

Needs Pillow (pip install pillow).
"""

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent

# AppLogo.vue: <polygon points="12 2 19 21 12 17 5 21 12 2" />, viewBox 24x24, stroke-width 2
ARROW = [(12, 2), (19, 21), (12, 17), (5, 21)]
STROKE = 2.0
CENTER = (12, 11.5)  # middle of the arrow's bounding box

PRIMARY = (0xBF, 0xE0, 0x5B)  # --color-primary
ON_PRIMARY = (0x1C, 0x1C, 0x1E)  # --color-on-primary

SUPERSAMPLE = 4  # draw this many times larger, then shrink: smooth edges

# Arrow height (stroke included) as a share of the icon's side
ICON_HEIGHT = 0.56
# Adaptive icons: launchers crop the 108 dp foreground to as little as the middle 66 dp, so the arrow stays well inside
FOREGROUND_HEIGHT = 0.56 * 66 / 108

ANDROID_DENSITIES = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}


def draw_arrow(size: int, height: float, background) -> Image.Image:
    """The arrow centred on a size x size image. background: an RGB tuple, or None for transparent."""
    n = size * SUPERSAMPLE
    image = Image.new("RGBA", (n, n), (*background, 255) if background else (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    scale = height * n / (ARROW[1][1] - ARROW[0][1] + STROKE)
    points = [((x - CENTER[0]) * scale + n / 2, (y - CENTER[1]) * scale + n / 2) for x, y in ARROW]
    width = STROKE * scale
    for a, b in zip(points, points[1:] + points[:1]):
        draw.line([a, b], fill=ON_PRIMARY, width=round(width))
    for x, y in points:  # round joins, like stroke-linejoin="round"
        draw.ellipse([x - width / 2, y - width / 2, x + width / 2, y + width / 2], fill=ON_PRIMARY)
    return image.resize((size, size), Image.LANCZOS)


def round_mask(image: Image.Image) -> Image.Image:
    n = image.width * SUPERSAMPLE
    mask = Image.new("L", (n, n), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, n - 1, n - 1], fill=255)
    out = image.copy()
    out.putalpha(mask.resize(image.size, Image.LANCZOS))
    return out


def main():
    ios = ROOT / "ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png"
    draw_arrow(1024, ICON_HEIGHT, PRIMARY).convert("RGB").save(ios)
    print(ios.relative_to(ROOT))

    res = ROOT / "android/app/src/main/res"
    for density, factor in ANDROID_DENSITIES.items():
        folder = res / f"mipmap-{density}"
        legacy = round(48 * factor)
        square = draw_arrow(legacy, ICON_HEIGHT, PRIMARY)
        square.convert("RGB").save(folder / "ic_launcher.png")
        round_mask(square).save(folder / "ic_launcher_round.png")
        draw_arrow(round(108 * factor), FOREGROUND_HEIGHT, None).save(folder / "ic_launcher_foreground.png")
        print(folder.relative_to(ROOT))

    color = "#{:02X}{:02X}{:02X}".format(*PRIMARY)
    (res / "values/ic_launcher_background.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
        f'    <color name="ic_launcher_background">{color}</color>\n</resources>\n'
    )
    print((res / "values/ic_launcher_background.xml").relative_to(ROOT))


if __name__ == "__main__":
    main()
