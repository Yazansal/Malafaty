"""Regression tests for PDF-to-Word conversion of scanned tables."""

import sys
import unittest
from pathlib import Path

from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src-tauri" / "engine"))
from pdf_word import scanned_grids


class ScannedTableTests(unittest.TestCase):
    def test_joins_offset_segments_into_editable_cells(self):
        scan = Image.new("RGB", (720, 720), "white")
        draw = ImageDraw.Draw(scan)

        # Offset the overlapping segments as a scanner might. The merger must
        # extend both horizontal and vertical rules to recover all four cells.
        for y in (90, 280, 470):
            draw.line((90, y, 430, y), fill="black", width=2)
            draw.line((410, y + 2, 630, y + 2), fill="black", width=2)
        for x in (90, 360, 630):
            draw.line((x, 90, x, 300), fill="black", width=2)
            draw.line((x + 2, 280, x + 2, 470), fill="black", width=2)

        tables = scanned_grids(scan, 518.4, 518.4)
        self.assertEqual([len(cells) for cells in tables], [4])


if __name__ == "__main__":
    unittest.main()
