"""
Measure the blank DEH caterer packet so lib/catering-permit-pdf.ts can place
text precisely. Re-run this whenever public/assets/catering-packet-*.pdf is
replaced with a new DEH revision, then update the coordinates in that file.

    pip install pymupdf numpy scipy
    python3 scripts/measure-permit-pdf.py 1        # page index (0-based)

Prints, in PDF points with the origin at the bottom-left (what pdf-lib uses):
  • LABELS   – every text span: x range and baseline y
  • LINES    – horizontal rules/underlines: y, x0, x1  (text baseline ≈ y + 2.5)
  • BOXES    – checkbox centres found in the rendered page (≈10pt squares)
"""
import sys

import numpy as np
import pymupdf
from scipy import ndimage

PDF = "public/assets/catering-packet-2025-08-25.pdf"


def main(pno: int) -> None:
    doc = pymupdf.open(PDF)
    page = doc[pno]
    H = page.rect.height

    print(f"== page index {pno} (printed page {pno + 1}) {page.rect}")
    print("LABELS (x0-x1, baseline y, size, text)")
    for block in page.get_text("dict")["blocks"]:
        for line in block.get("lines", []):
            for span in line["spans"]:
                t = span["text"].strip()
                if t:
                    x0, _, x1, _ = span["bbox"]
                    print(f"  x={x0:6.1f}-{x1:6.1f} y={H - span['origin'][1]:6.1f} sz={span['size']:.1f} {t[:70]!r}")

    lines = set()
    for drawing in page.get_drawings():
        for item in drawing["items"]:
            if item[0] == "l":
                a, b = item[1], item[2]
                if abs(a.y - b.y) < 0.6 and abs(a.x - b.x) > 8:
                    lines.add((round(H - a.y, 1), round(min(a.x, b.x), 1), round(max(a.x, b.x), 1)))
            elif item[0] == "re":
                r = item[1]
                if r.height < 2 and r.width > 8:
                    lines.add((round(H - r.y0, 1), round(r.x0, 1), round(r.x1, 1)))
    print("LINES (y, x0, x1)")
    for ln in sorted(lines, key=lambda t: (-t[0], t[1])):
        print("  ", ln)

    # Checkboxes in this packet are drawn several different ways (vector
    # rects, glyphs, merged paths), so find them in the rendered image.
    zoom = 4
    pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), colorspace=pymupdf.csGRAY)
    img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width)
    labels, _ = ndimage.label(img < 140)
    print("BOXES (centre x, centre y, size) — hollow squares 8-13pt")
    found = []
    for i, sl in enumerate(ndimage.find_objects(labels)):
        h = (sl[0].stop - sl[0].start) / zoom
        w = (sl[1].stop - sl[1].start) / zoom
        if 8 <= w <= 13 and 8 <= h <= 13 and abs(w - h) < 2 and (labels[sl] == i + 1).mean() < 0.5:
            cx = sl[1].start / zoom + w / 2
            cy = H - (sl[0].start / zoom + h / 2)
            found.append((round(cx, 1), round(cy, 1), round(w, 1)))
    for b in sorted(found, key=lambda t: (-t[1], t[0])):
        print("  ", b)


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 1)
