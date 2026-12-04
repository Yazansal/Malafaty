"""Optional conversion adapters. Called as an isolated subprocess by the worker."""

import csv
from datetime import datetime, timezone
import html
import importlib
import importlib.metadata
import json
from io import BytesIO
import math
import re
import subprocess
import sys
import tempfile
import uuid
import zipfile
from pathlib import Path


PACKAGE_NAMES = {
    "pypdf": "pypdf", "pypdfium2": "pypdfium2", "docx": "python-docx",
    "pptx": "python-pptx", "openpyxl": "openpyxl", "PIL": "Pillow",
    "pdfplumber": "pdfplumber", "fontTools": "fonttools", "pyarrow": "pyarrow",
    "trimesh": "trimesh", "OCP": "cadquery-ocp-novtk", "reportlab": "reportlab",
}


def probe():
    versions = {}
    for module, distribution in PACKAGE_NAMES.items():
        try:
            importlib.import_module(module)
            versions[module] = importlib.metadata.version(distribution)
        except Exception:
            continue
    if "PIL" in versions:
        from PIL import features
        if features.check("webp"):
            versions["pillow_webp"] = versions["PIL"]
    print(json.dumps(versions))


def pdf_reader(path):
    from pypdf import PdfReader

    document = PdfReader(path)
    if document.is_encrypted:
        raise ValueError("Password-protected PDFs are unsupported")
    if not 1 <= len(document.pages) <= 500:
        raise ValueError("Expected a PDF with 1–500 pages")
    return document


def extract_text(path):
    pages = [page.extract_text() or "" for page in pdf_reader(path).pages]
    if not any(text.strip() for text in pages):
        raise ValueError("No selectable text found. Use OCR for scanned pages.")
    return pages


def word_file(pages, output):
    from docx import Document
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    document = Document()
    for index, text in enumerate(pages):
        if index:
            document.add_page_break()
        for line in text.strip().splitlines():
            paragraph = document.add_paragraph(line)
            if re.search(r"[\u0600-\u06ff]", line):
                bidi = OxmlElement("w:bidi")
                bidi.set(qn("w:val"), "1")
                paragraph._p.get_or_add_pPr().append(bidi)
    document.save(output)


def text_output(pages, target, output):
    if target == "docx":
        word_file(pages, output)
        return
    if target == "html":
        sections = "\n".join(
            f'<section><pre dir="auto">{html.escape(page)}</pre></section>' for page in pages
        )
        text = '<!doctype html>\n<html><head><meta charset="utf-8"><title>Converted PDF</title></head><body>' + sections + '</body></html>'
    elif target == "md":
        text = "\n\n---\n\n".join(
            "\n\n".join(re.sub(r"([\\#*_\x60\[\]<>!|~+\-])", r"\\\1", line)
                        for line in page.strip().splitlines() if line.strip())
            for page in pages
        )
    else:
        text = "\n\f\n".join(pages)
    output.write_text(text + "\n", encoding="utf-8")


def render_pages(source, dpi):
    import pypdfium2 as pdfium

    with pdfium.PdfDocument(source) as document:
        if not 1 <= len(document) <= 500:
            raise ValueError("Expected a PDF with 1–500 pages")
        for page in document:
            try:
                width, height = page.get_size()
                scale = dpi / 72
                if width * height * scale**2 > 32_000_000:
                    raise ValueError("A PDF page exceeds 32 megapixels at the selected DPI")
                bitmap = page.render(scale=scale)
                try:
                    yield bitmap.to_pil().copy()
                finally:
                    bitmap.close()
            finally:
                page.close()


def save_image(image, target, path, quality):
    from PIL import Image

    if target == "jpg":
        pixels = image.convert("RGBA")
        solid = Image.new("RGB", pixels.size, "white")
        solid.paste(pixels, mask=pixels.getchannel("A"))
        solid.save(path, "JPEG", quality=quality)
    elif target == "webp":
        image.save(path, "WEBP", lossless=True)
    else:
        image.save(path, target.upper())


def render_output(source, target, output, settings):
    output.mkdir()
    for index, image in enumerate(render_pages(source, settings["dpi"]), 1):
        save_image(image, target, output / f"page-{index:03d}.{target}", settings["jpeg_quality"])


