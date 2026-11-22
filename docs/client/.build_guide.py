from pathlib import Path
import re
import sys

from docx import Document
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor


SOURCE = Path(sys.argv[1])
OUTPUT = Path(sys.argv[2])

NAVY = "17324D"
TEAL = "087E8B"
PALE = "EEF4F8"
WHITE = "FFFFFF"
BLACK = "000000"
GRAY = "5B6570"
BORDER = "D9E0E6"
FONT = "Aptos"


def set_cell_shading(cell, fill):
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = tc_pr.find(qn("w:shd"))
    if shd is None:
        shd = OxmlElement("w:shd")
        tc_pr.append(shd)
    shd.set(qn("w:fill"), fill)


def set_cell_margins(cell, top=100, start=110, bottom=100, end=110):
    tc = cell._tc
    tc_pr = tc.get_or_add_tcPr()
    tc_mar = tc_pr.first_child_found_in("w:tcMar")
    if tc_mar is None:
        tc_mar = OxmlElement("w:tcMar")
        tc_pr.append(tc_mar)
    for m, value in (("top", top), ("start", start), ("bottom", bottom), ("end", end)):
        node = tc_mar.find(qn(f"w:{m}"))
        if node is None:
            node = OxmlElement(f"w:{m}")
            tc_mar.append(node)
        node.set(qn("w:w"), str(value))
        node.set(qn("w:type"), "dxa")


def set_table_borders(table):
    tbl_pr = table._tbl.tblPr
    borders = tbl_pr.first_child_found_in("w:tblBorders")
    if borders is None:
        borders = OxmlElement("w:tblBorders")
        tbl_pr.append(borders)
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        tag = qn(f"w:{edge}")
        element = borders.find(tag)
        if element is None:
            element = OxmlElement(f"w:{edge}")
            borders.append(element)
        element.set(qn("w:val"), "single")
        element.set(qn("w:sz"), "5")
        element.set(qn("w:space"), "0")
        element.set(qn("w:color"), BORDER)


def add_inline(paragraph, text, base_size=10.5, color=BLACK):
    pattern = re.compile(r"(\*\*.*?\*\*|`[^`]+`)")
    pos = 0
    for match in pattern.finditer(text):
        if match.start() > pos:
            paragraph.add_run(text[pos:match.start()])
        token = match.group(0)
        if token.startswith("**"):
            run = paragraph.add_run(token[2:-2])
            run.bold = True
            run.font.color.rgb = RGBColor.from_string(color)
        else:
            run = paragraph.add_run(token[1:-1])
            run.font.name = "Cascadia Mono"
            run.font.size = Pt(9)
            run.font.color.rgb = RGBColor.from_string(NAVY)
        run.font.size = run.font.size or Pt(base_size)
        pos = match.end()
    if pos < len(text):
        paragraph.add_run(text[pos:])
    for run in paragraph.runs:
        if run.font.name is None:
            run.font.name = FONT
        if run.font.size is None:
            run.font.size = Pt(base_size)


def set_repeat_table_header(row):
    tr_pr = row._tr.get_or_add_trPr()
    header = OxmlElement("w:tblHeader")
    header.set(qn("w:val"), "true")
    tr_pr.append(header)


def set_column_widths(table, header_text):
    count = len(table.columns)
    if count == 3 and "Phase" in header_text:
        widths = [1.05, 2.45, 3.5]
    elif count == 3 and "Return" in header_text:
        widths = [1.35, 3.75, 1.9]
    elif count == 3 and "Feature" in header_text:
        widths = [2.05, 2.9, 2.05]
    elif count == 3:
        widths = [1.9, 2.4, 2.7]
    elif count == 2:
        widths = [1.8, 5.2]
    else:
        widths = [7.0 / count] * count
    for row in table.rows:
        for index, width in enumerate(widths):
            row.cells[index].width = Inches(width)


def add_markdown_table(doc, raw_rows):
    rows = []
    for line in raw_rows:
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        if cells and all(re.fullmatch(r":?-{3,}:?", c.replace(" ", "")) for c in cells):
            continue
        rows.append(cells)
    if not rows:
        return
    table = doc.add_table(rows=1, cols=len(rows[0]))
    table.autofit = False
    set_table_borders(table)
    set_repeat_table_header(table.rows[0])
    for row_index, values in enumerate(rows):
        cells = table.rows[0].cells if row_index == 0 else table.add_row().cells
        for col_index, value in enumerate(values):
            cell = cells[col_index]
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            set_cell_margins(cell)
            set_cell_shading(cell, NAVY if row_index == 0 else (WHITE if row_index % 2 else PALE))
            cell.text = ""
            p = cell.paragraphs[0]
            p.paragraph_format.space_after = Pt(0)
            add_inline(p, value, base_size=8.8 if row_index else 9, color=WHITE if row_index == 0 else BLACK)
            for run in p.runs:
                if row_index == 0:
                    run.bold = True
                    run.font.color.rgb = RGBColor.from_string(WHITE)
                else:
                    run.font.color.rgb = RGBColor.from_string(BLACK)
    set_column_widths(table, " ".join(rows[0]))
    doc.add_paragraph().paragraph_format.space_after = Pt(2)


