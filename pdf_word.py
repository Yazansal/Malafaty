"""Editable and page-faithful PDF exports for Word."""

import json
import math
import re
import sys
from contextlib import closing
from io import BytesIO
from pathlib import Path
from urllib.parse import urlsplit

import pypdfium2 as pdfium
from docx import Document
from docx.enum.section import WD_SECTION_START
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.opc.constants import RELATIONSHIP_TYPE
from docx.shared import Pt, RGBColor
from docx.text.run import Run


def page_pixels(page, dpi):
    width, height = page.get_size()
    zoom = dpi / 72
    if width <= 0 or height <= 0 or math.ceil(width * zoom) * math.ceil(height * zoom) > 32_000_000:
        raise ValueError("A PDF page is too large at the requested resolution.")
    bitmap = page.render(scale=zoom)
    try:
        return bitmap.to_pil().convert("RGB")
    finally:
        bitmap.close()


def picture(paragraph, image, width, height):
    stream = BytesIO()
    image.save(stream, "PNG")
    return paragraph.add_run().add_picture(stream, width=Pt(width), height=Pt(height))


def full_page_picture(paragraph, image, width, height):
    inline = picture(paragraph, image, width, height)._inline
    inline.tag = qn("wp:anchor")
    for name, value in {
        "distT": 0, "distB": 0, "distL": 0, "distR": 0, "simplePos": 0,
        "relativeHeight": 0, "behindDoc": 1, "locked": 0, "layoutInCell": 1, "allowOverlap": 1,
    }.items():
        inline.set(name, str(value))
    for index, name in enumerate(("simplePos", "positionH", "positionV")):
        child = OxmlElement("wp:" + name)
        if index == 0:
            child.set("x", "0")
            child.set("y", "0")
        else:
            child.set("relativeFrom", "page")
            offset = OxmlElement("wp:posOffset")
            offset.text = "0"
            child.append(offset)
        inline.insert(index, child)
    inline.insert(4, OxmlElement("wp:wrapNone"))


def page_section(document, index, width, height, margin):
    section = document.sections[0] if index == 0 else document.add_section(WD_SECTION_START.NEW_PAGE)
    section.page_width = Pt(width)
    section.page_height = Pt(height)
    section.top_margin = section.bottom_margin = Pt(margin)
    section.left_margin = section.right_margin = Pt(margin)
    section.header_distance = section.footer_distance = Pt(0)
    return section


def scan_page(document, page, width, height, dpi):
    paragraph = document.add_paragraph()
    paragraph.paragraph_format.space_before = Pt(0)
    paragraph.paragraph_format.space_after = Pt(0)
    paragraph.paragraph_format.line_spacing = Pt(1)
    full_page_picture(paragraph, page_pixels(page, dpi), width, height)


def inside(x, y, box):
    return box[0] <= x <= box[2] and box[1] <= y <= box[3]


def boxes_overlap(a, b):
    return min(a[2], b[2]) > max(a[0], b[0]) and min(a[3], b[3]) > max(a[1], b[1])


def rgb(value):
    if isinstance(value, (float, int)):
        value = (value,) * 3
    if not isinstance(value, (list, tuple)):
        return None
    if len(value) == 1:
        value = value * 3
    if len(value) == 4 and all(isinstance(channel, (float, int)) for channel in value):
        c, m, y, k = value
        value = tuple(1 - min(1, channel + k) for channel in (c, m, y))
    if len(value) != 3 or not all(isinstance(channel, (float, int)) and math.isfinite(channel) for channel in value):
        return None
    return RGBColor(*(round(255 * min(1, max(0, channel))) for channel in value))


def text_style(char):
    name = re.sub(r"^[A-Z]{6}\+", "", char.get("fontname") or "")
    lower = name.lower()
    family = re.split(r"[-,]", name)[0].strip()
    family = {"Helvetica": "Arial", "Times": "Times New Roman", "Courier": "Courier New"}.get(family, family)
    return family, char.get("size"), "bold" in lower or "black" in lower, \
        "italic" in lower or "oblique" in lower, rgb(char.get("non_stroking_color"))


