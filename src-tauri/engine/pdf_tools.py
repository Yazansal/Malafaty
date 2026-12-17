"""PDF operations used by the desktop backend. Inputs and passwords travel through JSON."""

import base64
import csv
import ctypes
import io
import json
import os
import shutil
import subprocess
import sys
from contextlib import closing
from pathlib import Path

import pypdfium2 as pdfium
from PIL import Image
from pypdf import PdfReader, PdfWriter
from pypdf.constants import UserAccessPermissions
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas


def save_pdf(writer, output):
    with Path(output).open("wb") as handle:
        writer.write(handle)


def page_bitmap(document, page_number, rotation, limit):
    if not 1 <= page_number <= len(document):
        raise ValueError("Page number is outside the document.")
    with closing(document[page_number - 1]) as page:
        size = max(page.get_size())
        if size <= 0:
            raise ValueError("This PDF has an invalid page size.")
        with closing(page.render(scale=min(6, limit / size), rotation=rotation)) as bitmap:
            return bitmap.to_pil().convert("RGB")


def render(path, page_number, rotation, output, limit=1500):
    with pdfium.PdfDocument(path) as document:
        page_bitmap(document, page_number, rotation, limit).save(output)


def text_geometry(document, number):
    """Return glyph boxes in displayed coordinates before editor rotation."""
    if not 1 <= number <= len(document):
        raise ValueError("Page number is outside the document.")
    with closing(document[number - 1]) as page, closing(page.get_textpage()) as text:
        width, height = page.get_size()
        scale = 20000 / max(width, height)
        width, height = max(1, round(width * scale)), max(1, round(height * scale))

        def map_point(x, y):
            dx, dy = ctypes.c_int(), ctypes.c_int()
            pdfium.raw.FPDF_PageToDevice(page, 0, 0, width, height, 0, x, y, dx, dy)
            return max(0, min(1, dx.value / width)), max(0, min(1, dy.value / height))

        glyphs = []
        line = 0
        space = False
        for index in range(min(text.count_chars(), 120000)):
            codepoint = pdfium.raw.FPDFText_GetUnicode(text, index)
            if codepoint > 0x10FFFF:
                continue
            character = chr(codepoint)
            if character in "\r\n":
                line += 1
                space = False
                continue
            if character.isspace():
                space = True
                continue
            if not character.isprintable():
                continue
            left, bottom, right, top = text.get_charbox(index, loose=True)
            corners = [
                map_point(x, y) for x, y in ((left, top), (right, top), (left, bottom), (right, bottom))
            ]
            if corners[0] != corners[3]:
                glyphs.append([line, corners, (" " if space else "") + character])
                space = False
        return glyphs


def scan_geometry(document, number):
    words = recognize_words(page_bitmap(document, number, 0, 2600), "eng+ara", 3)
    # Decorative covers and sparse slides can fail automatic page segmentation.
    if not words:
        words = recognize_words(page_bitmap(document, number, 0, 1300), "ara+eng", 11)
    return words


def recognize_words(bitmap, languages, segmentation):
    pixels = io.BytesIO()
    bitmap.save(pixels, format="PNG")
    result = subprocess.run(
        [
            os.environ.get("MALAFATY_TESSERACT", "tesseract"),
            "stdin",
            "stdout",
            "-l",
            languages,
            "--psm",
            str(segmentation),
            "-c",
            "tessedit_create_tsv=1",
        ],
        input=pixels.getvalue(),
        capture_output=True,
        check=True,
        timeout=90,
        creationflags=0x08000000 if os.name == "nt" else 0,
    )
    words = []
    lines = {}
    for row in csv.DictReader(io.StringIO(result.stdout.decode("utf-8", errors="replace")), delimiter="\t"):
        if not row.get("text", "").strip() or row.get("level") != "5":
            continue
        key = tuple(row[field] for field in ("block_num", "par_num", "line_num"))
        n = lines.setdefault(key, len(lines))
        x1, y1, width, height = (int(row[field]) for field in ("left", "top", "width", "height"))
        l, t = max(0, x1) / bitmap.width, max(0, y1) / bitmap.height
        r, b = min(bitmap.width, x1 + width) / bitmap.width, min(bitmap.height, y1 + height) / bitmap.height
        if r > l and b > t:
            prefix = " " if words and words[-1][0] == n else ""
            words.append([n, [[l, t], [r, t], [l, b], [r, b]], prefix + row["text"].strip()])
    return words


