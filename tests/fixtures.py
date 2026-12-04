"""Generate original fixtures and independently read back converter outputs."""
from pathlib import Path
import csv
import sys
import zipfile
import xml.etree.ElementTree as XML


def create(root):
    from PIL import Image
    from docx import Document
    from openpyxl import Workbook
    from pptx import Presentation
    from pptx.util import Inches
    from reportlab.pdfgen.canvas import Canvas

    with Image.open(root / "sample.png") as image:
        image.save(root / "sample.webp", "WEBP", lossless=True)
    doc = Document()
    doc.add_paragraph("Editable fixture")
    doc.save(root / "sample.docx")
    presentation = Presentation()
    slide = presentation.slides.add_slide(presentation.slide_layouts[6])
    slide.shapes.add_textbox(Inches(1), Inches(1), Inches(8), Inches(2)).text = "Editable fixture"
    presentation.save(root / "sample.pptx")
    book = Workbook()
    book.active.append(["name", "value"])
    book.active.append(["alpha", 42])
    book.active.append(["إختبار", 7])
    book.save(root / "sample.xlsx")
    canvas = Canvas(str(root / "sample.pdf"), pageCompression=0)
    canvas.setFont("Helvetica-Bold", 18)
    canvas.setFillColorRGB(0.2, 0.35, 0.7)
    canvas.drawString(50, 780, "Offline conversion fixture")
    canvas.setFont("Helvetica", 12)
    canvas.setFillColorRGB(0, 0, 0)
    canvas.drawImage(str(root / "sample.png"), 50, 510, width=160, height=96)
    for x in (50, 140, 220):
        canvas.line(x, 645, x, 720)
    for y in (645, 670, 695, 720):
        canvas.line(50, y, 220, y)
    for y, left, right in ((701, "Name", "Value"), (676, "Alpha", "42"), (651, "Beta", "18")):
        canvas.drawString(57, y, left)
        canvas.drawString(147, y, right)
    canvas.showPage()
    canvas.drawString(50, 780, "Second fixture page")
    canvas.showPage()
    canvas.save()
    canvas = Canvas(str(root / "second.pdf"))
    canvas.drawString(50, 780, "Merged fixture page")
    canvas.save()