def link_for(char, hyperlinks):
    x = (char["x0"] + char["x1"]) / 2
    y = (char["top"] + char["bottom"]) / 2
    for link in hyperlinks:
        uri = link.get("uri")
        if uri and inside(x, y, (link["x0"], link["top"], link["x1"], link["bottom"])):
            try:
                if urlsplit(uri).scheme.lower() in ("https", "http", "mailto"):
                    return uri
            except (TypeError, ValueError):
                continue
    return None


def add_text_run(paragraph, text, style, link):
    if not text:
        return
    if link:
        hyperlink = OxmlElement("w:hyperlink")
        relationship = paragraph.part.relate_to(link, RELATIONSHIP_TYPE.HYPERLINK, is_external=True)
        hyperlink.set(qn("r:id"), relationship)
        node = OxmlElement("w:r")
        hyperlink.append(node)
        paragraph._p.append(hyperlink)
        run = Run(node, paragraph)
        run.text = text
    else:
        run = paragraph.add_run(text)
    family, size, bold, italic, color = style
    if family:
        run.font.name = family
    if size and math.isfinite(size) and 1 <= size <= 160:
        run.font.size = Pt(size)
    run.bold = bold
    run.italic = italic
    if color:
        run.font.color.rgb = color
    if re.search(r"[\u0590-\u08ff]", text):
        run.font.rtl = True


def styled_line(paragraph, chars, hyperlinks, scale):
    prior = None
    current_style = None
    current_link = None
    fragments = []
    left = chars[0]["x0"]
    for char in chars:
        style = text_style(char)
        style = (style[0], style[1] * scale if style[1] else None, *style[2:])
        link = link_for(char, hyperlinks)
        gap = char["x0"] - prior["x1"] if prior else 0
        threshold = max(16, (prior.get("size") or 10) * 2) if prior else 16
        if current_style != style or current_link != link or gap > threshold:
            add_text_run(paragraph, "".join(fragments), current_style, current_link)
            fragments = []
            current_style, current_link = style, link
        if gap > threshold:
            paragraph.paragraph_format.tab_stops.add_tab_stop(Pt((char["x0"] - left) * scale))
            fragments.append("\t")
        elif gap > 1.7 and prior and not prior["text"].endswith((" ", "\t")) and not char["text"].startswith(" "):
            fragments.append(" ")
        fragments.append(char["text"])
        prior = char
    add_text_run(paragraph, "".join(fragments), current_style, current_link)


def line_groups(chars, reserved):
    ordered = sorted(
        (char for char in chars if char.get("text") and not any(
            inside((char["x0"] + char["x1"]) / 2, (char["top"] + char["bottom"]) / 2, box) for box in reserved
        )),
        key=lambda char: (char["bottom"], char["x0"]),
    )
    group = []
    baseline = 0
    for char in ordered:
        tolerance = max(2, min(5, (char.get("size") or 10) * 0.23))
        if group and abs(char["bottom"] - baseline) > tolerance:
            yield sorted(group, key=lambda item: item["x0"])
            group = []
        if not group:
            baseline = char["bottom"]
        group.append(char)
    if group:
        yield sorted(group, key=lambda item: item["x0"])


def add_table(document, found, scale, usable_width):
    rows = found.extract()
    columns = max(map(len, rows), default=0)
    if not rows or not columns:
        return
    table = document.add_table(rows=len(rows), cols=columns)
    table.style = "Table Grid"
    table.autofit = False
    widths = [max(12, (column.bbox[2] - column.bbox[0]) * scale) for column in found.columns]
    if len(widths) == columns:
        ratio = min(1, usable_width / sum(widths))
        for index, width in enumerate(widths):
            table.columns[index].width = Pt(width * ratio)
            for cell in table.columns[index].cells:
                cell.width = Pt(width * ratio)
    for row_index, row in enumerate(rows):
        for column_index, value in enumerate(row):
            table.cell(row_index, column_index).text = value or ""


