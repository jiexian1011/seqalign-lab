# -*- coding: utf-8 -*-
"""Build the course paper DOCX following FZU undergraduate thesis formatting rules."""
import io
import os
import re
import shutil

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING, WD_TAB_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAPER_DIR = os.path.join(BASE, "docs", "paper")
OUT_ROOT = r"C:\Users\lenovo\Desktop\生物信息学\102400132_叶宇恒_生物信息学.docx"
OUT_COPY = os.path.join(PAPER_DIR, "102400132_叶宇恒_生物信息学.docx")

SONG = "宋体"
HEI = "黑体"
TNR = "Times New Roman"
MATH = "Cambria Math"


# ---------------------------------------------------------------- primitives

def set_run_font(run, ascii_font=TNR, ea=SONG, size=12, bold=False, color=(0, 0, 0)):
    run.font.name = ascii_font
    run.font.size = Pt(size)
    run.bold = bold
    run.font.italic = False
    run.font.color.rgb = RGBColor(*color)
    rPr = run._element.get_or_add_rPr()
    rFonts = rPr.find(qn("w:rFonts"))
    if rFonts is None:
        rFonts = OxmlElement("w:rFonts")
        rPr.insert(0, rFonts)
    rFonts.set(qn("w:ascii"), ascii_font)
    rFonts.set(qn("w:hAnsi"), ascii_font)
    rFonts.set(qn("w:cs"), ascii_font)
    rFonts.set(qn("w:eastAsia"), ea)


def fmt_para(p, align=WD_ALIGN_PARAGRAPH.JUSTIFY, before=0, after=0, line=20,
             first_line_chars=None, keep_next=False, left_indent=None, hanging=None,
             page_break_before=False):
    pf = p.paragraph_format
    pf.alignment = align
    pf.space_before = Pt(before)
    pf.space_after = Pt(after)
    pf.line_spacing_rule = WD_LINE_SPACING.EXACTLY
    pf.line_spacing = Pt(line)
    pf.keep_with_next = keep_next
    pf.page_break_before = page_break_before
    pPr = p._p.get_or_add_pPr()
    ind = pPr.find(qn("w:ind"))
    if ind is None:
        ind = OxmlElement("w:ind")
        pPr.append(ind)
    if first_line_chars is not None:
        ind.set(qn("w:firstLineChars"), str(first_line_chars))
        ind.set(qn("w:firstLine"), str(int(first_line_chars / 100 * 12 * 20)))
    if left_indent is not None:
        ind.set(qn("w:left"), str(int(left_indent)))
    if hanging is not None:
        ind.set(qn("w:hanging"), str(int(hanging)))
    return p


def add_page_field(paragraph, size=10.5):
    run = paragraph.add_run()
    set_run_font(run, TNR, SONG, size)
    b = OxmlElement("w:fldChar")
    b.set(qn("w:fldCharType"), "begin")
    t = OxmlElement("w:instrText")
    t.set(qn("xml:space"), "preserve")
    t.text = " PAGE "
    e = OxmlElement("w:fldChar")
    e.set(qn("w:fldCharType"), "end")
    run._r.append(b)
    run._r.append(t)
    run._r.append(e)


def set_pg_num_type(section, fmt, start=1):
    sectPr = section._sectPr
    old = sectPr.find(qn("w:pgNumType"))
    if old is not None:
        sectPr.remove(old)
    el = OxmlElement("w:pgNumType")
    el.set(qn("w:fmt"), fmt)
    el.set(qn("w:start"), str(start))
    cols = sectPr.find(qn("w:cols"))
    if cols is not None:
        cols.addprevious(el)
    else:
        sectPr.append(el)


def add_bottom_border(paragraph, sz=6):
    pPr = paragraph._p.get_or_add_pPr()
    pBdr = OxmlElement("w:pBdr")
    bottom = OxmlElement("w:bottom")
    bottom.set(qn("w:val"), "single")
    bottom.set(qn("w:sz"), str(sz))
    bottom.set(qn("w:space"), "1")
    bottom.set(qn("w:color"), "000000")
    pBdr.append(bottom)
    pPr.append(pBdr)


