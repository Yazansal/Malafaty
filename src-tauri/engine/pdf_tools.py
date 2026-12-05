"""PDF operations used by the desktop backend. Inputs and passwords travel through JSON."""
import base64
import io
import json
import shutil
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


def render(path, page_number, rotation, output, limit=1500):
    with pdfium.PdfDocument(path) as document:
        if not 1 <= page_number <= len(document):
            raise ValueError("Page number is outside the document.")
        with closing(document[page_number - 1]) as page:
            size = max(page.get_size())
            if size <= 0:
                raise ValueError("This PDF has an invalid page size.")
            with closing(page.render(scale=min(4, limit / size), rotation=rotation)) as bitmap:
                image = bitmap.to_pil()
                if Path(output).suffix.lower() in (".jpeg", ".jpg"):
                    image = image.convert("RGB")
                image.save(output)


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
    pdf.drawImage(ImageReader(io.BytesIO(base64.b64decode(image, validate=True))),
                  0, 0, width=float(box.width), height=float(box.height), mask="auto")
    pdf.save()
    layer.seek(0)
    page.merge_translated_page(PdfReader(layer).pages[0], float(box.left), float(box.bottom))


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
        writer.encrypt(password, config["owner"], permissions_flag=UserAccessPermissions(flags),
                       algorithm="AES-128" if config.get("bits") == 128 else "AES-256")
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
                    if (bitmap is None or bitmap.mode not in {"L", "RGB"}
                            or dictionary.get("/SMask") is not None or dictionary.get("/Mask") is not None):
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
        document.showPage()
    document.save()

    rendered = directory / "page.png"
    render(original, 1, 0, rendered)
    assert rendered.stat().st_size > 100
    assert "OCR test 12345" in next(text_pages(original))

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
    organize({"input": original, "output": rotated, "pages": [2, 0, 1], "rotations": [90, 0, 180],
              "overlays": {"2": base64.b64encode(overlay.getvalue()).decode("ascii")}})
    changed = PdfReader(rotated)
    assert len(changed.pages) == 3 and len(changed.pages[0].images) > 0
    assert "Second test page" in changed.pages[0].extract_text()
    assert changed.pages[2].rotation == 180

    protected = directory / "protected.pdf"
    unlocked = directory / "unlocked.pdf"
    crypt = {"input": original, "output": protected, "mode": "protect", "password": "fixture password",
             "owner": "fixture owner key", "permissions": [True, True, True], "bits": 256}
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
        render(config["input"], config["page"], config.get("rotation", 0),
               config["output"], config.get("limit", 1500))
    elif operation == "count":
        with pdfium.PdfDocument(config["input"]) as document:
            print(len(document))
    elif operation == "text":
        with Path(config["output"]).open("w", encoding="utf-8") as handle:
            for text in text_pages(config["input"]):
                handle.write(text + "\n\f\n")
    elif operation == "merge":
        merge(config["inputs"], config["output"])
    elif operation == "organize":
        organize(config)
    elif operation == "protect":
        protect(config)
    elif operation == "compress":
        compress(config)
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
        with Path(sys.argv[1]).open(encoding="utf-8") as request:
            main(json.load(request))
    except Exception as error:
        raise SystemExit(str(error))
