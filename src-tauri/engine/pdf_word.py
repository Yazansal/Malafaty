"""Editable and page-faithful PDF exports for Word."""

import csv
import json
import math
import re
import os
import subprocess
import sys
import unicodedata
from bisect import bisect_right
from contextlib import closing
from io import BytesIO, StringIO
from pathlib import Path
from urllib.parse import urlsplit

import pypdfium2 as pdfium
from docx import Document
from docx.enum.section import WD_SECTION_START
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.opc.constants import RELATIONSHIP_TYPE
from docx.shared import Pt, RGBColor
from docx.text.run import Run
from pdfplumber.table import cells_to_tables, edges_to_intersections, intersections_to_cells, merge_edges
from PIL import ImageFilter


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
    if any(unicodedata.bidirectional(char) in {"R", "AL"} for char in text):
        run.font.rtl = True
        properties = run._r.get_or_add_rPr()
        properties.get_or_add_rFonts().set(qn("w:cs"), "Arial")
        properties.get_or_add_bCs().val = bold
        properties.get_or_add_iCs().val = italic
        if run.font.size:
            size_cs = OxmlElement("w:szCs")
            size_cs.set(qn("w:val"), str(round(run.font.size.pt * 2)))
            properties.insert_element_before(size_cs, "w:highlight", "w:u", "w:rtl")


MIRRORED = str.maketrans("()[]{}<>«»", ")(][}{><»«")


def normalize_glyph(text):
    return "".join(unicodedata.normalize("NFKC", char)
                   if "\ufb50" <= char <= "\ufdff" or "\ufe70" <= char <= "\ufeff"
                   else char for char in text)


def direction(text):
    for char in text:
        bidi = unicodedata.bidirectional(char)
        if bidi in {"R", "AL"}:
            return "R"
        if bidi in {"L", "EN", "AN"}:
            return "L"
    return None


def logical_line(glyphs):
    # PDF glyph positions are visual. Undo the run ordering before giving Word
    # logical Unicode. Number and Latin runs retain their own reading direction.
    directions = [direction(text) for text, *_ in glyphs]
    strong = [item for item in directions if item]
    rtl_count = strong.count("R")
    rtl = bool(rtl_count and (strong[0] == strong[-1] == "R" or rtl_count > strong.count("L")))
    base = "R" if rtl else "L"
    previous = None
    following = None
    resolved = directions[:]
    for index in range(len(directions) - 1, -1, -1):
        if directions[index]:
            following = directions[index]
        elif following:
            resolved[index] = following
    for index, item in enumerate(directions):
        if item:
            previous = item
        else:
            resolved[index] = previous if previous and previous == resolved[index] else base
    # Keep paired punctuation with a Latin phrase embedded in an RTL line.
    if rtl:
        pairs = {"(": ")", "[": "]", "{": "}", "«": "»"}
        brackets = []
        for index, (text, *_) in enumerate(glyphs):
            if text in pairs:
                brackets.append((pairs[text], index))
            elif brackets and text == brackets[-1][0]:
                _, start = brackets.pop()
                if "L" in directions[start:index] and "R" not in directions[start:index]:
                    resolved[start:index + 1] = ["L"] * (index + 1 - start)
    indices = list(range(len(glyphs)))
    if rtl:
        indices.reverse()
    start = 0
    while start < len(indices):
        level = resolved[indices[start]]
        end = start + 1
        while end < len(indices) and resolved[indices[end]] == level:
            end += 1
        if level != base:
            indices[start:end] = reversed(indices[start:end])
        start = end
    return rtl, [(glyphs[i][0].translate(MIRRORED) if resolved[i] == "R" and len(glyphs[i][0]) == 1 else glyphs[i][0], *glyphs[i][1:])
                 for i in indices]