def set_table_three_line(table, header_rows=1):
    tbl = table._tbl
    tblPr = tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for edge, sz, val in (("top", 12, "single"), ("left", 0, "nil"), ("bottom", 12, "single"),
                          ("right", 0, "nil"), ("insideH", 0, "nil"), ("insideV", 0, "nil")):
        el = OxmlElement("w:" + edge)
        el.set(qn("w:val"), val)
        el.set(qn("w:sz"), str(sz))
        el.set(qn("w:space"), "0")
        el.set(qn("w:color"), "000000")
        borders.append(el)
    anchor = tblPr.find(qn("w:tblLayout"))
    if anchor is None:
        anchor = tblPr.find(qn("w:tblLook"))
    if anchor is not None:
        anchor.addprevious(borders)
    else:
        tblPr.append(borders)
    # header row bottom border
    for row in table.rows[:header_rows]:
        for cell in row.cells:
            tcPr = cell._tc.get_or_add_tcPr()
            tcB = OxmlElement("w:tcBorders")
            bottom = OxmlElement("w:bottom")
            bottom.set(qn("w:val"), "single")
            bottom.set(qn("w:sz"), "8")
            bottom.set(qn("w:space"), "0")
            bottom.set(qn("w:color"), "000000")
            tcB.append(bottom)
            tcPr.append(tcB)
    # repeat header row
    trPr = table.rows[0]._tr.get_or_add_trPr()
    hdr = OxmlElement("w:tblHeader")
    hdr.set(qn("w:val"), "true")
    trPr.append(hdr)


def cell_text(cell, text, bold=False, size=9):
    cell.text = ""
    p = cell.paragraphs[0]
    fmt_para(p, align=WD_ALIGN_PARAGRAPH.CENTER, line=14, first_line_chars=None)
    r = p.add_run(text)
    set_run_font(r, TNR, SONG, size, bold=bold)


INLINE_RE = re.compile(r"(\*\*[^*]+\*\*|\[\d+(?:[,\-]\d+)*\]|_\{[^}]+\}|_[A-Za-z]+|\^\{[^}]+\}|\^[A-Za-z0-9]+)")


def add_inline(paragraph, text, size=12, ea=SONG, ascii_font=TNR, bold_all=False):
    for part in INLINE_RE.split(text):
        if not part:
            continue
        if part.startswith("**") and part.endswith("**"):
            r = paragraph.add_run(part[2:-2])
            set_run_font(r, ascii_font, ea, size, bold=True)
        elif re.fullmatch(r"\[\d+(?:[,\-]\d+)*\]", part):
            r = paragraph.add_run(part)
            set_run_font(r, TNR, ea, size, bold=bold_all)
            r.font.superscript = True
        elif part.startswith("_{") or part.startswith("^"):
            if part.startswith("_{"):
                core = part[2:-1]
                r = paragraph.add_run(core)
                set_run_font(r, ascii_font, ea, size, bold=bold_all)
                r.font.subscript = True
            else:
                core = part[2:-1] if part.startswith("^{") else part[1:]
                r = paragraph.add_run(core)
                set_run_font(r, ascii_font, ea, size, bold=bold_all)
                r.font.superscript = True
        elif part.startswith("_"):
            r = paragraph.add_run(part[1:])
            set_run_font(r, ascii_font, ea, size, bold=bold_all)
            r.font.subscript = True
        else:
            r = paragraph.add_run(part)
            set_run_font(r, ascii_font, ea, size, bold=bold_all)


# ---------------------------------------------------------------- styles

