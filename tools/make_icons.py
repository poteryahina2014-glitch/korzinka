"""Рисует значки Корзинки в docs/icons: чёрная корзинка на жёлтом (вид «Ценники»)."""
import math
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "docs" / "icons"
Y, K = "#ffdc1f", "#17181c"
SS = 4  # рисуем крупнее и уменьшаем — так края гладкие


def poly(d, pts, r, fill):
    """Многоугольник со скруглёнными углами радиуса r (точки — внешний контур, углы внутрь на r)."""
    cx, cy = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
    ins = [(x + math.copysign(min(r, abs(cx - x)), cx - x), y + math.copysign(min(r, abs(cy - y)), cy - y)) for x, y in pts]
    d.polygon(ins, fill=fill)
    d.line(ins + ins[:2], fill=fill, width=int(2 * r), joint="curve")
    for x, y in ins:
        d.ellipse([x - r, y - r, x + r, y + r], fill=fill)


def basket(d, cx, cy, u, col, hole):
    """Корзина: ручка, край, корпус с прорезями. u — половина ширины."""
    w = u * .17
    d.arc([cx - u * .58, cy - u * .98, cx + u * .58, cy + u * .18], 180, 360, fill=col, width=int(w))
    top, bot = cy - u * .16, cy + u * .86
    poly(d, [(cx - u * .88, top), (cx + u * .88, top), (cx + u * .66, bot), (cx - u * .66, bot)], u * .13, col)
    d.rounded_rectangle([cx - u, cy - u * .42, cx + u, cy - u * .12], radius=u * .13, fill=col)
    d.rectangle([cx - u * .9, cy - u * .12, cx + u * .9, cy - u * .045], fill=hole)
    for i in (-.4, 0, .4):
        a, b = (cx + u * i, cy + u * .17), (cx + u * i * .82, cy + u * .6)
        d.line([a, b], fill=hole, width=int(w * .8))
        for x, y in (a, b):
            q = w * .4
            d.ellipse([x - q, y - q, x + q, y + q], fill=hole)


def draw(size, maskable):
    n = size * SS
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if maskable:
        d.rectangle([0, 0, n, n], fill=Y)
    else:
        d.rounded_rectangle([0, 0, n - 1, n - 1], radius=n * .22, fill=Y)
    # у значка для телефона знак внутри «безопасной» зоны: края срезает форма значка
    basket(d, n / 2, n * .515, n * (.32 if maskable else .40), K, Y)
    return img.resize((size, size), Image.LANCZOS)


OUT.mkdir(parents=True, exist_ok=True)
draw(192, False).save(OUT / "icon-192.png")
draw(512, False).save(OUT / "icon-512.png")
draw(512, True).save(OUT / "maskable-512.png")
print("ok")