def serve_reader():
    opened = None
    document = None
    try:
        for line in sys.stdin:
            try:
                request = json.loads(line)
                path = Path(request["input"])
                stat = path.stat()
                signature = (path, stat.st_mtime_ns, stat.st_size)
                if signature != opened:
                    if document is not None:
                        document.close()
                        document = None
                    opened = None
                    document = pdfium.PdfDocument(path)
                    opened = signature
                if request["operation"] == "info":
                    sizes = []
                    for index in range(len(document)):
                        sizes.append(document.get_page_size(index))
                    response = sizes
                elif request["operation"] == "text-boxes":
                    response = text_geometry(document, request["page"])
                else:
                    image = page_bitmap(document, request["page"], request["rotation"], request["limit"])
                    output = io.BytesIO()
                    image.save(output, format="JPEG", quality=88, subsampling=0)
                    response = "data:image/jpeg;base64," + base64.b64encode(output.getvalue()).decode("ascii")
                print(json.dumps({"value": response}), flush=True)
            except Exception as error:
                print(json.dumps({"error": str(error)}), flush=True)
    finally:
        if document is not None:
            document.close()


def page_range(value, total):
    if not value:
        return range(total)
    pages = []
    for item in value.split(","):
        bounds = [int(number.strip()) for number in item.strip().split("-")]
        first, last = bounds[0], bounds[-1]
        if len(bounds) > 2 or not 1 <= first <= total or not 1 <= last <= total:
            raise ValueError(f"Page range {item.strip()} is outside a {total}-page PDF.")
        step = 1 if first <= last else -1
        pages.extend(range(first - 1, last - 1 + step, step))
    return pages


def merge(items, output):
    writer = PdfWriter()
    for path, selection in items:
        reader = PdfReader(path)
        if reader.is_encrypted:
            raise ValueError("Unlock password-protected PDFs before merging or splitting them.")
        writer.append(reader, pages=list(page_range(selection, len(reader.pages))), import_outline=False)
    save_pdf(writer, output)


def annotate(page, image):
    page.transfer_rotation_to_content()
    box = page.cropbox
    layer = io.BytesIO()
    pdf = canvas.Canvas(layer, pagesize=(float(box.width), float(box.height)))
    pdf.drawImage(
        ImageReader(io.BytesIO(base64.b64decode(image, validate=True))),
        0,
        0,
        width=float(box.width),
        height=float(box.height),
        mask="auto",
    )
    pdf.save()
    layer.seek(0)
    page.merge_translated_page(PdfReader(layer).pages[0], float(box.left), float(box.bottom))


def edit_document(config):
    from pdf_extra import editor_vectors, page_overlay

    sources = {}
    pdfs = {}
    writer = PdfWriter()
    excluded = (
        ("/Annots", "/AA", "/B", "/Metadata", "/PieceInfo", "/StructParents", "/Thumb")
        if any(item.get("redact") for item in config["edits"])
        else ()
    )
    edits = config["edits"]
    primary = edits[0].get("source") if edits else None
    preserve_structure = False
    if (
        primary
        and not excluded
        and all(
            item.get("source") == primary and item["number"] == index for index, item in enumerate(edits, 1)
        )
    ):
        reader = PdfReader(primary)
        if reader.is_encrypted:
            raise ValueError("Unlock the PDF before editing its pages.")
        sources[primary] = reader
        if len(reader.pages) == len(edits):
            writer = PdfWriter(clone_from=reader)
            preserve_structure = True
    try:
        for item in config["edits"]:
            source, number, rotation = item.get("source"), item["number"], item["rotation"]
            overlay = item.get("overlay")
            if source and source not in sources:
                sources[source] = PdfReader(source)
                if sources[source].is_encrypted:
                    raise ValueError("Unlock the PDF before editing its pages.")
            if item.get("redact"):
                # Paint redactions into a new page. No original text, images,
                # annotations, form objects, or links are copied from this page.
                if source:
                    if source not in pdfs:
                        pdfs[source] = pdfium.PdfDocument(source)
                    image = page_bitmap(pdfs[source], number, rotation, 3508)
                    original = sources[source].pages[number - 1]
                    width, height = float(original.cropbox.width), float(original.cropbox.height)
                    if (original.rotation + rotation) % 180:
                        width, height = height, width
                else:
                    width, height = item["width"], item["height"]
                    if rotation % 180:
                        width, height = height, width
                    image = Image.new("RGB", (round(width * 3), round(height * 3)), "white")
                with Image.open(io.BytesIO(base64.b64decode(overlay, validate=True))) as layer:
                    layer = layer.convert("RGBA").resize(image.size, Image.Resampling.NEAREST)
                    image.paste(layer, mask=layer.getchannel("A"))
                buffer = io.BytesIO()
                pdf = canvas.Canvas(buffer, pagesize=(width, height))
                pdf.drawImage(ImageReader(image), 0, 0, width=width, height=height)
                pdf.save()
                buffer.seek(0)
                writer.add_page(PdfReader(buffer).pages[0])
                continue
            if source:
                reader = sources[source]
                if not 1 <= number <= len(reader.pages):
                    raise ValueError("Page number is outside the document.")
                if preserve_structure:
                    page = writer.pages[number - 1]
                else:
                    writer.reset_translation(reader)
                    page = writer.add_page(reader.pages[number - 1], excluded_keys=excluded)
            else:
                page = writer.add_blank_page(width=item["width"], height=item["height"])
            if rotation:
                page.rotate(rotation)
            if overlay:
                page_overlay(
                    page,
                    lambda layer, w, h: layer.drawImage(
                        ImageReader(io.BytesIO(base64.b64decode(overlay, validate=True))),
                        0,
                        0,
                        w,
                        h,
                        mask="auto",
                    ),
                )
            if item.get("vectors"):
                editor_vectors(writer, page, item["vectors"])
        save_pdf(writer, config["output"])
    finally:
        for pdf in pdfs.values():
            pdf.close()