def configure_styles(doc):
    normal = doc.styles["Normal"]
    normal.font.name = TNR
    normal.font.size = Pt(12)
    rPr = normal.element.get_or_add_rPr()
    rFonts = rPr.find(qn("w:rFonts"))
    if rFonts is None:
        rFonts = OxmlElement("w:rFonts")
        rPr.insert(0, rFonts)
    rFonts.set(qn("w:ascii"), TNR)
    rFonts.set(qn("w:hAnsi"), TNR)
    rFonts.set(qn("w:eastAsia"), SONG)
    rFonts.set(qn("w:cs"), TNR)
    pf = normal.paragraph_format
    pf.line_spacing_rule = WD_LINE_SPACING.EXACTLY
    pf.line_spacing = Pt(20)
    pf.space_before = Pt(0)
    pf.space_after = Pt(0)
    pf.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    pPr = normal.element.get_or_add_pPr()
    ind = pPr.find(qn("w:ind"))
    if ind is None:
        ind = OxmlElement("w:ind")
        pPr.append(ind)
    ind.set(qn("w:firstLineChars"), "200")
    ind.set(qn("w:firstLine"), "480")

    specs = {"Heading 1": (18, WD_ALIGN_PARAGRAPH.CENTER, 12, 6),
             "Heading 2": (16, WD_ALIGN_PARAGRAPH.LEFT, 6, 3),
             "Heading 3": (15, WD_ALIGN_PARAGRAPH.LEFT, 6, 3),
             "Heading 4": (12, WD_ALIGN_PARAGRAPH.LEFT, 0, 0)}
    for name, (size, align, before, after) in specs.items():
        st = doc.styles[name]
        st.font.name = TNR
        st.font.size = Pt(size)
        st.font.bold = False
        st.font.italic = False
        st.font.color.rgb = RGBColor(0, 0, 0)
        r = st.element.get_or_add_rPr()
        rf = r.find(qn("w:rFonts"))
        if rf is None:
            rf = OxmlElement("w:rFonts")
            r.insert(0, rf)
        rf.set(qn("w:ascii"), TNR)
        rf.set(qn("w:hAnsi"), TNR)
        rf.set(qn("w:eastAsia"), HEI)
        rf.set(qn("w:cs"), TNR)
        pf = st.paragraph_format
        pf.alignment = align
        pf.space_before = Pt(before)
        pf.space_after = Pt(after)
        pf.line_spacing_rule = WD_LINE_SPACING.EXACTLY
        pf.line_spacing = Pt(20)
        pf.keep_with_next = True
        pf.page_break_before = False
        pp = st.element.get_or_add_pPr()
        i2 = pp.find(qn("w:ind"))
        if i2 is None:
            i2 = OxmlElement("w:ind")
            pp.append(i2)
        i2.set(qn("w:firstLineChars"), "0")
        i2.set(qn("w:firstLine"), "0")


# ---------------------------------------------------------------- sections

def setup_page(section):
    section.page_width = Cm(21.0)
    section.page_height = Cm(29.7)
    section.top_margin = Cm(2.5)
    section.bottom_margin = Cm(2.0)
    section.left_margin = Cm(2.5)
    section.right_margin = Cm(2.0)
    section.header_distance = Cm(1.5)
    section.footer_distance = Cm(1.2)


def set_running_header(section, text):
    section.header.is_linked_to_previous = False
    hp = section.header.paragraphs[0]
    hp.text = ""
    fmt_para(hp, align=WD_ALIGN_PARAGRAPH.CENTER, line=14, first_line_chars=0)
    r = hp.add_run(text)
    set_run_font(r, TNR, SONG, 10.5)
    add_bottom_border(hp, 6)


def set_page_footer(section, start=None, fmt="decimal"):
    section.footer.is_linked_to_previous = False
    fp = section.footer.paragraphs[0]
    fp.text = ""
    fmt_para(fp, align=WD_ALIGN_PARAGRAPH.CENTER, line=14, first_line_chars=0)
    add_page_field(fp, 10.5)
    if start is not None:
        set_pg_num_type(section, fmt, start)


def clear_hf(section):
    section.header.is_linked_to_previous = False
    section.footer.is_linked_to_previous = False
    for p in (section.header.paragraphs[0], section.footer.paragraphs[0]):
        p.text = ""
        fmt_para(p, align=WD_ALIGN_PARAGRAPH.CENTER, line=14, first_line_chars=0)


# ---------------------------------------------------------------- cover