def styled_line(paragraph, chars, hyperlinks, scale):
    glyphs = []
    prior = None
    for char in chars:
        text = normalize_glyph(char["text"])
        if not text:
            continue
        style = text_style(char)
        style = (style[0], style[1] * scale if style[1] else None, *style[2:])
        link = link_for(char, hyperlinks)
        gap = char["x0"] - prior["x1"] if prior else 0
        if (unicodedata.category(text[0]).startswith("M") and glyphs
                and not glyphs[-1][0].isspace() and gap <= 1):
            previous, previous_style, previous_link = glyphs.pop()
            glyphs.append((previous + text, previous_style, previous_link))
            continue
        if prior and (char.get("ocr") or gap > max(1.5, (char.get("size") or 10) * 0.16)) and not prior["text"].endswith(" ") and not text.startswith(" "):
            glyphs.append((" ", style, None))
        glyphs.append((text, style, link))
        prior = char
    rtl, ordered = logical_line(glyphs)
    write_line(paragraph, rtl, ordered)
    return rtl


def write_line(paragraph, rtl, ordered):
    paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT if rtl else WD_ALIGN_PARAGRAPH.LEFT
    if rtl:
        settings = paragraph._p.get_or_add_pPr()
        if settings.find(qn("w:bidi")) is None:
            settings.insert_element_before(OxmlElement("w:bidi"), "w:spacing", "w:ind", "w:jc")
    fragments = []
    prior = None
    for text, style, link in ordered:
        # Send Latin and Arabic to separate runs so Word keeps Latin and digits LTR.
        group = (style, link, direction(text) or (prior[2] if prior else None))
        if fragments and prior != group:
            add_text_run(paragraph, "".join(fragments), *prior[:2])
            fragments.clear()
        fragments.append(text)
        prior = group
    if fragments:
        add_text_run(paragraph, "".join(fragments), *prior[:2])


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


def add_table(document, boxes, chars, hyperlinks, scale, usable_width, offset):
    def grid_axis(axis):
        return sorted({round(box[index], 2) for box in boxes for index in (axis, axis + 2)})

    xs, ys = grid_axis(0), grid_axis(1)
    if len(xs) < 2 or len(ys) < 2 or (len(xs) - 1) * (len(ys) - 1) > 10_000:
        return
    table = document.add_table(rows=len(ys) - 1, cols=len(xs) - 1)
    table.style = "Table Grid"
    table.autofit = False
    indent = OxmlElement("w:tblInd")
    indent.set(qn("w:w"), str(round(offset * 20)))
    indent.set(qn("w:type"), "dxa")
    table._tbl.tblPr.insert_element_before(indent, "w:tblBorders", "w:tblLayout", "w:tblLook")
    ratio = min(scale, max(1, usable_width - offset) / (xs[-1] - xs[0]))
    for index, column in enumerate(table.columns):
        width = Pt((xs[index + 1] - xs[index]) * ratio)
        column.width = width
        for cell in column.cells:
            cell.width = width
    occupied = {}
    for char in chars:
        col = bisect_right(xs, (char["x0"] + char["x1"]) / 2) - 1
        row = bisect_right(ys, (char["top"] + char["bottom"]) / 2) - 1
        if 0 <= row < len(ys) - 1 and 0 <= col < len(xs) - 1:
            occupied.setdefault((row, col), []).append(char)
    for box in sorted(boxes, key=lambda cell: (cell[1], cell[0])):
        x0, y0, x1, y1 = map(lambda n: round(n, 2), box)
        row, col = ys.index(y0), xs.index(x0)
        bottom, right = ys.index(y1) - 1, xs.index(x1) - 1
        cell = table.cell(row, col)
        if (row, col) != (bottom, right):
            cell = cell.merge(table.cell(bottom, right))
        contents = [char for r in range(row, bottom + 1) for c in range(col, right + 1)
                    for char in occupied.get((r, c), ())]
        for index, line in enumerate(line_groups(contents, [])):
            paragraph = cell.paragraphs[0] if index == 0 else cell.add_paragraph()
            paragraph.paragraph_format.space_before = paragraph.paragraph_format.space_after = Pt(0)
            styled_line(paragraph, line, hyperlinks, ratio)