def add_page_number(paragraph):
    paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    run = paragraph.add_run("Page ")
    run.font.name = FONT
    run.font.size = Pt(8)
    run.font.color.rgb = RGBColor.from_string(GRAY)
    field = OxmlElement("w:fldSimple")
    field.set(qn("w:instr"), "PAGE")
    paragraph._p.append(field)


doc = Document()
section = doc.sections[0]
section.page_width = Inches(8.5)
section.page_height = Inches(11)
section.top_margin = Inches(0.72)
section.bottom_margin = Inches(0.68)
section.left_margin = Inches(0.72)
section.right_margin = Inches(0.72)
section.header_distance = Inches(0.32)
section.footer_distance = Inches(0.32)

normal = doc.styles["Normal"]
normal.font.name = FONT
normal.font.size = Pt(10.5)
normal.font.color.rgb = RGBColor.from_string(BLACK)
normal.paragraph_format.space_after = Pt(6)
normal.paragraph_format.line_spacing = 1.08

for style_name, size, before, after in (("Heading 1", 18, 15, 7), ("Heading 2", 14, 12, 5), ("Heading 3", 11.5, 8, 3)):
    style = doc.styles[style_name]
    style.font.name = FONT
    style.font.size = Pt(size)
    style.font.bold = True
    style.font.color.rgb = RGBColor.from_string(BLACK)
    style.paragraph_format.space_before = Pt(before)
    style.paragraph_format.space_after = Pt(after)
    style.paragraph_format.keep_with_next = True

title_style = doc.styles["Title"]
title_style.font.name = FONT
title_style.font.size = Pt(28)
title_style.font.bold = True
title_style.font.color.rgb = RGBColor.from_string(BLACK)
title_style.paragraph_format.space_after = Pt(8)

for style_name in ("List Bullet", "List Number"):
    style = doc.styles[style_name]
    style.font.name = FONT
    style.font.size = Pt(10.5)
    style.paragraph_format.space_after = Pt(3)

header = section.header.paragraphs[0]
header.alignment = WD_ALIGN_PARAGRAPH.LEFT
header_run = header.add_run("ZorvanI ERP  |  Feature Guide  |  Phases 1–5")
header_run.font.name = FONT
header_run.font.size = Pt(8)
header_run.font.color.rgb = RGBColor.from_string(GRAY)
add_page_number(section.footer.paragraphs[0])

lines = SOURCE.read_text(encoding="utf-8").splitlines()
index = 0
first_title = True
pre_user_guide = True
while index < len(lines):
    line = lines[index].rstrip()
    if not line.strip():
        index += 1
        continue
    if line.startswith("|"):
        table_lines = []
        while index < len(lines) and lines[index].startswith("|"):
            table_lines.append(lines[index].rstrip())
            index += 1
        add_markdown_table(doc, table_lines)
        continue
    if line.startswith("# "):
        p = doc.add_paragraph(style="Title" if first_title else "Heading 1")
        add_inline(p, line[2:], base_size=28)
        first_title = False
        index += 1
        continue
    if line.startswith("## "):
        heading = line[3:].strip()
        if heading == "User guide" and pre_user_guide:
            doc.add_page_break()
            pre_user_guide = False
        if heading == "Client presentation outline":
            doc.add_page_break()
        p = doc.add_paragraph(style="Heading 1")
        add_inline(p, heading, base_size=18)
        index += 1
        continue
    if line.startswith("### "):
        p = doc.add_paragraph(style="Heading 2")
        add_inline(p, line[4:], base_size=14)
        index += 1
        continue
    if line.startswith("#### "):
        p = doc.add_paragraph(style="Heading 3")
        add_inline(p, line[5:], base_size=11.5)
        index += 1
        continue
    if line.startswith("- "):
        p = doc.add_paragraph(style="List Bullet")
        add_inline(p, line[2:])
        index += 1
        continue
    if re.match(r"^\d+\.\s", line):
        p = doc.add_paragraph(style="List Number")
        add_inline(p, re.sub(r"^\d+\.\s", "", line))
        index += 1
        continue
    p = doc.add_paragraph()
    p.paragraph_format.widow_control = True
    add_inline(p, line)
    index += 1

OUTPUT.parent.mkdir(parents=True, exist_ok=True)
doc.core_properties.title = "ZorvanI ERP Feature Guide Phases 1–5"
doc.core_properties.subject = "Client user guide and implementation status"
doc.core_properties.author = "ZorvanI ERP"
doc.save(OUTPUT)
print(f"Created {OUTPUT}")