def build_cover(doc):
    def blank(n=1, size=12):
        for _ in range(n):
            p = doc.add_paragraph()
            fmt_para(p, align=WD_ALIGN_PARAGRAPH.CENTER, line=size + 8)
            r = p.add_run("")
            set_run_font(r, TNR, SONG, size)

    blank(2, 14)
    p = doc.add_paragraph()
    fmt_para(p, align=WD_ALIGN_PARAGRAPH.CENTER, line=46)
    r = p.add_run("福 州 大 学")
    set_run_font(r, TNR, HEI, 36, bold=False)

    p = doc.add_paragraph()
    fmt_para(p, align=WD_ALIGN_PARAGRAPH.CENTER, line=40, before=6)
    r = p.add_run("本 科 课 程 论 文")
    set_run_font(r, TNR, HEI, 26, bold=False)

    blank(2, 14)

    for line in ("面向生物信息学教学的交互式", "双序列比对算法可视化平台的设计与实现"):
        p = doc.add_paragraph()
        fmt_para(p, align=WD_ALIGN_PARAGRAPH.CENTER, line=34, before=2)
        r = p.add_run(line)
        set_run_font(r, TNR, HEI, 22)

    blank(4, 14)

    fields = [
        ("学　　院", "计算机与大数据学院"),
        ("专　　业", "软件工程"),
        ("学　　号", "102400132"),
        ("姓　　名", "叶宇恒"),
        ("课程名称", "生物信息学"),
        ("指导教师", "＿＿＿＿＿＿"),
        ("完成日期", "2026 年 12 月"),
    ]
    for label, value in fields:
        p = doc.add_paragraph()
        fmt_para(p, align=WD_ALIGN_PARAGRAPH.LEFT, line=30, first_line_chars=0)
        p.paragraph_format.left_indent = Cm(4.3)
        r1 = p.add_run(label + "：")
        set_run_font(r1, TNR, HEI, 14)
        r2 = p.add_run(value)
        set_run_font(r2, TNR, SONG, 14)
        if label == "指导教师":
            r2.underline = True


# ---------------------------------------------------------------- front matter

def read_sections(path):
    raw = io.open(path, encoding="utf-8").read()
    out = {}
    key = None
    buf = []
    for line in raw.splitlines():
        m = re.match(r"^\[(ABSTRACT-CN|KEYWORDS-CN|ABSTRACT-EN|KEYWORDS-EN|REFS|ACK)\]\s*(.*)$", line.strip())
        if m:
            if key:
                out[key] = buf
            key = m.group(1)
            buf = [m.group(2)] if m.group(2) else []
        else:
            buf.append(line)
    if key:
        out[key] = buf
    return out


def build_abstract_cn(doc, fm):
    p = doc.add_paragraph()
    fmt_para(p, align=WD_ALIGN_PARAGRAPH.CENTER, line=28, before=6, after=12)
    r = p.add_run("摘    要")
    set_run_font(r, TNR, HEI, 15)

    for line in [l.strip() for l in fm["ABSTRACT-CN"] if l.strip()]:
        p = doc.add_paragraph()
        fmt_para(p, first_line_chars=200)
        add_inline(p, line, size=12)

    p = doc.add_paragraph()
    fmt_para(p, before=12, first_line_chars=200)
    r = p.add_run("关键词：")
    set_run_font(r, TNR, HEI, 12)
    kw = [l.strip() for l in fm["KEYWORDS-CN"] if l.strip()][0]
    r2 = p.add_run(kw)
    set_run_font(r2, TNR, SONG, 12)


def build_abstract_en(doc, fm):
    p = doc.add_paragraph()
    fmt_para(p, align=WD_ALIGN_PARAGRAPH.CENTER, line=28, before=6, after=12)
    r = p.add_run("Abstract")
    set_run_font(r, TNR, TNR, 16, bold=True)

    for line in [l.strip() for l in fm["ABSTRACT-EN"] if l.strip()]:
        p = doc.add_paragraph()
        fmt_para(p, first_line_chars=200)
        add_inline(p, line, size=12, ea=TNR, ascii_font=TNR)

    p = doc.add_paragraph()
    fmt_para(p, before=12, first_line_chars=200)
    r = p.add_run("Key words: ")
    set_run_font(r, TNR, TNR, 12, bold=True)
    kw = [l.strip() for l in fm["KEYWORDS-EN"] if l.strip()][0]
    r2 = p.add_run(kw)
    set_run_font(r2, TNR, TNR, 12)