def detect_tables(meta, visible):
    ruled = [(table.bbox, table.cells) for table in meta.find_tables()
             if boxes_overlap(table.bbox, visible) and len(table.columns) > 1 and len(table.rows) > 1]
    # Text-based detection also recognizes aligned unruled grids. Require
    # repeated occupied cells, since aligned prose alone is common on PDFs.
    for candidate in meta.find_tables({"vertical_strategy": "text", "horizontal_strategy": "text",
                                       "min_words_vertical": 3, "min_words_horizontal": 2}):
        if not boxes_overlap(candidate.bbox, visible) or any(boxes_overlap(candidate.bbox, bbox) for bbox, _ in ruled):
            continue
        filled = [(row, geometry) for row, geometry in zip(candidate.extract(), candidate.rows)
                  if any(text and text.strip() for text in row)]
        if len(filled) < 3 or len(candidate.columns) < 2:
            continue
        if sum(sum(bool(text and text.strip()) for text in row) >= 2 for row, _ in filled) >= len(filled) * 0.8:
            # Text-based boundaries often enclose whitespace between lines as
            # separate rows. Extend each occupied row to the next one's top.
            boxes = []
            for index, (_, row) in enumerate(filled):
                bottom = filled[index+1][1].bbox[1] if index+1 < len(filled) else row.bbox[3]
                boxes.extend((cell[0], cell[1], cell[2], bottom) for cell in row.cells if cell)
            ruled.append(((candidate.bbox[0], filled[0][1].bbox[1], candidate.bbox[2], filled[-1][1].bbox[3]), boxes))
    return ruled


def rich_page(document, meta, rendered, width, height, scale, dpi):
    margin = 10
    visible = meta.cropbox
    left, top, right, bottom = visible
    table_objects = detect_tables(meta, visible)
    reserved = [bbox for bbox, _ in table_objects]
    events = [(bbox[1], bbox[0], "table", bbox, boxes) for bbox, boxes in table_objects]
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
            add_table(document, value, meta.chars, meta.hyperlinks, scale, width - 2 * margin,
                      max(0, (box[0] - left) * scale - margin))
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
            if styled_line(paragraph, value, meta.hyperlinks, scale):
                fmt.left_indent = Pt(0)
                fmt.right_indent = Pt(max(0, (right - box[2]) * scale - margin))
        last_bottom = max(last_bottom, box[3])


def scanned_grids(image, page_width, page_height):
    # Suppress glyphs before finding rules. The line finder works on long,
    # straight runs only, with a smaller mask than the OCR bitmap.
    mask = image.convert("L")
    mask.thumbnail((720, 720))
    mask = mask.point(lambda pixel: 0 if pixel < 140 else 255).filter(ImageFilter.MinFilter(3))
    width, height = mask.size
    grid = mask.load()
    x_scale, y_scale = page_width / width, page_height / height
    edges = []
    for direction, across, along in (("h", height, width), ("v", width, height)):
        minimum = max(24, round(along * 0.14))
        for fixed in range(across):
            start = 0
            for position in range(along + 1):
                if position < along and grid[(position, fixed) if direction == "h" else (fixed, position)] == 0:
                    continue
                if position - start >= minimum:
                    if direction == "h":
                        edge = {"x0":start*x_scale, "x1":position*x_scale, "top":fixed*y_scale, "bottom":fixed*y_scale}
                    else:
                        edge = {"x0":fixed*x_scale, "x1":fixed*x_scale, "top":start*y_scale, "bottom":position*y_scale}
                    edges.append({**edge, "orientation":direction})
                start = position + 1
    if len(edges) > 2000:
        return []
    merged = merge_edges(edges, 4, 4, 4, 4)
    intersections = edges_to_intersections(merged, 5, 5)
    return [boxes for boxes in cells_to_tables(intersections_to_cells(intersections))
            if len({box[0] for box in boxes}) >= 2 and len({box[1] for box in boxes}) >= 2]


