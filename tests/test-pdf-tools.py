"""Round-trip every advanced PDF tool with temporary local documents."""

import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from pypdf import PdfReader, PdfWriter
from pypdf.generic import NameObject, ArrayObject, TextStringObject
from reportlab.pdfgen.canvas import Canvas

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src-tauri" / "engine"))
from pdf_tools import main
from pdf_extra import dictionaries, inspect_pdf


def exercise(folder):
    original = folder / "sample.pdf"
    pdf = Canvas(str(original), pagesize=(595, 842))
    pdf.drawString(70, 770, "Notes from the coast")
    pdf.textAnnotation("Expected note", Rect=(100, 200, 120, 220))
    pdf.showPage()
    pdf.showPage()
    pdf.rotate(3)
    for y in range(110, 770, 18):
        pdf.drawString(100, y, "Local document with several lines for straightening." * 2)
    pdf.save()
    previous = original.read_bytes()
    tested = set()

    def apply(tool, source=original, **options):
        output = folder / (tool + ".pdf")
        main(dict(operation="tool-save", input=str(source), output=str(output), tool=tool, options=options))
        reader = PdfReader(output)
        assert len(reader.pages) > 0
        main(
            dict(
                operation="render",
                input=str(output),
                output=str(output.with_suffix(".png")),
                page=1,
                limit=350,
            )
        )
        assert output.with_suffix(".png").stat().st_size > 100
        tested.add(tool)
        return output, reader

    assert float(apply("crop", left=10, top=20, right=10, bottom=10)[1].pages[0].cropbox.width) == 575
    marked, doc = apply("bookmarks", bookmarks=[dict(title="Start", page=1, depth=0)])
    assert inspect_pdf(doc, "bookmarks")["bookmarks"][0]["title"] == "Start"
    _, doc = apply("contents", marked)
    assert len(doc.pages) == 4 and "Start" in doc.pages[0].extract_text() and doc.pages[0]["/Annots"]
    assert "Sheet 1" in apply("numbers", text="Sheet {page}")[1].pages[0].extract_text()
    assert "Review" in apply("watermark", text="Review")[1].pages[0].extract_text()
    assert "Footer" in apply("header-footer", footer="Footer")[1].pages[0].extract_text()
    assert "Draft" in apply("stamps", text="Draft")[1].pages[0].extract_text()
    apply("invert", pages="1")
    apply("background", color="#e2e6fe")
    apply("text-color", color="#82383a")
    assert not apply("remove-annotations")[1].pages[0].get("/Annots")
    assert len(apply("blank-pages")[1].pages) == 2
    assert apply("deskew", pages="3")[1].pages[2].images
    form, doc = apply("form-creator", fields=[dict(name="Name", type="text", page=1, x=10, y=30, w=35, h=6)])
    assert "Name" in doc.get_fields()
    assert (
        apply("form-filler", form, values={"Name": "Field notes"})[1].get_fields()["Name"]["/V"]
        == "Field notes"
    )

    layered = folder / "layered.pdf"
    writer = PdfWriter(clone_from=original)
    layer = writer._add_object(dictionaries(Type=NameObject("/OCG"), Name=TextStringObject("Title")))
    writer.root_object[NameObject("/OCProperties")] = dictionaries(
        OCGs=ArrayObject([layer]), D=dictionaries()
    )
    writer.write(layered)
    key = str(inspect_pdf(PdfReader(layered), "layers")["layers"][0]["id"])
    _, doc = apply("layers", layered, visible={key: False}, names={key: "New title"})
    updated = inspect_pdf(doc, "layers")["layers"][0]
    assert not updated["visible"] and updated["name"] == "New title"
    assert original.read_bytes() == previous
    assert len(tested) == 16
    print("Passed all 16 PDF operations and checked the original file was unchanged.")


if __name__ == "__main__":
    with TemporaryDirectory() as folder:
        exercise(Path(folder))
