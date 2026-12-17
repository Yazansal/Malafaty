"""Local, generated fixtures for both PDF-to-Word export modes."""

import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from zipfile import ZipFile

from docx import Document
from PIL import Image, ImageDraw
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen.canvas import Canvas

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src-tauri" / "engine"))
from pdf_word import convert_pdf_word, logical_line, normalize_glyph, scanned_grids


class WordExportTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.source = Path(folder.name) / "example.pdf"
        self.output = self.source.with_suffix(".docx")
        self.pdf = Canvas(str(self.source), pagesize=(420, 280))

    def export(self, layout=False):
        self.pdf.save()
        convert_pdf_word(self.source, self.output, 144, layout)
        return Document(self.output)

    def test_illustrated_cover_then_editable_text(self):
        cover = Image.new("RGB", (420, 280), "purple")
        self.pdf.drawImage(ImageReader(cover), 0, 0, 420, 280)
        self.pdf.drawString(30, 30, "Illustrated cover")
        self.pdf.showPage()
        self.pdf.drawString(30, 245, "Editable title")
        self.pdf.linkURL("https://example.org/", (30, 241, 130, 260))
        with patch("pdf_word.scan_text", side_effect=AssertionError("unexpected OCR")):
            doc = self.export()
        self.assertEqual(len(doc.sections), 1)
        self.assertGreater(doc.sections[0].page_width, doc.sections[0].page_height)
        self.assertEqual(len(doc.element.xpath("//wp:anchor")), 1)
        self.assertTrue(doc.paragraphs[1].paragraph_format.page_break_before)
        self.assertEqual(doc.element.xpath("//w:hyperlink//w:t/text()"), ["Editable title"])

    def test_ruled_notebook_preserves_drawing_and_photo_insert(self):
        for photo in (False, True):
            for y in range(20, 270, 12):
                self.pdf.line(20, y, 400, y)
            if photo:
                self.pdf.drawImage(ImageReader(Image.new("RGB", (80, 60), "navy")), 40, 40)
            else:
                self.pdf.drawString(40, 240, "Notes and equations")
                for j in range(40):
                    path = self.pdf.beginPath()
                    path.moveTo(60, 50 + j)
                    for x in range(40):
                        path.lineTo(60 + x, 50 + j + x % 3)
                    self.pdf.drawPath(path)
            self.pdf.showPage()
        with patch("pdf_word.scan_text", side_effect=AssertionError("unexpected OCR")):
            doc = self.export()
        self.assertEqual(len(doc.element.xpath("//wp:anchor")), 2)
        self.assertFalse(doc.element.xpath("//w:t"))
        with ZipFile(self.output) as archive:
            pictures = [p for p in archive.namelist() if p.startswith("word/media/")]
            self.assertEqual(len(pictures), 2)
            for image in pictures:
                with archive.open(image) as stream, Image.open(stream) as im:
                    self.assertGreaterEqual(im.width, 420 * 210 / 72)

    def test_repeated_prose_is_not_a_grid(self):
        lines = [f"Display the contents of the following record {n}" for n in range(5)]
        for i, text in enumerate(lines):
            self.pdf.drawString(25, 220 - 18 * i, text)
        doc = self.export()
        self.assertFalse(doc.tables)
        self.assertEqual([p.text for p in doc.paragraphs if p.text], lines)
        self.assertFalse(doc.element.xpath("//w:framePr"))

    def test_bordered_and_borderless_tables_remain_editable(self):
        rows = [("Label", "Total"), ("First", "100"), ("Second", "150"), ("Third", "200")]
        for ruled in (True, False):
            if ruled:
                self.pdf.grid([20, 130, 245], [230, 205, 180, 155, 130])
            for i, (label, value) in enumerate(rows):
                self.pdf.drawString(26, 212 - i * 25, label)
                self.pdf.drawString(136, 212 - i * 25, value)
            self.pdf.showPage()
        doc = self.export()
        self.assertEqual(len(doc.tables), 2)
        for table in doc.tables:
            self.assertEqual([tuple(c.text for c in r.cells) for r in table.rows], rows)

    def test_layout_preserves_mixed_page_sizes_without_ocr(self):
        self.pdf.drawString(25, 190, "First page")
        self.pdf.showPage()
        self.pdf.setPageSize((280, 420))
        self.pdf.drawString(25, 390, "Second page")
        with patch("pdf_word.scan_text", side_effect=AssertionError("unexpected OCR")):
            doc = self.export(layout=True)
        self.assertEqual(len(doc.element.xpath("//wp:anchor")), 2)
        self.assertEqual(
            [(s.page_width.pt, s.page_height.pt) for s in doc.sections], [(420, 280), (280, 420)]
        )
        self.assertFalse(doc.element.xpath("//w:t"))

    def test_mixed_direction_and_ligatures(self):
        self.assertEqual(normalize_glyph("diﬀerent ﬁles"), "different files")
        rtl, line = logical_line([(c,) for c in "105 ىلإ 101 نم"])
        self.assertTrue(rtl)
        self.assertEqual("".join(c for (c,) in line), "من 101 إلى 105")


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