def build_toc(doc):
    p = doc.add_paragraph()
    fmt_para(p, align=WD_ALIGN_PARAGRAPH.CENTER, line=28, before=6, after=12)
    r = p.add_run("目    录")
    set_run_font(r, TNR, HEI, 15)

    p = doc.add_paragraph()
    fmt_para(p, line=20)
    run = p.add_run()
    set_run_font(run, TNR, SONG, 12)
    b = OxmlElement("w:fldChar")
    b.set(qn("w:fldCharType"), "begin")
    t = OxmlElement("w:instrText")
    t.set(qn("xml:space"), "preserve")
    t.text = ' TOC \\o "1-3" \\h \\z \\u '
    sep = OxmlElement("w:fldChar")
    sep.set(qn("w:fldCharType"), "separate")
    run._r.append(b)
    run._r.append(t)
    run._r.append(sep)

    r2 = p.add_run("（目录将在打开文档时自动更新；若未更新，请全选后按 F9 手动更新域。）")
    set_run_font(r2, TNR, SONG, 10.5)

    r3 = p.add_run()
    set_run_font(r3, TNR, SONG, 12)
    e = OxmlElement("w:fldChar")
    e.set(qn("w:fldCharType"), "end")
    r3._r.append(e)


# ---------------------------------------------------------------- body

TABLE_WIDTHS = [
    [3.6, 5.2, 7.6],                                   # 表 3-1
    [3.4, 3.4, 3.4, 6.2],                              # 表 4-1
    [1.9, 2.1, 2.2, 2.2, 1.8, 2.8, 1.7, 1.7],          # 表 5-1
    [1.4, 2.0, 1.6, 1.9, 2.7, 3.4, 3.4],               # 表 5-2
    [1.5, 2.1, 1.8, 2.0, 1.9, 1.7, 1.6, 1.5, 2.1],     # 表 5-3
    [2.2, 2.3, 2.6, 2.2, 2.4, 2.3, 2.4],               # 表 5-4
    [4.0, 3.4, 1.9, 1.9, 2.0, 1.5, 1.7],               # 表 5-5
]
TABLE_FONT = [9, 9, 8, 8, 8, 8, 8]


def set_table_cell_margins(table, left=60, right=60):
    tblPr = table._tbl.tblPr
    mar = OxmlElement("w:tblCellMar")
    for side, val in (("left", left), ("right", right), ("top", 20), ("bottom", 20)):
        el = OxmlElement("w:" + side)
        el.set(qn("w:w"), str(val))
        el.set(qn("w:type"), "dxa")
        mar.append(el)
    anchor = tblPr.find(qn("w:tblLook"))
    if anchor is not None:
        anchor.addprevious(mar)
    else:
        tblPr.append(mar)


def add_table(doc, rows, widths=None, font_size=9):
    ncol = len(rows[0])
    table = doc.add_table(rows=0, cols=ncol)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    set_table_cell_margins(table)
    if widths and len(widths) == ncol:
        for ci, w in enumerate(widths):
            table.columns[ci].width = Cm(w)
    for ri, row in enumerate(rows):
        cells = table.add_row().cells
        trPr = table.rows[ri]._tr.get_or_add_trPr()
        cant = OxmlElement("w:cantSplit")
        cant.set(qn("w:val"), "true")
        trPr.append(cant)
        for ci in range(ncol):
            txt = row[ci] if ci < len(row) else ""
            cell_text(cells[ci], txt, bold=(ri == 0), size=font_size)
            cells[ci].vertical_alignment = 1  # center
            if widths and len(widths) == ncol:
                cells[ci].width = Cm(widths[ci])
            if ri < len(rows) - 1:
                cells[ci].paragraphs[0].paragraph_format.keep_with_next = True
    set_table_three_line(table, header_rows=1)
    return table