def scan_text(document, page, scale):
    tesseract = os.environ.get("MALAFATY_TESSERACT")
    if not tesseract:
        return False
    image = page_pixels(page, 216)
    width, height = page.get_size()
    grids = scanned_grids(image, width, height)
    stream = BytesIO()
    image.save(stream, "PNG", dpi=(216, 216))
    px, py = width / image.width, height / image.height
    lines = {}
    for mode in ((6, 11) if grids else (3, 11)):
        try:
            result = subprocess.run([tesseract, "stdin", "stdout", "-l", "ara+eng+fra", "--psm", str(mode),
                                     "-c", "tessedit_create_tsv=1"],
                                    input=stream.getvalue(), capture_output=True, timeout=65, check=True,
                                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except (OSError, subprocess.SubprocessError):
            break
        previous = [word for group in lines.values() for word in group]
        for word in csv.DictReader(StringIO(result.stdout.decode("utf-8", errors="replace")), delimiter="\t", quoting=csv.QUOTE_NONE):
            text = (word.get("text") or "").strip().strip("\u200e\u200f\u061c")
            if word.get("level") != "5" or not text:
                continue
            key = (mode, *(word[name] for name in ("block_num", "par_num", "line_num")))
            left, top, w, h = (int(word[field]) for field in ("left", "top", "width", "height"))
            center_x, center_y = (left+w/2)*px, (top+h/2)*py
            if any(inside(center_x, center_y, (known["x0"], known["top"], known["x1"], known["bottom"]))
                   for known in previous):
                continue
            lines.setdefault(key, []).append({
                "text":text, "x0":left*px, "x1":(left+w)*px, "top":top*py, "bottom":(top+h)*py,
                "size":max(6,h*py*0.93), "fontname":"Arial", "ocr":True,
            })
        if lines and not grids:
            break
    if not lines:
        return False
    words = [word for group in lines.values() for word in group]
    events = []
    reserved = []
    for boxes in grids:
        populated = sum(any(inside((word["x0"] + word["x1"]) / 2, (word["top"] + word["bottom"]) / 2, box)
                            for word in words) for box in boxes)
        if populated >= 3:
            bbox = tuple(operation(box[index] for box in boxes) for index, operation in enumerate((min,min,max,max)))
            reserved.append(bbox)
            events.append((bbox[1], "table", bbox, boxes))
    for group in lines.values():
        line = sorted((word for word in group if not any(inside((word["x0"] + word["x1"]) / 2,
                        (word["top"] + word["bottom"]) / 2, box) for box in reserved)), key=lambda word: word["x0"])
        if line:
            box = (min(word["x0"] for word in line), min(word["top"] for word in line),
                   max(word["x1"] for word in line), max(word["bottom"] for word in line))
            events.append((box[1], "line", box, line))
    prior_bottom = 0
    for _, kind, box, data in sorted(events, key=lambda event: event[0]):
        if kind == "table":
            add_table(document, data, words, [], scale, width * scale - 20, max(0, box[0]*scale - 10))
            prior_bottom = box[3]
            continue
        paragraph = document.add_paragraph()
        settings = paragraph.paragraph_format
        settings.space_before = Pt(min(64, max(0, box[1] - prior_bottom) * scale))
        settings.space_after = Pt(0)
        if styled_line(paragraph, data, [], scale):
            settings.right_indent = Pt(max(0, (width - box[2])*scale - 10))
        else:
            settings.left_indent = Pt(max(0, box[0]*scale - 10))
        prior_bottom = box[3]
    return True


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
                    section = page_section(document, index, width, height, 0 if scanned else 10)
                    if scanned:
                        if layout or not scan_text(document, page, scale):
                            scan_page(document, page, width, height, dpi)
                        else:
                            section.left_margin = section.right_margin = Pt(10)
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