def organize(config):
    reader = PdfReader(config["input"])
    writer = PdfWriter()
    if reader.is_encrypted:
        raise ValueError("Unlock the PDF before editing its pages.")
    for number, rotation in zip(config["pages"], config["rotations"], strict=True):
        if number == 0:
            page = writer.add_blank_page(width=595.28, height=841.89)
        elif 1 <= number <= len(reader.pages):
            writer.reset_translation(reader)
            page = writer.add_page(reader.pages[number - 1])
        else:
            raise ValueError("Page number is outside the document.")
        if rotation:
            page.rotate(rotation)
        if image := config["overlays"].get(str(number)):
            annotate(page, image)
    save_pdf(writer, config["output"])


def protect(config):
    reader = PdfReader(config["input"])
    password = config.get("password") or ""
    if reader.is_encrypted and not reader.decrypt(password):
        raise ValueError("The PDF password is incorrect.")
    writer = PdfWriter()
    writer.clone_document_from_reader(reader)
    if config["mode"] == "protect":
        if reader.is_encrypted:
            raise ValueError("Unlock this PDF before applying a new password.")
        if not password:
            raise ValueError("Enter a password for this PDF.")
        flags = 0xFFFFF0C0 | 512
        options = (config.get("permissions") or []) + [False] * 3
        if options[0]:
            flags |= 4 | 2048
        if options[1]:
            flags |= 16
        if options[2]:
            flags |= 32 | 256
        writer.encrypt(
            password,
            config["owner"],
            permissions_flag=UserAccessPermissions(flags),
            algorithm="AES-128" if config.get("bits") == 128 else "AES-256",
        )
    save_pdf(writer, config["output"])


def compress(config):
    path, output, preset = config["input"], config["output"], config["preset"]
    reader = PdfReader(path)
    if reader.is_encrypted:
        raise ValueError("Unlock the PDF before compressing it.")
    writer = PdfWriter(clone_from=reader)
    seen = set()
    for page in writer.pages:
        if preset != "lossless":
            limit, quality = (950, 56) if preset == "extreme" else (1800, 78)
            media = page.images
            for key in media.keys():
                try:
                    item = media[key]
                    reference = item.indirect_reference
                    if reference is None or reference.idnum in seen:
                        continue
                    seen.add(reference.idnum)
                    dictionary = reference.get_object()
                    bitmap = item.image
                    if (
                        bitmap is None
                        or bitmap.mode not in {"L", "RGB"}
                        or dictionary.get("/SMask") is not None
                        or dictionary.get("/Mask") is not None
                    ):
                        continue
                    bitmap = bitmap.copy()
                    bitmap.thumbnail((limit, limit), Image.Resampling.LANCZOS)
                    data = io.BytesIO()
                    bitmap.save(data, format="JPEG", quality=quality)
                    if len(data.getvalue()) >= len(item.data):
                        continue
                    data.seek(0)
                    with Image.open(data) as reduced:
                        item.replace(reduced, quality=quality)
                except (ValueError, TypeError, OSError, NotImplementedError):
                    continue
        page.compress_content_streams()
    writer.compress_identical_objects(remove_identicals=True, remove_orphans=True)
    save_pdf(writer, output)
    if Path(output).stat().st_size > Path(path).stat().st_size:
        shutil.copyfile(path, output)


def text_pages(path):
    with pdfium.PdfDocument(path) as document:
        for index in range(len(document)):
            with closing(document[index]) as page, closing(page.get_textpage()) as text:
                yield text.get_text_bounded()