def add_figure(doc, path, caption):
    p = doc.add_paragraph()
    fmt_para(p, align=WD_ALIGN_PARAGRAPH.CENTER, before=6, after=2, line=1, keep_next=True)
    p.paragraph_format.line_spacing_rule = WD_LINE_SPACING.SINGLE
    run = p.add_run()
    run.add_picture(path, width=Cm(15.2))

    cp = doc.add_paragraph()
    fmt_para(cp, align=WD_ALIGN_PARAGRAPH.CENTER, before=0, after=8, line=16)
    r = cp.add_run(caption)
    set_run_font(r, TNR, SONG, 10.5)


MATH_RE = re.compile(r"(_\{[^}]+\}|\^\{[^}]+\})")


def add_math(paragraph, text, size=12):
    for part in MATH_RE.split(text):
        if not part:
            continue
        if part.startswith("_{"):
            r = paragraph.add_run(part[2:-1])
            set_run_font(r, MATH, SONG, size)
            r.font.subscript = True
        elif part.startswith("^{"):
            r = paragraph.add_run(part[2:-1])
            set_run_font(r, MATH, SONG, size)
            r.font.superscript = True
        else:
            r = paragraph.add_run(part)
            set_run_font(r, MATH, SONG, size)


def add_equation(doc, tag, expr):
    p = doc.add_paragraph()
    fmt_para(p, align=WD_ALIGN_PARAGRAPH.LEFT, before=3, after=3, line=20, first_line_chars=0)
    p.paragraph_format.tab_stops.add_tab_stop(Cm(8.25), WD_TAB_ALIGNMENT.CENTER)
    p.paragraph_format.tab_stops.add_tab_stop(Cm(16.4), WD_TAB_ALIGNMENT.RIGHT)
    r0 = p.add_run("\t")
    set_run_font(r0, MATH, SONG, 12)
    add_math(p, expr)
    r2 = p.add_run("\t（" + tag + "）")
    set_run_font(r2, TNR, SONG, 12)


def parse_body_blocks(text):
    blocks = []
    cur = []
    for raw in text.splitlines():
        line = raw.rstrip()
        if not line.strip():
            if cur:
                blocks.append(("P", "\n".join(cur)))
                cur = []
            continue
        if line.startswith("[TCAP]") or line.startswith("[FIG]") or line.startswith("[TABLE]") or line.startswith("[EQ:") or line.startswith("#") or line.startswith("|"):
            if cur:
                blocks.append(("P", "\n".join(cur)))
                cur = []
            blocks.append(("RAW", line))
        else:
            cur.append(line)
    if cur:
        blocks.append(("P", "\n".join(cur)))
    return blocks


def build_body(doc, body_text):
    blocks = parse_body_blocks(body_text)
    first_h1 = True
    table_counter = 0
    i = 0
    n = len(blocks)
    while i < n:
        kind, val = blocks[i]
        if kind == "P":
            text = val.replace("\n", "")
            p = doc.add_paragraph()
            fmt_para(p, first_line_chars=200)
            add_inline(p, text, size=12)
            i += 1
            continue

        line = val
        if line.startswith("# "):
            level, title = 1, line[2:].strip()
        elif line.startswith("## "):
            level, title = 2, line[3:].strip()
        elif line.startswith("### "):
            level, title = 3, line[4:].strip()
        elif line.startswith("#### "):
            level, title = 4, line[5:].strip()
        else:
            level, title = 0, None

        if level:
            p = doc.add_paragraph(style="Heading %d" % level)
            if level == 1:
                if first_h1:
                    first_h1 = False
                else:
                    p.paragraph_format.page_break_before = True
            r = p.add_run(title)
            set_run_font(r, TNR, HEI, {1: 18, 2: 16, 3: 15, 4: 12}[level])
            i += 1
            continue

        if line.startswith("[TCAP]"):
            cap = line[6:].strip()
            cp = doc.add_paragraph()
            fmt_para(cp, align=WD_ALIGN_PARAGRAPH.CENTER, before=8, after=3, line=16, keep_next=True)
            r = cp.add_run(cap)
            set_run_font(r, TNR, SONG, 10.5)
            i += 1
            continue

        if line.startswith("[TABLE]"):
            i += 1
            rows = []
            while i < n and blocks[i][0] == "RAW" and blocks[i][1].startswith("|"):
                cells = [c.strip() for c in blocks[i][1].strip().strip("|").split("|")]
                rows.append(cells)
                i += 1
            if rows:
                widths = TABLE_WIDTHS[table_counter] if table_counter < len(TABLE_WIDTHS) else None
                fs = TABLE_FONT[table_counter] if table_counter < len(TABLE_FONT) else 9
                table_counter += 1
                add_table(doc, rows, widths, fs)
                sp = doc.add_paragraph()
                fmt_para(sp, line=8, first_line_chars=0)
                r = sp.add_run("")
                set_run_font(r, TNR, SONG, 6)
            continue

        if line.startswith("[FIG]"):
            payload = line[5:].strip()
            rel, caption = [x.strip() for x in payload.split("|", 1)]
            path = os.path.join(PAPER_DIR, rel)
            add_figure(doc, path, caption)
            i += 1
            continue

        if line.startswith("[EQ:"):
            m = re.match(r"\[EQ:([^\]]+)\]\s*(.*)$", line)
            tag, expr = m.group(1), m.group(2)
            add_equation(doc, tag, expr)
            i += 1
            continue

        i += 1