def verify(src, target, output):
    from PIL import Image
    from docx import Document
    from openpyxl import load_workbook
    from pypdf import PdfReader
    from pptx import Presentation

    if src == "pdf" and target in ("png", "jpg", "webp", "images"):
        images = sorted(output.iterdir())
        assert len(images) == (1 if target == "images" else 2), images
        for image in images:
            with Image.open(image) as pixels:
                pixels.load()
                assert pixels.width >= 160 and pixels.height >= 96
                expected = {"png": "PNG", "jpg": "JPEG", "webp": "WEBP", "images": "PNG"}
                assert pixels.format == expected[target]
    elif target == "pdf":
        assert len(PdfReader(output).pages) == 1
        assert len(PdfReader(output).pages[0].images) == 1
    elif target in ("png", "jpg", "webp", "gif"):
        with Image.open(output) as pixels:
            pixels.load()
            assert pixels.size == (160, 96)
            assert pixels.format == {"png": "PNG", "jpg": "JPEG", "webp": "WEBP", "gif": "GIF"}[target]
    elif target == "docx":
        from io import BytesIO

        document = Document(output)
        text = "\n".join(p.text for p in document.paragraphs)
        assert "Offline conversion fixture" in text and "Second fixture page" in text, text
        heading = next(p for p in document.paragraphs if "Offline conversion fixture" in p.text)
        assert any(run.bold and run.font.size.pt == 18 and str(run.font.color.rgb) == "3359B2"
                   for run in heading.runs if run.font.size)
        assert len(document.inline_shapes) == 1
        with zipfile.ZipFile(output) as package:
            media = [name for name in package.namelist() if name.startswith("word/media/")]
            assert len(media) == 1
            with Image.open(BytesIO(package.read(media[0]))) as picture:
                assert picture.width >= 160 and picture.height >= 96
                left = picture.getpixel((picture.width // 4, picture.height // 2))
                right = picture.getpixel((3 * picture.width // 4, picture.height // 2))
                assert right[0] - left[0] >= 60 and left[2] == right[2] == 165
        assert len(document.tables) == 1
        assert document.tables[0].cell(1, 0).text == "Alpha"
    elif target == "docx-layout":
        from io import BytesIO
        import pypdfium2

        document = Document(output)
        assert len(document.sections) == 2
        namespaces = {"wp": "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"}
        with zipfile.ZipFile(output) as package, pypdfium2.PdfDocument(output.parent/"sample.pdf") as pdf:
            content = XML.fromstring(package.read("word/document.xml"))
            assert len(content.findall(".//wp:anchor", namespaces)) == 2
            media = [name for name in package.namelist() if name.startswith("word/media/")]
            assert len(media) == 2
            for index, name in enumerate(media):
                page = pdf[index]
                bitmap = page.render(scale=100/72)
                with Image.open(BytesIO(package.read(name))) as picture:
                    reference = bitmap.to_pil().convert("RGB")
                    assert picture.size == reference.size and picture.convert("RGB").tobytes() == reference.tobytes()
                bitmap.close()
                page.close()
    elif target == "pptx":
        slides = Presentation(output).slides
        assert len(slides) == 2 and all(len(slide.shapes) == 1 for slide in slides)
    elif target in ("txt", "md", "html"):
        text = output.read_text(encoding="utf-8")
        assert "Offline conversion fixture" in text and "Second fixture page" in text, text
        if target == "html":
            assert "<!doctype html>" in text
    elif target == "epub":
        with zipfile.ZipFile(output) as book:
            assert book.infolist()[0].filename == "mimetype"
            assert book.infolist()[0].compress_type == zipfile.ZIP_STORED
            assert book.read("mimetype") == b"application/epub+zip"
            for name in ("META-INF/container.xml", "package.opf", "nav.xhtml", "text.xhtml"):
                XML.fromstring(book.read(name))
            assert b"Offline conversion fixture" in book.read("text.xhtml")
    elif target in ("xlsx", "tables"):
        book = load_workbook(output, read_only=True)
        try:
            rows = list(book.worksheets[0].values)
            if src == "pdf":
                assert rows == [("Name", "Value"), ("Alpha", "42"), ("Beta", "18")], rows
            else:
                assert rows[1] == ("alpha", "42") and rows[2] == ("إختبار", "7"), rows
        finally:
            book.close()
    elif target in ("csv", "tsv"):
        with output.open(encoding="utf-8", newline="") as stream:
            rows = list(csv.reader(stream, delimiter="\t" if target == "tsv" else ","))
        assert rows[1] == ["alpha", "42"] and rows[2] == ["إختبار", "7"], rows
    elif target == "split":
        parts = sorted(output.iterdir())
        assert len(parts) == 2
        assert "Offline conversion fixture" in PdfReader(parts[0]).pages[0].extract_text()
        assert "Second fixture page" in PdfReader(parts[1]).pages[0].extract_text()
    elif target in ("rotate", "remove-pages", "crop", "page-numbers", "watermark"):
        original = PdfReader(output.parent / "sample.pdf")
        pages = PdfReader(output).pages
        assert len(pages) == (1 if target == "remove-pages" else 2)
        assert "Offline conversion fixture" in pages[0].extract_text()
        assert len(pages[0].images) == len(original.pages[0].images) == 1
        if target == "remove-pages":
            return
        assert "Second fixture page" in pages[1].extract_text()
        assert tuple(pages[0].cropbox) == tuple(original.pages[0].cropbox)
        assert pages[0].rotation == original.pages[0].rotation
        if target == "rotate":
            assert pages[1].rotation == 270
        elif target == "crop":
            assert tuple(pages[1].cropbox) == tuple(float(value) + offset for value, offset in zip(
                original.pages[1].cropbox, (24, 24, -24, -24)))
            assert tuple(pages[1].mediabox) == tuple(original.pages[1].mediabox)
        else:
            stamp = "Café fixture" if target == "watermark" else "10"
            assert stamp in pages[1].extract_text().splitlines()
            assert stamp not in pages[0].extract_text().splitlines()
    elif target in ("merge", "compress", "pages"):
        pages = PdfReader(output).pages
        assert len(pages) == {"merge": 3, "compress": 2, "pages": 1}[target]
        if target == "merge":
            assert "Merged fixture page" in pages[2].extract_text()
        elif target == "pages":
            assert "Second fixture page" in pages[0].extract_text()
        else:
            assert "Offline conversion fixture" in pages[0].extract_text()
    else:
        raise AssertionError(target)


def create_ocr(root, languages):
    from PIL import Image, ImageDraw, ImageFont, features

    variants = list(Path("/usr/share/fonts").rglob("DejaVuSans.ttf"))
    variants += [Path("C:/Windows/Fonts/arial.ttf")]
    face = next(path for path in variants if path.is_file())
    font = ImageFont.truetype(str(face), 155)
    for language in languages.split("+"):
        image = Image.new("RGB", (1800, 330), "white")
        draw = ImageDraw.Draw(image)
        if language == "ara":
            assert features.check_feature("raqm"), "Arabic test fixture needs complex text shaping"
            draw.text((80, 50), "مرحبا بالعالم", font=font, fill="black", direction="rtl", language="ar")
        else:
            draw.text((80, 50), "OFFLINE OCR TEST", font=font, fill="black")
        for fmt in ("png", "jpg", "pdf"):
            image.save(root / f"scan-{language}.{fmt}", resolution=150, dpi=(150, 150))


def system_verify(adapter, src, target, output, lang):
    from pypdf import PdfReader
    from docx import Document

    if adapter == "ocr":
        if target == "ocr-pdf":
            pages = PdfReader(output).pages
            assert len(pages) == 1
            text = pages[0].extract_text()
            if lang == "ara":
                import pypdfium2 as pdfium
                with pdfium.PdfDocument(output) as document:
                    page = document[0]
                    page_text = page.get_textpage()
                    text += "\n" + page_text.get_text_range()
                    page_text.close()
                    page.close()
        else:
            text = "\n".join(p.text for p in Document(output).paragraphs)
        text = text.replace("\u200f", "").replace("\u202b", "").replace("\u202c", "")
        if lang == "ara":
            assert "مرحبا" in text or "بالعالم" in text, repr(text)
        else:
            assert "OFFLINE" in text and "TEST" in text, repr(text)
    elif adapter == "cairo":
        assert XML.parse(output).getroot().tag.endswith("}svg")
    elif adapter == "poppler-render":
        verify("pdf", target, output)
    elif adapter in ("office", "microsoft-office"):
        if target == "pdf":
            text = "\n".join(p.extract_text() for p in PdfReader(output).pages)
            expected = "Alpha" if src in ("csv", "tsv") else "alpha" if src == "xlsx" else "Editable fixture"
            assert expected in text, repr(text)
        elif target == "docx":
            assert "Editable fixture" in "\n".join(p.text for p in Document(output).paragraphs)
        elif target == "doc":
            assert output.read_bytes()[:8] == bytes.fromhex("d0cf11e0a1b11ae1")
        elif target == "odt":
            with zipfile.ZipFile(output) as archive:
                assert b"Editable fixture" in archive.read("content.xml")
    elif adapter == "pandoc":
        expected = "Editable fixture"
        if target == "epub":
            with zipfile.ZipFile(output) as archive:
                assert "mimetype" in archive.namelist()
                assert any(expected.encode() in archive.read(path) for path in archive.namelist() if path.endswith(".xhtml"))
        elif target == "docx":
            assert expected in "\n".join(p.text for p in Document(output).paragraphs)
        else:
            assert expected in output.read_text(encoding="utf-8")
    elif adapter == "parquet":
        if target == "parquet":
            from pyarrow.parquet import read_table
            assert read_table(output).to_pylist() == [{"Name": "Alpha", "Value": 42}]
        else:
            with output.open(encoding="utf-8", newline="") as file:
                assert list(csv.reader(file)) == [["Name", "Value"], ["Alpha", "42"]]
    elif adapter == "font":
        from fontTools.ttLib import TTFont
        with TTFont(output) as font:
            assert font.flavor == ("woff" if target == "woff" else None)
            assert ord("A") in font.getBestCmap()
    elif adapter in ("trimesh", "ocp"):
        import trimesh
        import numpy
        mesh = trimesh.load_mesh(output, file_type=target)
        assert len(mesh.faces) == 12
        assert numpy.allclose(sorted(mesh.extents), [5, 10, 20]), mesh.extents
    else:
        raise AssertionError(adapter)


def create_mesh(root, extra):
    import trimesh

    mesh = trimesh.creation.box(extents=(5, 10, 20))
    for fmt in ("obj", "stl", "ply"):
        mesh.export(root / f"sample.{fmt}")
    if extra == "cad":
        from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
        from OCP.IFSelect import IFSelect_RetDone
        from OCP.STEPControl import STEPControl_AsIs, STEPControl_Writer

        writer = STEPControl_Writer()
        solid = BRepPrimAPI_MakeBox(5, 10, 20).Shape()
        assert writer.Transfer(solid, STEPControl_AsIs) == IFSelect_RetDone
        assert writer.Write(str(root / "sample.step")) == IFSelect_RetDone


if sys.argv[1] == "make":
    create(Path(sys.argv[2]))
elif sys.argv[1] == "make-ocr":
    create_ocr(Path(sys.argv[2]), sys.argv[3])
elif sys.argv[1] == "system-verify":
    system_verify(sys.argv[2], sys.argv[3], sys.argv[4], Path(sys.argv[5]), sys.argv[6])
elif sys.argv[1] == "make-mesh":
    create_mesh(Path(sys.argv[2]), sys.argv[3])
else:
    verify(sys.argv[2], sys.argv[3], Path(sys.argv[4]))