def slide_output(source, output, settings):
    from pptx import Presentation
    from io import BytesIO

    presentation = Presentation()
    for image in render_pages(source, settings["dpi"]):
        slide = presentation.slides.add_slide(presentation.slide_layouts[6])
        ratio = min(presentation.slide_width / image.width, presentation.slide_height / image.height)
        width, height = int(image.width * ratio), int(image.height * ratio)
        data = BytesIO()
        image.save(data, "PNG")
        data.seek(0)
        slide.shapes.add_picture(data, (presentation.slide_width - width) // 2,
                                 (presentation.slide_height - height) // 2, width, height)
    presentation.save(output)


def epub_output(source, output):
    title = html.escape(source.stem)
    book_id = uuid.uuid4().urn
    paragraphs = "\n".join(
        f'<p dir="auto">{html.escape(line)}</p>'
        for page in extract_text(source) for line in page.splitlines() if line.strip()
    )
    xhtml = '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>' + title + '</title></head><body>' + paragraphs + '</body></html>'
    navigation = '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol><li><a href="text.xhtml">' + title + '</a></li></ol></nav></body></html>'
    modified = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    package = f'<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">{book_id}</dc:identifier><dc:title>{title}</dc:title><dc:language>und</dc:language><meta property="dcterms:modified">{modified}</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="text" href="text.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="text"/></spine></package>'
    container = '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        archive.writestr("META-INF/container.xml", container)
        archive.writestr("package.opf", package)
        archive.writestr("text.xhtml", xhtml)
        archive.writestr("nav.xhtml", navigation)


def write_pdf(writer, output):
    with output.open("wb") as stream:
        writer.write(stream)


def selected_pages(expression, count):
    if not expression:
        return list(range(count))
    result = []
    for part in expression.split(","):
        ends = [int(value) for value in part.split("-")]
        first, last = ends[0], ends[-1]
        if not 1 <= first <= last <= count:
            raise ValueError(f"Range {part} must be within pages 1–{count}")
        if len(result) + last - first + 1 > 500:
            raise ValueError("Page selection exceeds 500 pages")
        result.extend(range(first - 1, last))
    return result


def stamp_page(page, text, watermark):
    from pypdf import PdfReader
    from reportlab.pdfbase.pdfmetrics import stringWidth
    from reportlab.pdfgen.canvas import Canvas

    box = page.cropbox
    left, bottom, width, height = map(float, (box.left, box.bottom, box.width, box.height))
    if not all(math.isfinite(value) for value in (left, bottom, width, height)) or min(width, height) < 12:
        raise ValueError("The visible page is too small to stamp")
    rotation = page.rotation % 360
    transforms = {
        0: (1, 0, 0, 1, left, bottom),
        90: (0, 1, -1, 0, left + width, bottom),
        180: (-1, 0, 0, -1, left + width, bottom + height),
        270: (0, -1, 1, 0, left, bottom + height),
    }
    if rotation not in transforms:
        raise ValueError("Expected a page rotation in increments of 90 degrees")
    if rotation in (90, 270):
        width, height = height, width
    buffer = BytesIO()
    canvas = Canvas(buffer, pagesize=(width, height), invariant=True)
    if watermark:
        font = "Helvetica-Bold"
        text_width = max(1, stringWidth(text, font, 1))
        size = min(84, min(width, height) / 7, min(width, height) * 0.94 / text_width)
        canvas.setFillColorRGB(0.18, 0.29, 0.40)
        canvas.setFillAlpha(0.23)
        canvas.translate(width / 2, height / 2)
        canvas.rotate(35)
        canvas.setFont(font, size)
        canvas.drawCentredString(0, -size / 3, text)
    else:
        size = min(11, height / 12, width * 0.8 / stringWidth(text, "Helvetica", 1))
        canvas.setFont("Helvetica", size)
        canvas.drawCentredString(width / 2, min(21, height / 6), text)
    canvas.save()
    page.merge_transformed_page(PdfReader(buffer).pages[0], transforms[rotation])


def edit_pdf(document, writer, target, settings):
    indices = sorted(set(selected_pages(settings.get("pages"), len(document.pages))))
    if target == "remove-pages":
        if len(indices) == len(document.pages):
            raise ValueError("Keep at least one page in the PDF")
        keep = sorted(set(range(len(document.pages))) - set(indices))
        writer.append(document, pages=keep, import_outline=False)
        return
    writer.clone_document_from_reader(document)
    if target == "watermark":
        text = settings["watermark"]
        try:
            text.encode("cp1252")
        except UnicodeEncodeError as error:
            raise ValueError("Watermarks support Western European text") from error
        if writer.pdf_header < "%PDF-1.4":
            writer.pdf_header = "%PDF-1.4"
    for offset, index in enumerate(indices):
        page = writer.pages[index]
        if target == "rotate":
            page.rotate(settings["rotation"])
        elif target == "crop":
            unit = float(page.user_unit)
            if not math.isfinite(unit) or unit <= 0:
                raise ValueError("The PDF uses an invalid page scale")
            margin = settings["margin"] / unit
            box = page.cropbox
            if min(float(box.width), float(box.height)) <= 2 * margin:
                raise ValueError(f"The crop margin is too large for page {index + 1}")
            box.lower_left = (float(box.left) + margin, float(box.bottom) + margin)
            box.upper_right = (float(box.right) - margin, float(box.top) - margin)
        elif target == "page-numbers":
            stamp_page(page, str(settings["start"] + offset), False)
        else:
            stamp_page(page, text, True)


def pdf_tools(inputs, target, output, settings):
    from pypdf import PdfWriter

    document = pdf_reader(inputs[0])
    writer = PdfWriter()
    if target == "compress":
        writer.clone_document_from_reader(document)
        for page in writer.pages:
            page.compress_content_streams()
        writer.compress_identical_objects()
    elif target == "merge":
        total = 0
        for path in inputs:
            part = pdf_reader(path)
            total += len(part.pages)
            if total > 500:
                raise ValueError("Merged document would exceed 500 pages")
            writer.append(part, import_outline=False)
    elif target == "split":
        output.mkdir()
        for index, page in enumerate(document.pages, 1):
            part = PdfWriter()
            part.add_page(page)
            write_pdf(part, output / f"page-{index:03d}.pdf")
        return
    elif target == "pages":
        for index in selected_pages(settings["pages"], len(document.pages)):
            writer.add_page(document.pages[index])
    else:
        edit_pdf(document, writer, target, settings)
    write_pdf(writer, output)


def embedded_images(source, output):
    output.mkdir()
    count = 0
    for index, page in enumerate(pdf_reader(source).pages, 1):
        for position, image in enumerate(page.images, 1):
            if image.name.startswith("~"):
                continue
            if image.image.width * image.image.height > 32_000_000:
                raise ValueError("An embedded image exceeds 32 megapixels")
            image.image.save(output / f"page-{index:03d}-image-{position:03d}.png", "PNG")
            count += 1
            if count > 1000:
                raise ValueError("PDF contains more than 1,000 images")
    if not count:
        raise ValueError("No embedded raster images found")


def workbook_rows(sheet, rows):
    from openpyxl.cell import WriteOnlyCell

    for values in rows:
        cells = []
        for value in values:
            cell = WriteOnlyCell(sheet, value=value)
            if isinstance(value, str):
                cell.data_type = "s"
            cells.append(cell)
        sheet.append(cells)


def pdf_tables(source, output):
    import openpyxl
    import pdfplumber

    workbook = openpyxl.Workbook(write_only=True)
    found = False
    with pdfplumber.open(source) as document:
        if len(document.pages) > 500:
            raise ValueError("PDF exceeds 500 pages")
        for index, page in enumerate(document.pages, 1):
            for position, table in enumerate(page.extract_tables(), 1):
                sheet = workbook.create_sheet(f"Page {index} Table {position}")
                workbook_rows(sheet, table)
                found = True
            page.close()
    if not found:
        raise ValueError("No ruled tables found in the PDF")
    workbook.save(output)


def sheet_output(source, target, output):
    import openpyxl

    if target == "xlsx":
        workbook = openpyxl.Workbook(write_only=True)
        sheet = workbook.create_sheet("Table")
        with source.open(newline="", encoding="utf-8-sig") as stream:
            workbook_rows(sheet, csv.reader(stream, delimiter="\t" if source.suffix.lower() == ".tsv" else ","))
        workbook.save(output)
    else:
        workbook = openpyxl.load_workbook(source, read_only=True, data_only=True, keep_links=False)
        try:
            with output.open("w", newline="", encoding="utf-8") as stream:
                writer = csv.writer(stream, delimiter="\t" if target == "tsv" else ",")
                writer.writerows(workbook.worksheets[0].values)
        finally:
            workbook.close()


def run_ocr(source, target, output, settings, tesseract):
    from PIL import Image
    from pypdf import PdfWriter

    Image.MAX_IMAGE_PIXELS = 32_000_000
    with tempfile.TemporaryDirectory(dir=output.parent) as temporary:
        scratch = Path(temporary)
        with source.open("rb") as stream:
            is_pdf = b"%PDF-" in stream.read(1024)
        if is_pdf:
            images = render_pages(source, settings["dpi"])
        else:
            with Image.open(source) as image:
                images = [image.convert("RGB")]
        writer = PdfWriter()
        texts = []
        for index, image in enumerate(images):
            scan = scratch / "scan.png"
            image.save(scan, dpi=(settings["dpi"], settings["dpi"]))
            result = scratch / f"ocr-{index:03d}"
            kind = "pdf" if target == "ocr-pdf" else "txt"
            subprocess.run(
                [tesseract, str(scan), str(result), "-l", settings["ocr_language"],
                 "--dpi", str(settings["dpi"]), kind],
                check=True, timeout=180, stdin=subprocess.DEVNULL,
            )
            if kind == "pdf":
                writer.append(pdf_reader(result.with_suffix(".pdf")))
            else:
                texts.append(result.with_suffix(".txt").read_text(encoding="utf-8"))
        if target == "ocr-pdf":
            write_pdf(writer, output)
        else:
            if not any(text.strip() for text in texts):
                raise ValueError("OCR did not find editable text")
            word_file(texts, output)


def mesh_output(source, target, output):
    import trimesh
    import numpy

    with source.open("rb") as stream:
        mesh = trimesh.load_mesh(stream, file_type=source.suffix.lower()[1:],
                                 process=False, skip_materials=True)
    if len(mesh.faces) == 0 or not numpy.isfinite(mesh.vertices).all():
        raise ValueError("Expected a triangle mesh with finite vertex coordinates")
    geometry = trimesh.Trimesh(vertices=mesh.vertices, faces=mesh.faces, process=False)
    geometry.export(output, file_type=target)


def step_output(source, output):
    from OCP.BRepMesh import BRepMesh_IncrementalMesh
    from OCP.IFSelect import IFSelect_RetDone
    from OCP.STEPControl import STEPControl_Reader
    from OCP.StlAPI import StlAPI_Writer

    reader = STEPControl_Reader()
    if reader.ReadFile(str(source)) != IFSelect_RetDone or not reader.TransferRoots():
        raise ValueError("The STEP file has no readable CAD geometry")
    shape = reader.OneShape()
    if shape.IsNull():
        raise ValueError("The STEP file has no shape")
    mesher = BRepMesh_IncrementalMesh(shape, 0.1)
    if not mesher.IsDone():
        raise ValueError("Unable to tessellate the STEP geometry")
    writer = StlAPI_Writer()
    writer.ASCIIMode = False
    if not writer.Write(shape, str(output)):
        raise ValueError("Unable to export a valid STL")


def convert(adapter, target, output, settings, tesseract, inputs):
    source = inputs[0]
    if adapter == "pdf-text":
        text_output(extract_text(source), target, output)
    elif adapter == "pdf-render":
        render_output(source, target, output, settings)
    elif adapter == "pdf-slides":
        slide_output(source, output, settings)
    elif adapter == "pdf-tools":
        pdf_tools(inputs, target, output, settings)
    elif adapter == "pdf-images":
        embedded_images(source, output)
    elif adapter == "pdf-tables":
        pdf_tables(source, output)
    elif adapter == "epub":
        epub_output(source, output)
    elif adapter == "ocr":
        run_ocr(source, target, output, settings, tesseract)
    elif adapter == "sheet":
        sheet_output(source, target, output)
    elif adapter == "webp":
        from PIL import Image
        Image.MAX_IMAGE_PIXELS = 32_000_000
        with Image.open(source) as image:
            save_image(image, target, output, settings["jpeg_quality"])
    elif adapter == "image-pdf":
        from PIL import Image
        Image.MAX_IMAGE_PIXELS = 32_000_000
        with Image.open(source) as image:
            pixels = image.convert("RGBA")
            solid = Image.new("RGB", pixels.size, "white")
            solid.paste(pixels, mask=pixels.getchannel("A"))
            solid.save(output, "PDF", resolution=150)
    elif adapter == "parquet":
        import pyarrow.csv
        import pyarrow.parquet
        if target == "parquet":
            pyarrow.parquet.write_table(pyarrow.csv.read_csv(source), output)
        else:
            pyarrow.csv.write_csv(pyarrow.parquet.read_table(source), output)
    elif adapter == "font":
        from fontTools.ttLib import TTFont
        with TTFont(source) as font:
            if target == "ttf" and "glyf" not in font:
                raise ValueError("WOFF contains OpenType CFF outlines, not TrueType")
            font.flavor = "woff" if target == "woff" else None
            font.save(output)
    elif adapter == "trimesh":
        mesh_output(source, target, output)
    elif adapter == "ocp":
        step_output(source, output)
    else:
        raise ValueError(f"Unknown conversion adapter: {adapter}")


if __name__ == "__main__":
    if sys.argv[1:] == ["probe"]:
        probe()
    else:
        adapter, target, output, settings, tesseract, *inputs = sys.argv[1:]
        try:
            convert(adapter, target, Path(output), json.loads(settings), tesseract, list(map(Path, inputs)))
        except Exception as error:
            print(str(error), file=sys.stderr)
            sys.exit(1)