def build_refs(doc, lines):
    p = doc.add_paragraph(style="Heading 1")
    p.paragraph_format.page_break_before = True
    r = p.add_run("参考文献")
    set_run_font(r, TNR, HEI, 18)

    for raw in lines:
        line = raw.strip()
        if not line:
            continue
        p = doc.add_paragraph()
        fmt_para(p, align=WD_ALIGN_PARAGRAPH.LEFT, before=0, after=0, line=18, first_line_chars=0)
        p.paragraph_format.left_indent = Cm(0.85)
        p.paragraph_format.first_line_indent = Cm(-0.85)
        add_inline(p, line, size=10.5)


def build_ack(doc, lines):
    p = doc.add_paragraph(style="Heading 1")
    p.paragraph_format.page_break_before = True
    r = p.add_run("致    谢")
    set_run_font(r, TNR, HEI, 18)

    for raw in lines:
        line = raw.strip()
        if not line:
            continue
        p = doc.add_paragraph()
        fmt_para(p, first_line_chars=200)
        add_inline(p, line, size=12)


# ---------------------------------------------------------------- main

def main():
    doc = Document()
    configure_styles(doc)

    sec0 = doc.sections[0]
    setup_page(sec0)
    clear_hf(sec0)

    build_cover(doc)

    # ---- section 2: abstracts + toc
    sec1 = doc.add_section(WD_SECTION.NEW_PAGE)
    setup_page(sec1)
    set_running_header(sec1, "福州大学本科课程论文（生物信息学）")
    set_page_footer(sec1, start=1, fmt="lowerRoman")

    fm = read_sections(os.path.join(PAPER_DIR, "frontmatter.md"))
    build_abstract_cn(doc, fm)
    doc.add_page_break()
    build_abstract_en(doc, fm)
    doc.add_page_break()
    build_toc(doc)

    # ---- section 3: body
    sec2 = doc.add_section(WD_SECTION.NEW_PAGE)
    setup_page(sec2)
    set_running_header(sec2, "福州大学本科课程论文（生物信息学）")
    set_page_footer(sec2, start=1, fmt="decimal")

    body = io.open(os.path.join(PAPER_DIR, "paper.md"), encoding="utf-8").read()
    build_body(doc, body)

    bm = read_sections(os.path.join(PAPER_DIR, "backmatter.md"))
    build_refs(doc, bm["REFS"])
    build_ack(doc, bm["ACK"])

    # update fields on open
    settings = doc.settings.element
    uf = OxmlElement("w:updateFields")
    uf.set(qn("w:val"), "true")
    settings.append(uf)

    cp = doc.core_properties
    cp.title = "面向生物信息学教学的交互式双序列比对算法可视化平台的设计与实现"
    cp.author = "叶宇恒"
    cp.subject = "生物信息学课程论文"
    cp.keywords = "双序列比对; 动态规划; 仿射空位罚分; 种子链化; 可视化"

    doc.save(OUT_ROOT)
    shutil.copyfile(OUT_ROOT, OUT_COPY)
    print("saved", OUT_ROOT)


if __name__ == "__main__":
    main()
