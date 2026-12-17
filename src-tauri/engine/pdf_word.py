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
from docx.enum.section import WD_ORIENT, WD_SECTION_START
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_ROW_HEIGHT_RULE
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.opc.constants import RELATIONSHIP_TYPE
from docx.shared import Pt, RGBColor
from docx.text.run import Run
from pdfplumber.table import cells_to_tables, edges_to_intersections, intersections_to_cells, merge_edges
from PIL import Image, ImageChops, ImageDraw, ImageFilter
from pypdf import PdfReader, PdfWriter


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


def picture(paragraph, image, width, height, *, photo=False):
    stream = BytesIO()
    if photo:
        image.save(stream, "JPEG", quality=93, subsampling=0, optimize=True)
    else:
        image.save(stream, "PNG")
    return paragraph.add_run().add_picture(stream, width=Pt(width), height=Pt(height))


def floating_picture(paragraph, image, width, height, x=0, y=0, *, photo=False):
    inline = picture(paragraph, image, width, height, photo=photo)._inline
    inline.tag = qn("wp:anchor")
    for name, value in {
        "distT": 0,
        "distB": 0,
        "distL": 0,
        "distR": 0,
        "simplePos": 0,
        "relativeHeight": 0,
        "behindDoc": 1,
        "locked": 0,
        "layoutInCell": 1,
        "allowOverlap": 1,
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
            offset.text = str(int(Pt(x if index == 1 else y)))
            child.append(offset)
        inline.insert(index, child)
    inline.insert(4, OxmlElement("wp:wrapNone"))


def page_section(document, index, width, height, margin):
    section = document.sections[0] if index == 0 else document.add_section(WD_SECTION_START.NEW_PAGE)
    section.orientation = WD_ORIENT.LANDSCAPE if width > height else WD_ORIENT.PORTRAIT
    section.page_width = Pt(width)
    section.page_height = Pt(height)
    section.top_margin = section.bottom_margin = Pt(margin)
    section.left_margin = section.right_margin = Pt(margin)
    section.header_distance = section.footer_distance = Pt(0)
    return section


def scan_page(anchor, page, width, height, dpi):
    # Leave some headroom below page_pixels' allocation limit for rounding.
    area = math.prod(page.get_size())
    limit = 72 * math.sqrt(31_000_000 / max(area, 1))
    image = page_pixels(page, min(max(dpi, 210), limit))
    floating_picture(anchor, image, width, height, photo=True)


def notebook_page(page):
    """Recognize ruled notebooks without expanding thousands of pen paths in pdfminer."""
    width, height = page.get_size()
    rules = set()
    strokes = 0
    verticals = 0
    for obj in page.get_objects([pdfium.raw.FPDF_PAGEOBJ_PATH]):
        if pdfium.raw.FPDFPath_CountSegments(obj) > 30:
            strokes += 1
            continue
        x0, y0, x1, y1 = obj.get_bounds() if hasattr(obj, "get_bounds") else obj.get_pos()
        if x1 - x0 > width * 0.55 and y1 - y0 <= 2:
            rules.add(round(y0, 1))
        if y1 - y0 > height * 0.25 and x1 - x0 <= 2:
            verticals += 1
    # Repeated writing guides also occur on photo inserts and the cover.
    # A ruled data table, in contrast, normally has vertical dividers.
    if len(rules) < 12 or verticals >= 2:
        return False
    ordered = sorted(rules)
    gaps = sorted(b - a for a, b in zip(ordered, ordered[1:]))
    pitch = gaps[len(gaps) // 2]
    if pitch < 6 or sum(abs(g - pitch) < 1 for g in gaps) < 0.8 * len(gaps):
        return False
    if strokes >= 30:
        return True
    with closing(page.get_textpage()) as text:
        return text.count_chars() < 60 and any(page.get_objects([pdfium.raw.FPDF_PAGEOBJ_IMAGE]))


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
    if len(value) != 3 or not all(
        isinstance(channel, (float, int)) and math.isfinite(channel) for channel in value
    ):
        return None
    return RGBColor(*(round(255 * min(1, max(0, channel))) for channel in value))


def text_style(char):
    name = re.sub(r"^[A-Z]{6}\+", "", char.get("fontname") or "")
    lower = name.lower()
    family = re.split(r"[-,]", name)[0].strip()
    family = re.sub(r"(?:PS)?(?:BoldItalic|BoldOblique|Regular|Italic|Oblique|Bold)?MT$", "", family)
    family = {
        "Helvetica": "Arial",
        "ArialBold": "Arial",
        "Times": "Times New Roman",
        "Inter": "Arial",
        "ProximaNova": "Arial",
        "Nunito": "Calibri",
        "CourierNewPS": "Courier New",
        "TimesNewRoman": "Times New Roman",
        "TimesNewRomanPS": "Times New Roman",
        "Courier": "Courier New",
        "CourierNew": "Courier New",
    }.get(family, family)
    if lower.startswith("wingdings") and char.get("text") in {"\uf06c", "\uf0b7", "➢", "➔"}:
        family = "Segoe UI Symbol"
    matrix = char.get("matrix")
    skew = bool(matrix and char.get("upright") and abs(matrix[2]) > 0.1 and abs(matrix[1]) < 0.05)
    size = char.get("size")
    bold = "bold" in lower or "black" in lower
    stretch = 100
    if matrix and char.get("upright") and matrix[3] and not matrix[1]:
        stretch = max(50, min(200, round(100 * abs(matrix[0] / matrix[3]))))
    if size:
        size = round(size * 2) / 2
        if "proximanova" in lower or "inter-" in lower:
            # Match the wider advances of Arial when the PDF's embedded
            # typeface isn't installed on the computer opening the DOCX.
            stretch = 93 if bold else 96
            if size <= 13 or not bold:
                size = max(1, size - 0.5)
        elif family == "Segoe UI Symbol":
            size = max(1, size - 2)
    return (
        family,
        size,
        bold,
        skew or "italic" in lower or "oblique" in lower,
        rgb(char.get("non_stroking_color")),
        char.get("underline", False),
        stretch,
        char.get("shade"),
    )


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


def add_text_run(paragraph, text, style, link, direction_hint=None):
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
    family, size, bold, italic, color, underline, stretch, shade = style
    if family:
        run.font.name = family
    if size and math.isfinite(size) and 1 <= size <= 160:
        run.font.size = Pt(size)
    run.bold = bold
    run.italic = italic
    if underline:
        run.underline = True
    if color:
        run.font.color.rgb = color
    if stretch != 100:
        xml_property(run._r.get_or_add_rPr(), "w", {"val": stretch}, ("w:sz", "w:u"))
    if shade:
        xml_property(run._r.get_or_add_rPr(), "shd", {"val": "clear", "fill": shade})
    if direction_hint == "R" or any(unicodedata.bidirectional(char) in {"R", "AL"} for char in text):
        run.font.rtl = True
        properties = run._r.get_or_add_rPr()
        properties.get_or_add_rFonts().set(qn("w:cs"), "Arial")
        properties.get_or_add_bCs().val = bold
        properties.get_or_add_iCs().val = italic
        if run.font.size:
            size_cs = OxmlElement("w:szCs")
            size_cs.set(qn("w:val"), str(round(run.font.size.pt * 2)))
            properties.insert_element_before(size_cs, "w:highlight", "w:u", "w:shd", "w:rtl")


MIRRORED = str.maketrans("()[]{}<>«»", ")(][}{><»«")


def normalize_glyph(text):
    return "".join(
        unicodedata.normalize("NFKC", char)
        if "\ufb00" <= char <= "\ufb06" or "\ufb50" <= char <= "\ufdff" or "\ufe70" <= char <= "\ufeff"
        else char
        for char in text
    )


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
    # Digits keep their LTR order but do not determine the paragraph direction.
    strong = [
        item
        for item, (text, *_) in zip(directions, glyphs)
        if item and any(unicodedata.bidirectional(c) in {"R", "AL", "L"} for c in text)
    ]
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
                    resolved[start : index + 1] = ["L"] * (index + 1 - start)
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
    return rtl, [
        (
            glyphs[i][0].translate(MIRRORED)
            if resolved[i] == "R" and len(glyphs[i][0]) == 1
            else glyphs[i][0],
            *glyphs[i][1:],
        )
        for i in indices
    ]


def styled_line(paragraph, chars, hyperlinks, scale):
    glyphs = []
    prior = None
    for char in chars:
        text = normalize_glyph(char["text"])
        if text in {"\uf06c", "\uf0b7"}:
            text = "●"
        if not text:
            continue
        style = text_style(char)
        style = (style[0], style[1] * scale if style[1] else None, *style[2:])
        link = link_for(char, hyperlinks)
        gap = char["x0"] - prior["x1"] if prior else 0
        if prior and char.get("matrix") and prior.get("matrix") and prior.get("adv") is not None:
            current_matrix, prior_matrix = char["matrix"], prior["matrix"]
            if abs(prior_matrix[2]) > 0.1 * abs(prior_matrix[0]) and abs(prior_matrix[1]) < 0.05:
                advance = prior["adv"] * prior_matrix[0]
                gap = max(gap, current_matrix[4] - prior_matrix[4] - advance)
        if (
            unicodedata.category(text[0]).startswith("M")
            and glyphs
            and not glyphs[-1][0].isspace()
            and gap <= 1
        ):
            previous, previous_style, previous_link = glyphs.pop()
            glyphs.append((previous + text, previous_style, previous_link))
            continue
        separated = char.get("ocr") or gap > max(0.85, (char.get("size") or 10) * 0.105)
        if prior and separated and not prior["text"].endswith(" ") and not text.startswith(" "):
            space_style = style
            marker = prior["text"] in {"\uf06c", "\uf0b7", "➢", "➔"}
            if not char.get("ocr") and (marker or gap > char["size"] * 0.4):
                # PDF list markers often use absolute positioning instead of
                # a space. Match the gap without enlarging the line height.
                stretch = round(100 * gap * scale / max(1, style[1] * 0.278))
                space_style = ("Arial", style[1], False, False, None, False, min(600, stretch), None)
            glyphs.append((" ", space_style, None))
        glyphs.append((text, style, link))
        prior = char
    rtl, ordered = logical_line(glyphs)
    write_line(paragraph, rtl, ordered)
    return rtl


def write_line(paragraph, rtl, ordered):
    # Word mirrors the paragraph's start alignment when w:bidi is set.
    paragraph.alignment = WD_ALIGN_PARAGRAPH.LEFT
    if rtl:
        settings = paragraph._p.get_or_add_pPr()
        if settings.find(qn("w:bidi")) is None:
            settings.insert_element_before(OxmlElement("w:bidi"), "w:spacing", "w:ind", "w:jc")
    fragments = []
    prior = None
    for text, style, link in ordered:
        # Send Latin and Arabic to separate runs so Word keeps Latin and digits LTR.
        hint = direction(text)
        if rtl and text.isspace():
            hint = "R"
        group = (style, link, hint or (prior[2] if prior else ("R" if rtl else "L")))
        if fragments and prior != group:
            add_text_run(paragraph, "".join(fragments), *prior)
            fragments.clear()
        fragments.append(text)
        prior = group
    if fragments:
        add_text_run(paragraph, "".join(fragments), *prior)


def line_groups(chars, reserved):
    def baseline(char):
        matrix = char.get("matrix")
        if matrix and char.get("upright", True):
            return -matrix[5]
        return char["bottom"]

    ordered = sorted(
        (
            char
            for char in chars
            if char.get("text")
            and not any(
                inside((char["x0"] + char["x1"]) / 2, (char["top"] + char["bottom"]) / 2, box)
                for box in reserved
            )
        ),
        key=lambda char: (baseline(char), char["x0"]),
    )
    group = []
    previous = 0
    for char in ordered:
        tolerance = max(2, min(5, (char.get("size") or 10) * 0.23))
        if group and abs(baseline(char) - previous) > tolerance:
            yield sorted(group, key=lambda item: item["x0"])
            group = []
        if not group:
            previous = baseline(char)
        group.append(char)
    if group:
        yield sorted(group, key=lambda item: item["x0"])


def xml_property(parent, name, attributes, before=()):
    element = OxmlElement("w:" + name)
    for key, value in attributes.items():
        element.set(qn("w:" + key), str(value))
    if before:
        parent.insert_element_before(element, *before)
    else:
        parent.append(element)
    return element


def twips(points):
    return round(points * 20)


def add_table(
    document, boxes, chars, hyperlinks, scale, usable_width, offset, *, anchor=None, fills=(), ruled=True
):
    def grid_axis(axis):
        return sorted({round(box[index], 2) for box in boxes for index in (axis, axis + 2)})

    xs, ys = grid_axis(0), grid_axis(1)
    if len(xs) < 2 or len(ys) < 2 or (len(xs) - 1) * (len(ys) - 1) > 10_000:
        return
    table = document.add_table(rows=len(ys) - 1, cols=len(xs) - 1)
    table.style = "Table Grid" if ruled else "Normal Table"
    table.autofit = False
    properties = table._tbl.tblPr
    if anchor:
        xml_property(
            properties,
            "tblpPr",
            {
                "horzAnchor": "page",
                "vertAnchor": "page",
                "tblpX": twips(anchor[0]),
                "tblpY": twips(anchor[1]),
                "leftFromText": 0,
                "rightFromText": 0,
                "topFromText": 0,
                "bottomFromText": 0,
            },
            ("w:tblW",),
        )
    else:
        xml_property(
            properties,
            "tblInd",
            {"w": twips(offset), "type": "dxa"},
            ("w:tblBorders", "w:tblLayout", "w:tblLook"),
        )
    ratio = min(scale, max(1, usable_width - offset) / (xs[-1] - xs[0]))
    size = properties.find(qn("w:tblW"))
    size.set(qn("w:type"), "dxa")
    size.set(qn("w:w"), str(twips((xs[-1] - xs[0]) * ratio)))
    base_margins = xml_property(properties, "tblCellMar", {}, ("w:tblLook",))
    for side in ("top", "left", "bottom", "right"):
        xml_property(base_margins, side, {"w": 0, "type": "dxa"})
    for index, column in enumerate(table.columns):
        width = Pt((xs[index + 1] - xs[index]) * ratio)
        column.width = width
        for cell in column.cells:
            cell.width = width
    fixed_rows = ruled and not any(c.get("ocr") for c in chars)
    for index, row in enumerate(table.rows):
        row.height = Pt((ys[index + 1] - ys[index]) * ratio)
        row.height_rule = WD_ROW_HEIGHT_RULE.EXACTLY if fixed_rows else WD_ROW_HEIGHT_RULE.AT_LEAST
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
        contents = [
            char
            for r in range(row, bottom + 1)
            for c in range(col, right + 1)
            for char in occupied.get((r, c), ())
        ]
        cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
        settings = cell._tc.get_or_add_tcPr()
        x_center, y_center = (x0 + x1) / 2, (y0 + y1) / 2
        for rect in reversed(fills):
            if inside(x_center, y_center, (rect["x0"], rect["top"], rect["x1"], rect["bottom"])):
                color = rgb(rect["non_stroking_color"])
                if color is not None:
                    xml_property(
                        settings, "shd", {"val": "clear", "fill": str(color)}, ("w:tcMar", "w:vAlign")
                    )
                break
        padding = min(8, max(0, min((c["x0"] for c in contents), default=x0 + 3) - x0))
        rtl_padding = min(8, max(0, x1 - max((c["x1"] for c in contents), default=x1 - 3)))
        margins = xml_property(settings, "tcMar", {}, ("w:vAlign",))
        for side, value in (("top", 0), ("left", padding), ("bottom", 0), ("right", rtl_padding)):
            xml_property(margins, side, {"w": twips(value * ratio), "type": "dxa"})
        lines = list(line_groups(contents, []))
        for index, line in enumerate(lines):
            paragraph = cell.paragraphs[0] if index == 0 else cell.add_paragraph()
            fmt = paragraph.paragraph_format
            fmt.space_before = fmt.space_after = Pt(0)
            size = max(c.get("size") or 10 for c in line)
            tight = fixed_rows and (y1 - y0) < 1.25 * size * len(lines)
            if tight:
                line = [{**c, "size": max(1, c["size"] - 0.5)} for c in line]
            spacing = min((y1 - y0) / len(lines) - 0.8, size * 1.28) if fixed_rows else size * 1.08
            fmt.line_spacing = Pt(max(1, spacing * ratio))
            fmt.widow_control = False
            styled_line(paragraph, line, hyperlinks, ratio)


def separated_columns(candidate, words):
    """An unruled column needs a real gutter, not a cut through aligned prose."""
    x0, top, x1, bottom = candidate.bbox
    local = [w for w in words if top <= (w["top"] + w["bottom"]) / 2 <= bottom]
    for column in candidate.columns[1:]:
        boundary = column.bbox[0]
        if any(w["x0"] + 1 < boundary < w["x1"] - 1 for w in local):
            return False
        # Require repeated rows with whitespace on both sides of the same
        # boundary. A list marker alone isn't a first column.
        separated = 0
        for row in candidate.rows:
            _, y0, _, y1 = row.bbox
            line = [w for w in local if y0 <= (w["top"] + w["bottom"]) / 2 < y1]
            left = [w for w in line if w["x0"] < boundary - 1 and w["x1"] > x0]
            right = [w for w in line if boundary - 1 <= w["x0"] < x1]
            if left and right and any(any(c.isalnum() for c in w["text"]) for w in left):
                gap = min(w["x0"] for w in right) - max(w["x1"] for w in left)
                separated += gap > max(5, (y1 - y0) * 0.65)
        if separated < 3:
            return False
    return True


def detect_tables(meta, visible):
    ruled = [
        (table.bbox, table.cells, True)
        for table in meta.find_tables()
        if boxes_overlap(table.bbox, visible) and len(table.columns) > 1 and len(table.rows) > 1
    ]
    # Text-based detection also recognizes aligned unruled grids. Require
    # repeated occupied cells, since aligned prose alone is common on PDFs.
    for candidate in meta.find_tables(
        {
            "vertical_strategy": "text",
            "horizontal_strategy": "text",
            "min_words_vertical": 3,
            "min_words_horizontal": 2,
        }
    ):
        if not boxes_overlap(candidate.bbox, visible) or any(
            boxes_overlap(candidate.bbox, bbox) for bbox, *_ in ruled
        ):
            continue
        filled = [
            (row, geometry)
            for row, geometry in zip(candidate.extract(), candidate.rows)
            if any(text and text.strip() for text in row)
        ]
        columns = len(candidate.columns)
        if not 3 <= len(filled) <= 50 or not 2 <= columns <= 8:
            continue
        if candidate.bbox[3] - candidate.bbox[1] > (visible[3] - visible[1]) * 0.65:
            continue
        if not separated_columns(candidate, meta.extract_words()):
            continue
        minimum = max(2, math.ceil(columns * 0.7))
        populated = [sum(bool(text and text.strip()) for text in row) for row, _ in filled]
        brief = sum(bool(text and len(text.split()) <= 8) for row, _ in filled for text in row)
        if sum(n >= minimum for n in populated) >= len(filled) * 0.8 and brief >= sum(populated) * 0.75:
            # Text-based boundaries often enclose whitespace between lines as
            # separate rows. Extend each occupied row to the next one's top.
            boxes = []
            for index, (_, row) in enumerate(filled):
                bottom = filled[index + 1][1].bbox[1] if index + 1 < len(filled) else row.bbox[3]
                boxes.extend((cell[0], cell[1], cell[2], bottom) for cell in row.cells if cell)
            ruled.append(
                (
                    (candidate.bbox[0], filled[0][1].bbox[1], candidate.bbox[2], filled[-1][1].bbox[3]),
                    boxes,
                    False,
                )
            )
    return ruled


def box_for(line):
    return (
        min(glyph["x0"] for glyph in line),
        min(glyph["top"] for glyph in line),
        max(glyph["x1"] for glyph in line),
        max(glyph["bottom"] for glyph in line),
    )


def line_fragments(line):
    # A shared baseline does not make widely spaced header labels one line of prose.
    fragment = []
    for glyph in line:
        size = glyph.get("size") or 10
        previous_size = fragment[-1].get("size") if fragment else None
        gap_limit = max(22, size * 2.3)
        if previous_size and abs(size - previous_size) > 0.25 * size:
            gap_limit = 0.6 * size
        if fragment and glyph["x0"] - fragment[-1]["x1"] > gap_limit:
            yield fragment
            fragment = []
        fragment.append(glyph)
    if fragment:
        yield fragment


def fixed_paragraph(document, box, line, hyperlinks, origin, scale, width):
    left, top, right, bottom = box
    origin_x, origin_y = origin
    size = max((glyph.get("size") or 10) for glyph in line)
    rtl, _ = logical_line([(normalize_glyph(glyph["text"]),) for glyph in line])
    padding = min(15, width * 0.03)
    x = (left - origin_x) * scale - (padding if rtl else 0)
    frame_width = (right - left) * scale + padding
    paragraph = document.add_paragraph()
    fmt = paragraph.paragraph_format
    fmt.space_before = fmt.space_after = Pt(0)
    fmt.keep_with_next = False
    fmt.widow_control = False
    fmt.line_spacing = Pt(max(2, size * scale))
    xml_property(
        paragraph._p.get_or_add_pPr(),
        "framePr",
        {
            "x": twips(max(0, x)),
            "y": twips(max(0, (top - origin_y) * scale)),
            "w": twips(min(width - max(0, x), frame_width)),
            "hAnchor": "page",
            "vAnchor": "page",
            "wrap": "none",
            "hSpace": 0,
            "vSpace": 0,
        },
        ("w:widowControl", "w:bidi", "w:spacing", "w:ind", "w:jc"),
    )
    styled_line(paragraph, line, hyperlinks, scale)


def add_page_art(paragraph, image, visible, width, height, masks):
    left, top, right, bottom = visible
    x_scale, y_scale = image.width / (right - left), image.height / (bottom - top)
    draw = ImageDraw.Draw(image)
    for x0, y0, x1, y1 in masks:
        draw.rectangle(
            ((x0 - left) * x_scale, (y0 - top) * y_scale, (x1 - left) * x_scale, (y1 - top) * y_scale),
            fill="white",
        )
    ink = ImageChops.difference(image, Image.new("RGB", image.size, "white")).getbbox()
    if not ink:
        return
    x_ratio, y_ratio = width / image.width, height / image.height
    floating_picture(
        paragraph,
        image.crop(ink),
        (ink[2] - ink[0]) * x_ratio,
        (ink[3] - ink[1]) * y_ratio,
        ink[0] * x_ratio,
        ink[1] * y_ratio,
    )


def scan_backdrops(meta, original, artwork, characters):
    """Find raster scans with searchable glyphs printed into the bitmap."""
    left, top, right, bottom = meta.cropbox
    sx = artwork.width / (right - left)
    sy = artwork.height / (bottom - top)
    for image in meta.images:
        bounds = (image["x0"], image["top"], image["x1"], image["bottom"])
        glyphs = [
            char
            for char in characters
            if char["text"].strip()
            and inside((char["x0"] + char["x1"]) / 2, (char["top"] + char["bottom"]) / 2, bounds)
        ]
        if not glyphs:
            continue
        # A normal caption over a photo changes when PDF text is removed.
        # A hidden search layer does not. Look at individual glyph regions
        # so visible captions elsewhere on the same image do not hide a scan.
        for char in glyphs[:: max(1, len(glyphs) // 32)]:
            box = (
                math.floor((char["x0"] - left) * sx),
                math.floor((char["top"] - top) * sy),
                math.ceil((char["x1"] - left) * sx),
                math.ceil((char["bottom"] - top) * sy),
            )
            if box[0] >= box[2] or box[1] >= box[3]:
                continue
            region = artwork.crop(box)
            if ImageChops.difference(region, original.crop(box)).getbbox() is None:
                yield bounds
                break


def apply_highlights(pixels, visible, filled, characters, reserved):
    """Move text-sized highlights into Word runs so they follow edits."""
    left, top, right, bottom = visible
    sx, sy = pixels.width / (right - left), pixels.height / (bottom - top)
    draw = ImageDraw.Draw(pixels)
    for rect in filled:
        box = (rect["x0"], rect["top"], rect["x1"], rect["bottom"])
        if rect["height"] < 4 or rect["height"] > 72 or any(boxes_overlap(box, area) for area in reserved):
            continue
        color = rgb(rect["non_stroking_color"])
        if color is None or min(color) < 128 or min(color) >= 250:
            continue
        selected = [
            g
            for g in characters
            if inside((g["x0"] + g["x1"]) / 2, (g["top"] + g["bottom"]) / 2, box)
            and 0.65 * rect["height"] < g["size"] < 1.2 * rect["height"]
        ]
        if not selected:
            continue
        x_start, _, x_end, _ = box_for(selected)
        if x_end - x_start < rect["width"] * 0.85:
            continue
        x0, y0 = math.floor((box[0] - left) * sx), math.floor((box[1] - top) * sy)
        x1, y1 = math.ceil((box[2] - left) * sx), math.ceil((box[3] - top) * sy)
        if not (2 <= x0 < x1 < pixels.width - 2 and 2 <= y0 < y1 < pixels.height - 2):
            continue
        background = pixels.getpixel((x0 - 2, y0))
        if background != pixels.getpixel((x1 + 1, y1)):
            continue
        draw.rectangle((x0, y0, x1, y1), fill=background)
        for glyph in selected:
            glyph["shade"] = str(color)


def rich_page(document, anchor, meta, page, artwork, width, height, scale, dpi):
    visible = meta.cropbox
    left, top, _, _ = visible
    tables = detect_tables(meta, visible)
    reserved = [bounds for bounds, _, _ in tables]
    characters = meta.dedupe_chars(tolerance=0.5, extra_attrs=("fontname", "size")).chars
    filled = [rect for rect in meta.rects if rect.get("fill")]
    events = [(bounds[1], bounds[0], "table", bounds, (boxes, ruled)) for bounds, boxes, ruled in tables]
    rules = [
        rule
        for rule in meta.lines
        if abs(rule["bottom"] - rule["top"]) < 0.4
        and rule["x1"] - rule["x0"] > 3
        and not any(inside((rule["x0"] + rule["x1"]) / 2, rule["top"], box) for box in reserved)
    ]
    artwork_masks = [(x0 - 1, y0 - 1, x1 + 1, y1 + 1) for (x0, y0, x1, y1), _, ruled in tables if ruled]
    for line in line_groups(characters, reserved):
        for fragment in line_fragments(line):
            start = next((i for i, g in enumerate(fragment) if not g["text"].isspace()), None)
            if start is None:
                continue
            fragment = fragment[start:]
            while fragment[-1]["text"].isspace():
                fragment.pop()
            box = box_for(fragment)
            if not boxes_overlap(box, visible):
                continue
            for rule in rules:
                if (
                    not box[3] - 4.5 <= rule["top"] <= box[3] + 1.6
                    or rule["x0"] >= box[2]
                    or rule["x1"] <= box[0]
                ):
                    continue
                fragment = [
                    {**glyph, "underline": True}
                    if glyph["x0"] + 0.4 < rule["x1"] and glyph["x1"] - 0.4 > rule["x0"]
                    else glyph
                    for glyph in fragment
                ]
                pad = (rule.get("linewidth") or 1) * 0.5 + 0.35
                artwork_masks.append(
                    (rule["x0"] - pad, rule["top"] - pad, rule["x1"] + pad, rule["bottom"] + pad)
                )
            glyph = fragment[0]
            baseline = glyph["top"] + glyph["y1"] - glyph["matrix"][5] if glyph.get("upright") else box[3]
            events.append((baseline, box[0], "line", box, fragment))
    if artwork is not None and (meta.images or meta.curves or meta.lines or meta.rects):
        pixels = page_pixels(artwork, max(dpi, 180))
        if meta.images:
            original = page_pixels(page, max(dpi, 180))
            artwork_masks.extend(scan_backdrops(meta, original, pixels, characters))
        apply_highlights(pixels, visible, filled, characters, reserved)
        add_page_art(anchor, pixels, visible, width, height, artwork_masks)
    hyperlinks = meta.hyperlinks
    # Use the PDF baselines to position normal Word paragraphs. Only
    # independently positioned labels and overlapping columns need frames.
    cursor = 1
    previous = anchor
    for baseline, _, kind, box, data in sorted(events, key=lambda item: item[:2]):
        x, y = (box[0] - left) * scale, (baseline - top) * scale
        if kind == "table":
            boxes, ruled = data
            floating = y < cursor - 1 or previous is None
            if not floating:
                previous.paragraph_format.space_after = Pt(max(0, y - cursor))
                cursor = (box[3] - top) * scale
                previous = None
            add_table(
                document,
                boxes,
                characters,
                hyperlinks,
                scale,
                width,
                x,
                anchor=(x, y) if floating else None,
                fills=filled,
                ruled=ruled,
            )
            continue
        size = max(g["size"] for g in data) * scale
        end = y + 0.21 * size
        if end - cursor < 0.94 * size or end > height - 2 or any(not g["upright"] for g in data):
            fixed_paragraph(document, box, data, hyperlinks, (left, top), scale, width)
            continue
        paragraph = document.add_paragraph()
        fmt = paragraph.paragraph_format
        leading = min(end - cursor, size * 1.17)
        fmt.line_spacing = Pt(max(1, leading))
        fmt.space_before = Pt(max(0, end - cursor - leading))
        rtl = styled_line(paragraph, data, hyperlinks, scale)
        if abs((box[0] + box[2]) / 2 - (visible[0] + visible[2]) / 2) < 5 and x > width * 0.16:
            paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        elif rtl:
            fmt.left_indent = Pt(max(0, width - (box[2] - left) * scale))
        else:
            fmt.left_indent = Pt(max(0, x))
        cursor = end
        previous = paragraph


def decoration_pdf(page):
    writer = PdfWriter()
    writer.add_page(page)
    writer.remove_text()
    buffer = BytesIO()
    writer.write(buffer)
    return pdfium.PdfDocument(buffer.getvalue())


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
                if (
                    position < along
                    and grid[(position, fixed) if direction == "h" else (fixed, position)] == 0
                ):
                    continue
                if position - start >= minimum:
                    if direction == "h":
                        edge = {
                            "x0": start * x_scale,
                            "x1": position * x_scale,
                            "top": fixed * y_scale,
                            "bottom": fixed * y_scale,
                        }
                    else:
                        edge = {
                            "x0": fixed * x_scale,
                            "x1": fixed * x_scale,
                            "top": start * y_scale,
                            "bottom": position * y_scale,
                        }
                    # pdfplumber resizes edges when it joins broken rules.
                    edge["width"] = edge["x1"] - edge["x0"]
                    edge["height"] = edge["bottom"] - edge["top"]
                    edges.append({**edge, "orientation": direction})
                start = position + 1
    if len(edges) > 2000:
        return []
    merged = merge_edges(edges, 4, 4, 4, 4)
    intersections = edges_to_intersections(merged, 5, 5)
    return [
        boxes
        for boxes in cells_to_tables(intersections_to_cells(intersections))
        if len({box[0] for box in boxes}) >= 2 and len({box[1] for box in boxes}) >= 2
    ]


def scan_layer_languages(meta, text):
    # A scan can contain a partial or badly spaced invisible search layer.
    # Restrict this heuristic to page-sized images so digital tables and
    # long identifiers in regular documents keep their native formatting.
    page_area = meta.width * meta.height
    if not any(image["width"] * image["height"] >= 0.75 * page_area for image in meta.images):
        return None
    sparse = len(text.strip()) < 48
    cramped = len(re.findall(r"[A-Za-z]{18,}", text)) >= 2
    damaged = bool(re.search(r"(?:\(cid:\d+\)|\ufffd){2,}", text))
    if sparse or cramped or damaged:
        # Keep all bundled languages available for mixed-script pages.
        return "eng+ara+fra" if text.isascii() else "ara+eng+fra"
    return None


def scan_text(document, page, scale, languages="ara+eng+fra", native_text=None):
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
    for mode in (6, 11) if grids else (3, 11):
        try:
            result = subprocess.run(
                [
                    tesseract,
                    "stdin",
                    "stdout",
                    "-l",
                    languages,
                    "--psm",
                    str(mode),
                    "-c",
                    "tessedit_create_tsv=1",
                ],
                input=stream.getvalue(),
                capture_output=True,
                timeout=65,
                check=True,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except (OSError, subprocess.SubprocessError):
            break
        previous = [word for group in lines.values() for word in group]
        for word in csv.DictReader(
            StringIO(result.stdout.decode("utf-8", errors="replace")), delimiter="\t", quoting=csv.QUOTE_NONE
        ):
            text = (word.get("text") or "").strip().strip("\u200e\u200f\u061c")
            if word.get("level") != "5" or not text:
                continue
            key = (mode, *(word[name] for name in ("block_num", "par_num", "line_num")))
            left, top, w, h = (int(word[field]) for field in ("left", "top", "width", "height"))
            center_x, center_y = (left + w / 2) * px, (top + h / 2) * py
            if any(
                inside(center_x, center_y, (known["x0"], known["top"], known["x1"], known["bottom"]))
                for known in previous
            ):
                continue
            lines.setdefault(key, []).append(
                {
                    "text": text,
                    "x0": left * px,
                    "x1": (left + w) * px,
                    "top": top * py,
                    "bottom": (top + h) * py,
                    "size": max(6, h * py * 0.93),
                    "fontname": "Arial",
                    "ocr": True,
                }
            )
        if lines and not grids:
            break
    if not lines:
        return False
    words = [word for group in lines.values() for word in group]
    if native_text is not None:
        # A sparse but accurate layer can belong to an illustrated cover.
        # Only replace it when OCR adds content or recovers word boundaries.
        tokens = [word["text"] for word in words]
        recognized = "".join(tokens).casefold()
        original = "".join(native_text.split()).casefold()
        if len(recognized) < max(5, 0.85 * len(original)):
            return False
        if len(tokens) <= len(native_text.split()) and len(recognized) <= len(original):
            return False
    events = []
    reserved = []
    for boxes in grids:
        populated = sum(
            any(
                inside((word["x0"] + word["x1"]) / 2, (word["top"] + word["bottom"]) / 2, box)
                for word in words
            )
            for box in boxes
        )
        if populated >= 3:
            bbox = tuple(
                operation(box[index] for box in boxes) for index, operation in enumerate((min, min, max, max))
            )
            reserved.append(bbox)
            events.append((bbox[1], "table", bbox, boxes))
    for group in lines.values():
        line = sorted(
            (
                word
                for word in group
                if not any(
                    inside((word["x0"] + word["x1"]) / 2, (word["top"] + word["bottom"]) / 2, box)
                    for box in reserved
                )
            ),
            key=lambda word: word["x0"],
        )
        if line:
            box = (
                min(word["x0"] for word in line),
                min(word["top"] for word in line),
                max(word["x1"] for word in line),
                max(word["bottom"] for word in line),
            )
            events.append((box[1], "line", box, line))
    prior_bottom = 0
    for _, kind, box, data in sorted(events, key=lambda event: event[0]):
        if kind == "table":
            add_table(document, data, words, [], scale, width * scale, max(0, box[0] * scale))
            prior_bottom = box[3]
            continue
        paragraph = document.add_paragraph()
        settings = paragraph.paragraph_format
        settings.line_spacing = Pt(max(1, (box[3] - box[1]) * scale * 1.1))
        settings.space_before = Pt(min(64, max(0, box[1] - prior_bottom) * scale))
        settings.space_after = Pt(0)
        rtl = styled_line(paragraph, data, [], scale)
        settings.left_indent = Pt(max(0, (width - box[2] if rtl else box[0]) * scale))
        prior_bottom = box[3]
    return True


def convert_pdf_word(source, output, dpi, layout):
    import pdfplumber

    document = Document()
    normal = document.styles["Normal"]
    normal.font.size = Pt(1)
    fmt = normal.paragraph_format
    fmt.line_spacing = Pt(1)
    fmt.space_before = fmt.space_after = Pt(0)
    fmt.widow_control = False
    xml_property(document.settings.element, "doNotAutoCompressPictures", {})
    metadata = None
    reader = None
    previous_size = None
    try:
        with pdfium.PdfDocument(source) as pdf:
            if not 1 <= len(pdf) <= 500:
                raise ValueError("Expected a PDF with 1–500 pages.")
            for index in range(len(pdf)):
                with closing(pdf[index]) as page:
                    page_width, page_height = page.get_size()
                    scale = min(1, 1584 / max(page_width, 1), 1584 / max(page_height, 1))
                    width, height = page_width * scale, page_height * scale
                    size = (twips(width), twips(height))
                    if size != previous_size:
                        page_section(document, index, width, height, 0)
                    anchor = document.add_paragraph()
                    anchor.paragraph_format.page_break_before = size == previous_size
                    previous_size = size
                    if layout or notebook_page(page):
                        scan_page(anchor, page, width, height, dpi)
                        continue

                    # Defer both parsers until needed. In particular, don't clone
                    # a notebook's entire image and ink stream to erase its text.
                    if metadata is None:
                        metadata = pdfplumber.open(source)
                    with closing(metadata.pages[index]) as meta:
                        text = "".join(g["text"] for g in meta.chars).strip()
                        if not text:
                            if not scan_text(document, page, scale):
                                scan_page(anchor, page, width, height, dpi)
                            continue
                        languages = scan_layer_languages(meta, text)
                        if (
                            languages
                            and len(text) < 48
                            and any(
                                pdfium.raw.FPDFTextObj_GetTextRenderMode(obj)
                                != pdfium.raw.FPDF_TEXTRENDERMODE_INVISIBLE
                                for obj in page.get_objects([pdfium.raw.FPDF_PAGEOBJ_TEXT])
                            )
                        ):
                            # A byline over a full-page illustration is not an OCR layer.
                            scan_page(anchor, page, width, height, dpi)
                            continue
                        if languages and scan_text(document, page, scale, languages, text):
                            continue

                        if meta.images or meta.rects or meta.curves or meta.lines:
                            try:
                                if reader is None:
                                    reader = PdfReader(source)
                                decorations = decoration_pdf(reader.pages[index])
                            except Exception:
                                # Preserve the source if the artwork cannot be separated.
                                scan_page(anchor, page, width, height, dpi)
                                continue
                            with closing(decorations), closing(decorations[0]) as art:
                                rich_page(document, anchor, meta, page, art, width, height, scale, dpi)
                        else:
                            rich_page(document, anchor, meta, page, None, width, height, scale, dpi)
        document.save(output)
    finally:
        if reader is not None:
            reader.close()
        if metadata is not None:
            metadata.close()


if __name__ == "__main__":
    try:
        mode, output, settings, source = sys.argv[1:]
        convert_pdf_word(Path(source), Path(output), json.loads(settings)["dpi"], mode == "pdf-word-layout")
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
