"""Export selectable PDF tables to an Excel workbook."""
import sys
from pathlib import Path

import pdfplumber
from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE


def convert(source: Path, output: Path) -> None:
    workbook = Workbook()
    workbook.remove(workbook.active)
    with pdfplumber.open(source) as document:
        for page in document.pages:
            for index, table in enumerate(page.extract_tables(), start=1):
                sheet = workbook.create_sheet(f"Page {page.page_number} Table {index}")
                for row_number, row in enumerate(table, start=1):
                    for column, text in enumerate(row, start=1):
                        if text is not None:
                            cell = sheet.cell(row_number, column)
                            cell.value = ILLEGAL_CHARACTERS_RE.sub("", text)
                            cell.data_type = "s"
    if not workbook.worksheets:
        raise ValueError("No selectable PDF tables were found. Scanned tables require OCR first.")
    workbook.save(output)


if __name__ == "__main__":
    try:
        convert(Path(sys.argv[1]), Path(sys.argv[2]))
    except Exception as error:
        raise SystemExit(str(error))