def self_test(directory):
    directory = Path(directory)
    original = directory / "original.pdf"
    document = canvas.Canvas(str(original))
    for text in ("Malafaty OCR test 12345", "Second test page"):
        document.setFont("Helvetica", 23)
        document.drawString(60, 700, text)
        if text == "Second test page":
            document.grid([60, 160, 260], [500, 530, 560])
            document.setFont("Helvetica", 11)
            for x, y, value in [
                (65, 540, "Name"),
                (165, 540, "Amount"),
                (65, 510, "Sample"),
                (165, 510, "25"),
            ]:
                document.drawString(x, y, value)
        document.showPage()
    document.save()

    rendered = directory / "page.png"
    render(original, 1, 0, rendered)
    assert rendered.stat().st_size > 100
    assert "OCR test 12345" in next(text_pages(original))
    with pdfium.PdfDocument(original) as pdf:
        glyphs = text_geometry(pdf, 1)
        assert "".join(glyph[2] for glyph in glyphs) == "Malafaty OCR test 12345"
        assert all(0 <= n <= 1 for _, quad, _ in glyphs for point in quad for n in point)

    merged = directory / "merged.pdf"
    merge([(original, "2"), (original, "1")], merged)
    assert "Second test page" in PdfReader(merged).pages[0].extract_text()
    assert len(PdfReader(merged).pages) == 2
    split = directory / "split.pdf"
    merge([(merged, "1")], split)
    assert len(PdfReader(split).pages) == 1

    rotated = directory / "rotated.pdf"
    overlay = io.BytesIO()
    Image.new("RGBA", (30, 30), (255, 10, 30, 55)).save(overlay, format="PNG")
    organize(
        {
            "input": original,
            "output": rotated,
            "pages": [2, 0, 1],
            "rotations": [90, 0, 180],
            "overlays": {"2": base64.b64encode(overlay.getvalue()).decode("ascii")},
        }
    )
    changed = PdfReader(rotated)
    assert len(changed.pages) == 3 and len(changed.pages[0].images) > 0
    assert "Second test page" in changed.pages[0].extract_text()
    assert changed.pages[2].rotation == 180

    protected = directory / "protected.pdf"
    unlocked = directory / "unlocked.pdf"
    crypt = {
        "input": original,
        "output": protected,
        "mode": "protect",
        "password": "fixture password",
        "owner": "fixture owner key",
        "permissions": [True, True, True],
        "bits": 256,
    }
    protect(crypt)
    assert not PdfReader(protected).decrypt("incorrect")
    protect({**crypt, "input": protected, "output": unlocked, "mode": "unlock"})
    assert not PdfReader(unlocked).is_encrypted and len(PdfReader(unlocked).pages) == 2

    for preset in ("lossless", "recommended", "extreme"):
        compressed = directory / f"{preset}.pdf"
        compress({"input": original, "output": compressed, "preset": preset})
        assert compressed.stat().st_size <= original.stat().st_size
        assert "OCR test 12345" in PdfReader(compressed).pages[0].extract_text()


def main(config):
    operation = config["operation"]
    if operation == "self-test":
        self_test(config["directory"])
    elif operation == "render":
        render(
            config["input"],
            config["page"],
            config.get("rotation", 0),
            config["output"],
            config.get("limit", 1500),
        )
    elif operation == "count":
        with pdfium.PdfDocument(config["input"]) as document:
            print(len(document))
    elif operation == "text":
        with Path(config["output"]).open("w", encoding="utf-8") as handle:
            for text in text_pages(config["input"]):
                handle.write(text + "\n\f\n")
    elif operation == "scan-geometry":
        with pdfium.PdfDocument(config["input"]) as document:
            print(json.dumps(scan_geometry(document, config["page"])))
    elif operation == "merge":
        merge(config["inputs"], config["output"])
    elif operation == "organize":
        organize(config)
    elif operation == "edit":
        edit_document(config)
    elif operation in ("tool-info", "tool-save"):
        from pdf_extra import inspect_pdf, toolbox

        reader = PdfReader(config["input"])
        if reader.is_encrypted:
            raise ValueError("Unlock the PDF before editing it.")
        if operation == "tool-info":
            print(json.dumps(inspect_pdf(reader, config["tool"])))
        else:
            toolbox(config, reader, page_range, save_pdf, page_bitmap)
    elif operation == "protect":
        protect(config)
    elif operation == "compress":
        compress(config)
    elif operation == "heic-png":
        from pillow_heif import register_heif_opener

        register_heif_opener()
        with Image.open(config["input"]) as source:
            source.save(config["output"], format="PNG")
    elif operation == "image-pdf":
        with Image.open(config["input"]) as source:
            image = source.convert("RGBA")
            white = Image.new("RGB", image.size, "white")
            white.paste(image, mask=image.getchannel("A"))
            white.save(config["output"], format="PDF", resolution=150)
    else:
        raise ValueError("Unknown PDF operation.")


if __name__ == "__main__":
    try:
        if sys.argv[1] == "--reader":
            serve_reader()
        else:
            with Path(sys.argv[1]).open(encoding="utf-8") as request:
                main(json.load(request))
    except Exception as error:
        raise SystemExit(str(error))