def rich_page(document, meta, rendered, width, height, scale, dpi):
    margin = 10
    visible = meta.cropbox
    left, top, right, bottom = visible
    table_objects = [table for table in meta.find_tables() if boxes_overlap(table.bbox, visible)]
    reserved = [table.bbox for table in table_objects]
    events = [(table.bbox[1], table.bbox[0], "table", table.bbox, table) for table in table_objects]
    for chars in line_groups(meta.chars, reserved):
        box = (chars[0]["x0"], min(char["top"] for char in chars),
               max(char["x1"] for char in chars), max(char["bottom"] for char in chars))
        if boxes_overlap(box, visible):
            events.append((box[1], box[0], "line", box, chars))
    for item in meta.images:
        bounds = (max(left,item["x0"]), max(top,item["top"]), min(right,item["x1"]), min(bottom,item["bottom"]))
        if bounds[2] - bounds[0] >= 3 and bounds[3] - bounds[1] >= 3:
            events.append((bounds[1], bounds[0], "image", bounds, None))
    events.sort(key=lambda item: (item[0], item[1]))
    picture_page = None
    last_bottom = top + margin / scale
    for _, _, kind, box, value in events:
        if kind == "table":
            add_table(document, value, scale, width - 2 * margin)
            last_bottom = max(last_bottom, box[3])
            continue
        paragraph = document.add_paragraph()
        fmt = paragraph.paragraph_format
        fmt.space_before = Pt(min(64, max(0, (box[1] - last_bottom) * scale)))
        fmt.space_after = Pt(0)
        fmt.left_indent = Pt(max(0, (box[0] - left) * scale - margin))
        fmt.keep_with_next = False
        fmt.widow_control = False
        if kind == "image":
            if picture_page is None:
                picture_page = page_pixels(rendered, max(150, dpi))
            zoom_x = picture_page.width / (right - left)
            zoom_y = picture_page.height / (bottom - top)
            img = picture_page.crop((math.floor((box[0] - left) * zoom_x), math.floor((box[1] - top) * zoom_y),
                                     math.ceil((box[2] - left) * zoom_x), math.ceil((box[3] - top) * zoom_y)))
            image_width, image_height = (box[2] - box[0]) * scale, (box[3] - box[1]) * scale
            room_x = max(1, width - margin - max(margin, (box[0] - left) * scale))
            fit = min(1, room_x / image_width, max(1, height - 2 * margin - 6) / image_height)
            picture(paragraph, img, image_width * fit, image_height * fit)
        else:
            fmt.line_spacing = Pt(max(2, min(148, (box[3] - box[1]) * scale * 1.12)))
            styled_line(paragraph, value, meta.hyperlinks, scale)
        last_bottom = max(last_bottom, box[3])


def convert_pdf_word(source, output, dpi, layout):
    document = Document()
    if layout:
        metadata = None
    else:
        import pdfplumber
        metadata = pdfplumber.open(source)
    try:
        with pdfium.PdfDocument(source) as pdf:
            if not 1 <= len(pdf) <= 500:
                raise ValueError("Expected a PDF with 1–500 pages.")
            for index in range(len(pdf)):
                with closing(pdf[index]) as page:
                    page_width, page_height = page.get_size()
                    scale = min(1, 1584 / max(page_width, 1), 1584 / max(page_height, 1))
                    width, height = page_width * scale, page_height * scale
                    meta = metadata.pages[index] if metadata else None
                    scanned = meta is None or not any(char.get("text", "").strip() for char in meta.chars)
                    page_section(document, index, width, height, 0 if scanned else 10)
                    if scanned:
                        scan_page(document, page, width, height, dpi)
                    else:
                        rich_page(document, meta, page, width, height, scale, dpi)
        document.save(output)
    finally:
        if metadata is not None:
            metadata.close()


if __name__ == "__main__":
    try:
        mode, output, settings, source = sys.argv[1:]
        convert_pdf_word(Path(source), Path(output), json.loads(settings)["dpi"], mode == "pdf-word-layout")
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
