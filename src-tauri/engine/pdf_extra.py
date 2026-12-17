"""Additional document tools and vector editor exports."""

import base64
import io
import math
import re
from datetime import date

import pypdfium2 as pdfium
from PIL import Image, ImageOps
from pypdf import PdfReader, PdfWriter
from pypdf.annotations import Link
from pypdf.generic import (
    ArrayObject,
    ContentStream,
    DecodedStreamObject,
    DictionaryObject,
    FloatObject,
    NameObject,
    NumberObject,
    RectangleObject,
    TextStringObject,
)
from reportlab.lib.colors import Color, HexColor
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont


def dictionaries(**keys):
    return DictionaryObject({NameObject("/" + key): value for key, value in keys.items()})


def color(value):
    if not isinstance(value, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
        raise ValueError("Choose a valid color.")
    return HexColor(value)


def setting_number(value, minimum, maximum):
    value = float(value)
    if not math.isfinite(value) or not minimum <= value <= maximum:
        raise ValueError(f"Enter a number from {minimum} to {maximum}.")
    return value


def text_font(text, bold=False):
    if not any(ord(character) > 255 for character in text):
        return "Helvetica-Bold" if bold else "Helvetica"
    name = "MalafatyUnicode"
    if name not in pdfmetrics.getRegisteredFontNames():
        from pathlib import Path

        for path in (
            Path("C:/Windows/Fonts/arial.ttf"),
            Path("/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf"),
            Path("/usr/share/fonts/google-noto/NotoSans-Regular.ttf"),
            Path("/usr/share/fonts/dejavu/DejaVuSans.ttf"),
            Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
        ):
            if path.is_file():
                pdfmetrics.registerFont(TTFont(name, str(path)))
                return name
        return "Helvetica"
    return name


def page_overlay(page, draw, over=True):
    # The canvas uses the displayed CropBox. Keep the PDF's inherent rotation for annotations.
    l, b, r, t = map(float, page.cropbox)
    width, height = r - l, t - b
    out = io.BytesIO()
    layer = canvas.Canvas(out, pagesize=(width, height))
    rotation = page.rotation % 360
    if rotation == 90:
        layer.translate(width, 0)
        layer.rotate(90)
    elif rotation == 180:
        layer.translate(width, height)
        layer.rotate(180)
    elif rotation == 270:
        layer.translate(0, height)
        layer.rotate(-90)
    draw(layer, height if rotation % 180 else width, width if rotation % 180 else height)
    layer.showPage()
    layer.save()
    out.seek(0)
    page.merge_translated_page(PdfReader(out).pages[0], l, b, over=over)


def raw_point(page, x, y):
    x, y = setting_number(x, 0, 1), setting_number(y, 0, 1)
    rotation = page.rotation % 360
    if rotation == 90:
        x, y = y, 1 - x
    elif rotation == 180:
        x, y = 1 - x, 1 - y
    elif rotation == 270:
        x, y = 1 - y, x
    l, b, r, t = map(float, page.cropbox)
    return l + x * (r - l), t - y * (t - b)


def editor_vectors(writer, page, marks):
    if len(marks) > 5000:
        raise ValueError("This page has too many annotations.")
    strokes = []
    for mark in marks:
        kind = mark["tool"]
        if kind != "text-mark":
            strokes.append(mark)
            continue
        points = mark["points"]
        if len(points) != 4 or mark["style"] not in ("underline", "strikeout", "highlight"):
            raise ValueError("Invalid text annotation.")
        corners = [raw_point(page, *point) for point in points]
        x, y = zip(*corners)
        ink = color(mark["color"])
        writer.add_annotation(
            page,
            dictionaries(
                Type=NameObject("/Annot"),
                Subtype=NameObject(
                    {
                        "underline": "/Underline",
                        "strikeout": "/StrikeOut",
                        "highlight": "/Highlight",
                    }[mark["style"]]
                ),
                Rect=RectangleObject((min(x), min(y), max(x), max(y))),
                QuadPoints=ArrayObject([FloatObject(value) for point in corners for value in point]),
                C=ArrayObject([FloatObject(channel) for channel in (ink.red, ink.green, ink.blue)]),
                CA=FloatObject(0.5 if mark["style"] == "highlight" else 1),
                F=NumberObject(4),
            ),
        )
    if not strokes:
        return

    def draw(layer, width, height):
        for mark in strokes:
            points = [
                (setting_number(x, 0, 1) * width, (1 - setting_number(y, 0, 1)) * height)
                for x, y in mark["points"]
            ]
            if not 1 <= len(points) <= 10000:
                raise ValueError("Invalid stroke.")
            kind = mark["tool"]
            layer.setStrokeColor(color(mark["color"]))
            layer.setLineWidth(max(width, height) * setting_number(mark["width"], 0.0005, 0.05))
            layer.setLineJoin(1)
            layer.setLineCap(1)
            x, y = points[0]
            end_x, end_y = points[-1]
            if kind == "rectangle":
                layer.rect(min(x, end_x), min(y, end_y), abs(end_x - x), abs(end_y - y), fill=0)
            elif kind == "oval":
                layer.ellipse(min(x, end_x), min(y, end_y), max(x, end_x), max(y, end_y), fill=0)
            else:
                path = layer.beginPath()
                path.moveTo(x, y)
                if len(points) == 1:
                    path.lineTo(x + 0.001, y)
                if kind == "draw" and len(points) > 2:
                    current = points[0]
                    for p, q in zip(points[1:], points[2:]):
                        midpoint = ((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)
                        path.curveTo(
                            *(current[i] + 2 * (p[i] - current[i]) / 3 for i in (0, 1)),
                            *(midpoint[i] + 2 * (p[i] - midpoint[i]) / 3 for i in (0, 1)),
                            *midpoint,
                        )
                        current = midpoint
                    path.lineTo(end_x, end_y)
                else:
                    for point in points[1:]:
                        path.lineTo(*point)
                if kind == "arrow":
                    angle = math.atan2(end_y - y, end_x - x)
                    head = min(math.hypot(end_x - x, end_y - y) * 0.45, max(width, height) * 0.018)
                    for side in (-1, 1):
                        path.moveTo(end_x, end_y)
                        path.lineTo(
                            end_x - head * math.cos(angle + side * math.pi / 6),
                            end_y - head * math.sin(angle + side * math.pi / 6),
                        )
                layer.drawPath(path)

    page_overlay(page, draw)


def get_bookmarks(pdf):
    items = []

    def walk(outline, depth):
        for item in outline:
            if isinstance(item, list):
                walk(item, depth + 1)
            elif (page := pdf.get_destination_page_number(item)) is not None and page >= 0:
                items.append({"title": item.title, "page": page + 1, "depth": depth})

    walk(pdf.outline, 0)
    return items


def layer_state(pdf):
    props = pdf.root_object.get("/OCProperties")
    if not props:
        return []
    props = props.get_object()
    settings = props.get("/D", {}).get_object() if "/D" in props else {}
    base = settings.get("/BaseState", "/ON") != "/OFF"
    on = {ref.idnum for ref in settings.get("/ON", [])}
    off = {ref.idnum for ref in settings.get("/OFF", [])}
    return [
        {
            "id": ref.idnum,
            "name": str(ref.get_object().get("/Name", "Layer")),
            "visible": ref.idnum in on or (base and ref.idnum not in off),
        }
        for ref in props.get("/OCGs", [])
        if hasattr(ref, "idnum")
    ]


def inspect_pdf(pdf, tool):
    result = {"pages": len(pdf.pages)}
    if tool in ("bookmarks", "contents"):
        result["bookmarks"] = get_bookmarks(pdf)
    if tool in ("form-filler", "form-creator"):
        result["fields"] = [
            {
                "name": name,
                "type": str(field.get("/FT")),
                "value": field.get("/V", ""),
                "choices": field.get("/Opt") or field.get("/_States_") or [],
                "flags": int(field.get("/Ff", 0)),
            }
            for name, field in (pdf.get_fields() or {}).items()
            if field.get("/FT") in ("/Tx", "/Btn", "/Ch")
        ]
    if tool == "layers":
        result["layers"] = layer_state(pdf)
    return result


def replace_bookmarks(writer, entries):
    writer.root_object.pop("/Outlines", None)
    parents = []
    for item in entries:
        title = str(item["title"]).strip()[:500]
        page = int(item["page"])
        depth = int(item["depth"])
        if not title or not 1 <= page <= len(writer.pages) or not 0 <= depth <= min(20, len(parents)):
            raise ValueError("Check bookmark titles, page numbers, and nesting.")
        parents[depth:] = [
            writer.add_outline_item(title, page - 1, parent=parents[depth - 1] if depth else None)
        ]


def add_contents(writer, entries):
    if not entries:
        raise ValueError("Add bookmarks before creating a table of contents.")
    rows = 34
    sheet_count = math.ceil(len(entries) / rows)
    links = []
    output = io.BytesIO()
    sheet = canvas.Canvas(output, pagesize=(595, 842))
    for index, entry in enumerate(entries):
        row = index % rows
        if row == 0:
            sheet.setFont("Helvetica-Bold", 24)
            sheet.drawString(42, 790, "Table of Contents")
        title, page = entry["title"], entry["page"] + sheet_count
        font = text_font(title)
        x, y = 42 + min(8, entry["depth"]) * 14, 750 - row * 20
        while title and pdfmetrics.stringWidth(title, font, 11) > 508 - x:
            title = title[:-1]
        sheet.setFont(font, 11)
        sheet.drawString(x, y, title)
        sheet.drawRightString(553, y, str(page))
        links.append((index // rows, (x, y - 5, 553, y + 14), page - 1))
        if row == rows - 1 or index + 1 == len(entries):
            sheet.showPage()
    sheet.save()
    output.seek(0)
    for i, page in enumerate(PdfReader(output).pages):
        writer.insert_page(page, i)
    writer.add_outline_item("Table of Contents", 0, before=writer.get_outline_root().get("/First"))
    for page, rect, target in links:
        writer.add_annotation(page, Link(rect=rect, target_page_index=target))


def form_create(writer, fields):
    if not fields:
        raise ValueError("Add at least one form field.")
    form = writer.root_object.get("/AcroForm")
    if form is None:
        form = dictionaries(Fields=ArrayObject())
        writer.root_object[NameObject("/AcroForm")] = writer._add_object(form)
    else:
        form = form.get_object()
    registered = form.setdefault(NameObject("/Fields"), ArrayObject())
    resources = form.setdefault(NameObject("/DR"), DictionaryObject()).get_object()
    fonts = resources.setdefault(NameObject("/Font"), DictionaryObject()).get_object()
    font_name = NameObject("/MalafatyHelv")
    if font_name not in fonts:
        fonts[font_name] = writer._add_object(
            dictionaries(
                Type=NameObject("/Font"),
                Subtype=NameObject("/Type1"),
                BaseFont=NameObject("/Helvetica"),
                Encoding=NameObject("/WinAnsiEncoding"),
            )
        )
    names = set((writer.get_fields() or {}).keys())
    for item in fields:
        index = int(item["page"]) - 1
        name = str(item["name"]).strip()[:120]
        kind = item["type"]
        if (
            not 0 <= index < len(writer.pages)
            or not name
            or name in names
            or kind not in ("text", "checkbox", "dropdown")
        ):
            raise ValueError("Use unique field names, supported types, and valid page numbers.")
        names.add(name)
        page = writer.pages[index]
        x, y, w, h = (setting_number(item[key], 0, 100) / 100 for key in ("x", "y", "w", "h"))
        if min(w, h) < 0.01 or x + w > 1.000001 or y + h > 1.000001:
            raise ValueError("A form field must fit within the page.")
        x1, y1 = raw_point(page, x, y)
        x2, y2 = raw_point(page, min(1, x + w), min(1, y + h))
        rect = (min(x1, x2), min(y1, y2), max(x1, x2), max(y1, y2))
        field = dictionaries(
            Type=NameObject("/Annot"),
            Subtype=NameObject("/Widget"),
            F=NumberObject(4),
            FT=NameObject({"text": "/Tx", "checkbox": "/Btn", "dropdown": "/Ch"}[kind]),
            T=TextStringObject(name),
            Rect=RectangleObject(rect),
            Ff=NumberObject(131072 if kind == "dropdown" else 0),
            DA=TextStringObject(f"{font_name} 11 Tf 0 g"),
            MK=dictionaries(BG=ArrayObject([FloatObject(0.96)] * 3), BC=ArrayObject([FloatObject(0.5)] * 3)),
            BS=dictionaries(W=NumberObject(1)),
        )
        if kind == "dropdown":
            choices = [str(value).strip()[:150] for value in item.get("choices", []) if str(value).strip()]
            if not choices:
                raise ValueError("Add at least one option to each dropdown.")
            field[NameObject("/Opt")] = ArrayObject([TextStringObject(value) for value in choices[:100]])
        if kind == "checkbox":
            width, height = rect[2] - rect[0], rect[3] - rect[1]
            appearances = DictionaryObject()
            box = f"0.97 g 0 0 {width} {height} re f 0.4 G .8 w .4 .4 {width - 0.8} {height - 0.8} re S"
            tick = f"0 G 1.5 w {width * 0.2} {height * 0.5} m {width * 0.43} {height * 0.25} l {width * 0.8} {height * 0.78} l S"
            for state, contents in (("/Off", box), ("/Yes", box + " " + tick)):
                stream = DecodedStreamObject()
                stream.update(
                    dictionaries(
                        Type=NameObject("/XObject"),
                        Subtype=NameObject("/Form"),
                        BBox=RectangleObject((0, 0, width, height)),
                        Resources=DictionaryObject(),
                    )
                )
                stream.set_data(contents.encode("ascii"))
                appearances[NameObject(state)] = writer._add_object(stream)
            field[NameObject("/AP")] = dictionaries(N=appearances)
            field[NameObject("/AS")] = field[NameObject("/V")] = NameObject("/Off")
        ref = writer.add_annotation(page, field).indirect_reference
        registered.append(ref)
        if kind != "checkbox":
            writer.update_page_form_field_values(page, {name: ""}, auto_regenerate=False)


def recolor_text(writer, selected, ink):
    visited = set()
    operands = [FloatObject(channel) for channel in (ink.red, ink.green, ink.blue)]

    def rewrite(stream, resources, active=False):
        result = []
        for operands_in, op in stream.operations:
            if op == b"BT":
                result.extend((([], b"q"), (operands_in, op), (operands, b"rg"), (operands, b"RG")))
                active = True
            elif op == b"ET":
                result.extend(((operands_in, op), ([], b"Q")))
                active = False
            elif op == b"Do":
                ref = resources.get("/XObject", DictionaryObject()).get_object().get(operands_in[0])
                if (
                    ref is not None
                    and id(obj := ref.get_object()) not in visited
                    and obj.get("/Subtype") == "/Form"
                ):
                    visited.add(id(obj))
                    form = ContentStream(obj, writer)
                    rewrite(form, obj.get("/Resources", resources).get_object())
                    replacement = DecodedStreamObject()
                    replacement.update(
                        {
                            key: value
                            for key, value in obj.items()
                            if key not in ("/Filter", "/DecodeParms", "/Length")
                        }
                    )
                    replacement.set_data(form.get_data())
                    if hasattr(ref, "idnum"):
                        writer._replace_object(ref, replacement)
                    else:
                        resources["/XObject"][operands_in[0]] = writer._add_object(replacement)
                    visited.add(id(replacement))
                result.append((operands_in, op))
            elif not active or op not in (
                b"g",
                b"G",
                b"rg",
                b"RG",
                b"k",
                b"K",
                b"cs",
                b"CS",
                b"sc",
                b"SC",
                b"scn",
                b"SCN",
            ):
                result.append((operands_in, op))
        stream.operations = result

    for index in selected:
        page = writer.pages[index]
        stream = page.get_contents()
        if stream is not None:
            rewrite(stream, page.get("/Resources", DictionaryObject()).get_object())
            replacement = DecodedStreamObject()
            replacement.set_data(stream.get_data())
            page[NameObject("/Contents")] = writer._add_object(replacement)


def deskew_angle(image):
    gray = ImageOps.grayscale(image)
    gray.thumbnail((850, 850))
    mask = gray.point(lambda value: 255 if value < 145 else 0)
    if not (bounds := mask.getbbox()):
        return 0
    mask = mask.crop(bounds)

    def score(angle):
        pixels = mask.rotate(angle, resample=Image.Resampling.BILINEAR, expand=True)
        projection = list(pixels.resize((1, pixels.height), Image.Resampling.BOX).getdata())
        return sum((a - b) ** 2 for a, b in zip(projection, projection[1:]))

    baseline = score(0)
    angle = max((i * 0.5 for i in range(-24, 25)), key=score)
    refined = max((angle + i * 0.1 for i in range(-4, 5)), key=score)
    return refined if abs(refined) >= 0.25 and score(refined) > baseline * 1.08 else 0


def toolbox(config, reader, selection, save_pdf, bitmap):
    tool = config["tool"]
    options = config.get("options", {})
    writer = PdfWriter(clone_from=reader)
    indexes = list(dict.fromkeys(selection(options.get("pages", ""), len(writer.pages))))
    if tool == "bookmarks":
        replace_bookmarks(writer, options["bookmarks"])
    elif tool == "contents":
        add_contents(writer, get_bookmarks(reader))
    elif tool == "form-filler":
        writer.update_page_form_field_values(None, options["values"], auto_regenerate=False)
    elif tool == "form-creator":
        form_create(writer, options["fields"])
    elif tool == "layers":
        props = writer.root_object.get("/OCProperties")
        if not props:
            raise ValueError("There are no optional content layers.")
        original = layer_state(reader)
        requested = options["visible"]
        refs = props.get_object()["/OCGs"]
        for item, ref in zip(original, refs):
            title = str(options.get("names", {}).get(str(item["id"]), item["name"])).strip()[:200]
            if title and title != item["name"]:
                ref.get_object()[NameObject("/Name")] = TextStringObject(title)
        defaults = props.get_object().setdefault(NameObject("/D"), DictionaryObject()).get_object()
        defaults[NameObject("/BaseState")] = NameObject("/OFF")
        defaults[NameObject("/ON")] = ArrayObject(
            [ref for item, ref in zip(original, refs) if requested.get(str(item["id"]), item["visible"])]
        )
        defaults[NameObject("/OFF")] = ArrayObject([ref for ref in refs if ref not in defaults["/ON"]])
        defaults.pop("/AS", None)
    elif tool == "text-color":
        if set(indexes) != set(range(len(writer.pages))):
            raise ValueError("Text color applies to the whole document.")
        recolor_text(writer, indexes, color(options["color"]))
    elif tool == "remove-annotations":
        for index in indexes:
            page = writer.pages[index]
            if "/Annots" in page:
                page[NameObject("/Annots")] = ArrayObject(
                    [
                        ref
                        for ref in page["/Annots"]
                        if ref.get_object().get("/Subtype") in ("/Link", "/Widget")
                    ]
                )
    elif tool == "crop":
        margins = [setting_number(options[side], 0, 10000) for side in ("left", "top", "right", "bottom")]
        for index in indexes:
            page = writer.pages[index]
            rot = page.rotation // 90
            l, t, r, b = margins[rot:] + margins[:rot]
            x1, y1, x2, y2 = map(float, page.cropbox)
            if x2 - x1 - l - r < 8 or y2 - y1 - t - b < 8:
                raise ValueError(f"Crop margins leave too little of page {index + 1}.")
            page.cropbox = RectangleObject((x1 + l, y1 + b, x2 - r, y2 - t))
    elif tool in ("deskew", "blank-pages"):
        changed = []
        with pdfium.PdfDocument(config["input"]) as document:
            for index in indexes:
                if tool == "blank-pages" and writer.pages[index].get("/Annots"):
                    continue
                pixels = bitmap(document, index + 1, 0, 500 if tool == "blank-pages" else 850)
                if tool == "blank-pages":
                    gray = ImageOps.grayscale(pixels)
                    lower, upper = gray.getextrema()
                    ink = sum(gray.histogram()[: min(249, max(85, upper - 18))])
                    if upper >= 225 and ink <= max(2, pixels.width * pixels.height * 0.00015):
                        changed.append(index)
                    continue
                if not (angle := deskew_angle(pixels)):
                    continue
                page = writer.pages[index]
                scan = bitmap(document, index + 1, 0, 3300).rotate(
                    angle, Image.Resampling.BICUBIC, fillcolor="white"
                )
                page.transfer_rotation_to_content()
                # Replace the scan but keep the PDF page object and its navigation destinations.
                page.pop("/Contents", None)
                page.pop("/Annots", None)
                page[NameObject("/Resources")] = DictionaryObject()
                page_overlay(page, lambda layer, w, h: layer.drawImage(ImageReader(scan), 0, 0, w, h))
                changed.append(index)
        if not changed:
            raise ValueError(
                "No blank pages detected."
                if tool == "blank-pages"
                else "No skew detected in the selected pages."
            )
        if tool == "blank-pages":
            if len(changed) == len(writer.pages):
                raise ValueError("All pages look blank. The document must keep at least one page.")
            for index in reversed(sorted(changed)):
                del writer.pages[index]
    else:
        draw_decoration(writer, tool, options, indexes)
    save_pdf(writer, config["output"])


def draw_decoration(writer, tool, options, indexes):
    artwork = None
    if tool == "watermark" and options.get("image"):
        payload = base64.b64decode(options["image"], validate=True)
        if len(payload) > 8_000_000:
            raise ValueError("Choose an image under 8 MB.")
        artwork = ImageReader(io.BytesIO(payload))
    if tool not in ("background", "invert", "numbers", "header-footer", "watermark", "stamps"):
        raise ValueError("Unknown PDF tool.")
    ink = color(options.get("color", "#343740"))
    size = setting_number(options.get("size", 12), 7, 144)
    opacity = setting_number(options.get("opacity", 100), 5, 100) / 100
    start = int(options.get("start", 1))
    for sequence, index in enumerate(indexes):

        def content(layer, width, height):
            if tool in ("background", "invert"):
                if tool == "invert":
                    layer.setBlendMode("Difference")
                layer.setFillColor(ink if tool == "background" else Color(1, 1, 1))
                layer.rect(0, 0, width, height, stroke=0, fill=1)
                return
            if tool in ("numbers", "header-footer"):
                values = (
                    [(options.get("text", "{page}"), options.get("position", "bottom-center"))]
                    if tool == "numbers"
                    else [
                        (options.get("header", ""), "top-" + options.get("align", "center")),
                        (options.get("footer", ""), "bottom-" + options.get("align", "center")),
                    ]
                )
                for value, position in values:
                    text = (
                        value.replace("{page}", str(start + sequence))
                        .replace("{total}", str(len(indexes)))
                        .replace("{date}", date.today().isoformat())[:500]
                    )
                    edge, align = position.split("-", 1)
                    layer.setFont(text_font(text), size)
                    layer.setFillColor(ink)
                    y = max(size, height - 24 - size) if edge == "top" else 24
                    if align == "left":
                        layer.drawString(24, y, text)
                    elif align == "right":
                        layer.drawRightString(width - 24, y, text)
                    else:
                        layer.drawCentredString(width / 2, y, text)
                return
            text = str(options.get("text", "")).strip()[:200]
            if not artwork and not text:
                raise ValueError("Add text or choose an image.")
            layer.translate(width / 2, height / 2 if tool == "watermark" else height * 0.78)
            layer.rotate(setting_number(options.get("angle", 0), -180, 180))
            layer.setFillColor(ink)
            layer.setStrokeColor(ink)
            layer.setFillAlpha(opacity)
            layer.setStrokeAlpha(opacity)
            if artwork:
                aw, ah = artwork.getSize()
                scale = min(width * 0.55 / aw, height * 0.4 / ah)
                layer.drawImage(
                    artwork, -aw * scale / 2, -ah * scale / 2, aw * scale, ah * scale, mask="auto"
                )
            else:
                font = text_font(text, True)
                size_fit = min(size, width * 0.8 / max(1, pdfmetrics.stringWidth(text, font, 1)))
                layer.setFont(font, size_fit)
                if tool == "stamps":
                    half = pdfmetrics.stringWidth(text, font, size_fit) / 2 + 7
                    layer.roundRect(-half, -7, 2 * half, size_fit + 12, 4, stroke=1, fill=0)
                layer.drawCentredString(0, 0, text)

        page = writer.pages[index]
        if tool == "invert":

            def white(layer, width, height):
                layer.setFillColor(Color(1, 1, 1))
                layer.rect(0, 0, width, height, stroke=0, fill=1)

            page_overlay(page, white, over=False)
        page_overlay(page, content, over=tool != "background")
