"""Regression tests for PDF-to-Word conversion of scanned tables."""

import sys
import unittest
from pathlib import Path

from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src-tauri" / "engine"))
from pdf_word import convert_pdf_word, scanned_grids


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


class SearchableScanTests(unittest.TestCase):
    def test_editable_export_draws_printed_words_once(self):
        from tempfile import TemporaryDirectory
        from zipfile import ZipFile

        from docx import Document
        from reportlab.lib.utils import ImageReader
        from reportlab.pdfgen.canvas import Canvas

        text = "The first inspection was completed before the second shift started."
        with TemporaryDirectory() as tmp:
            source = Path(tmp) / "scan.pdf"
            output = Path(tmp) / "editable.docx"
            bitmap = Image.new("RGB", (600, 80), "white")
            ImageDraw.Draw(bitmap).text((20, 16), text, fill="black")
            pdf = Canvas(str(source), pagesize=(600, 100))
            pdf.drawImage(ImageReader(bitmap), 0, 10, 600, 80)
            layer = pdf.beginText(22, 65)
            layer.setTextRenderMode(3)
            layer.textLine(text)
            pdf.drawText(layer)
            pdf.showPage()
            pdf.save()

            convert_pdf_word(source, output, 144, False)
            self.assertEqual([p.text for p in Document(output).paragraphs if p.text], [text])
            with ZipFile(output) as archive:
                self.assertFalse(any(n.startswith("word/media/") for n in archive.namelist()))


if __name__ == "__main__":
    unittest.main()
