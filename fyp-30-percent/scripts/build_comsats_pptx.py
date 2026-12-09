#!/usr/bin/env python3
"""
Builds COMSATS_Persyst_30Percent_Presentation.pptx preserving 100% of the official
COMSATS FYP_30_Presentation_Template.pptx slide masters, layouts, theme colors,
fonts, rounded cards, tables, and geometry — upgraded with:
  - Best-in-class 3x vector-rendered UML 2.5, ERD, Architecture, Gantt & UI Mockups
  - Two-column executive layout (crisp diagram left + COMSATS explanation card right)
  - Fixed Agenda Slide 2 font uniformity, fixed FR/NFR Row-1 italic/gray bug,
    fixed Mock-Up title/subtitle clearance, aligned FR-01..FR-12 & NFR-01..NFR-10
    1-to-1 with the LaTeX report, and consistent Dr. Farman Ullah supervisor metadata.
"""

import copy
import os
from lxml import etree
from PIL import Image as PILImage
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Inches, Pt

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
FIG_DIR = os.path.join(BASE_DIR, 'figures')
PPTX_FIG_DIR = os.path.join(FIG_DIR, 'pptx')
OUT_PPTX = os.path.join(BASE_DIR, 'COMSATS_Persyst_30Percent_Presentation.pptx')

NAVY_RGB = RGBColor(0x1F, 0x38, 0x64)
DARK_RGB = RGBColor(0x1A, 0x1A, 0x1A)
MUTED_RGB = RGBColor(0x59, 0x59, 0x59)
CARD_BG_RGB = RGBColor(0xF2, 0xF2, 0xF2)
CARD_BORDER_RGB = RGBColor(0xD9, 0xD9, 0xD9)


def remove_shape(shape):
    el = shape._element
    el.getparent().remove(el)


def find_shape(slide, name):
    for sh in slide.shapes:
        if sh.name == name:
            return sh
    return None


def set_paragraphs(shape, lines, font_pt=None):
    """Replace text paragraphs while preserving the template's exact font, size, color, and bullet formatting."""
    tf = shape.text_frame
    tf.word_wrap = True
    p0 = tf.paragraphs[0]._p
    p0_pPr = copy.deepcopy(p0.find(qn('a:pPr')))
    first_r = p0.find(qn('a:r'))
    r0_rPr = copy.deepcopy(first_r.find(qn('a:rPr'))) if first_r is not None else None
    if font_pt is not None:
        if r0_rPr is None:
            r0_rPr = p0.makeelement(qn('a:rPr'))
        r0_rPr.set('sz', str(int(font_pt * 100)))

    for p in list(tf._txBody.findall(qn('a:p')))[1:]:
        tf._txBody.remove(p)

    for idx, line in enumerate(lines):
        if idx == 0:
            p_el = tf.paragraphs[0]._p
            for child in list(p_el):
                if child.tag in (qn('a:r'), qn('a:fld'), qn('a:br'), qn('a:endParaRPr')):
                    p_el.remove(child)
        else:
            p_el = copy.deepcopy(p0)
            for child in list(p_el):
                if child.tag != qn('a:pPr'):
                    p_el.remove(child)
            tf._txBody.append(p_el)

        if p0_pPr is not None and p_el.find(qn('a:pPr')) is None:
            p_el.insert(0, copy.deepcopy(p0_pPr))

        r_el = p_el.makeelement(qn('a:r'))
        if r0_rPr is not None:
            r_el.append(copy.deepcopy(r0_rPr))
        t_el = r_el.makeelement(qn('a:t'))
        t_el.text = line
        r_el.append(t_el)
        p_el.append(r_el)


def set_single_text(shape, text, font_pt=None):
    set_paragraphs(shape, [text], font_pt=font_pt)


def remove_guidelines(slide):
    for sh in list(slide.shapes):
        if sh.name == 'Guideline':
            remove_shape(sh)


def set_cell_text_clean(cell, text, font_pt=13.5, bold=False):
    """Write crisp upright dark text into any table cell (fixes template Row-1 gray-italic bug!)."""
    tf = cell.text_frame
    tf.word_wrap = True
    cell.vertical_anchor = MSO_ANCHOR.MIDDLE

    # Clear extra paragraphs
    for p in list(tf._txBody.findall(qn('a:p')))[1:]:
        tf._txBody.remove(p)
    p0 = tf.paragraphs[0]._p
    for child in list(p0):
        if child.tag in (qn('a:r'), qn('a:fld'), qn('a:br'), qn('a:endParaRPr')):
            p0.remove(child)

    r_el = p0.makeelement(qn('a:r'))
    rPr = r_el.makeelement(qn('a:rPr'))
    rPr.set('lang', 'en-US')
    rPr.set('sz', str(int(font_pt * 100)))
    rPr.set('i', '0')
    if bold:
        rPr.set('b', '1')
    solid = rPr.makeelement(qn('a:solidFill'))
    sclr = solid.makeelement(qn('a:schemeClr'))
    sclr.set('val', 'tx1')
    solid.append(sclr)
    rPr.append(solid)
    for tag in ('a:latin', 'a:ea', 'a:cs'):
        f_el = rPr.makeelement(qn(tag))
        f_el.set('typeface', 'Times New Roman')
        rPr.append(f_el)
    r_el.append(rPr)

    t_el = r_el.makeelement(qn('a:t'))
    t_el.text = text
    r_el.append(t_el)
    p0.append(r_el)


def fill_table_slide(slide, label_text, rows_data):
    """Populate a template FR/NFR table slide with uniform clean upright formatting across ALL rows."""
    remove_guidelines(slide)
    lbl = find_shape(slide, 'Slide label')
    if lbl is not None:
        set_single_text(lbl, label_text)

    tbl_shape = next(sh for sh in slide.shapes if sh.has_table)
    tbl = tbl_shape.table
    tbl_el = tbl._tbl
    tr_list = tbl_el.findall(qn('a:tr'))

    needed = 1 + len(rows_data)
    while len(tr_list) < needed:
        new_tr = copy.deepcopy(tr_list[-1])
        tbl_el.append(new_tr)
        tr_list = tbl_el.findall(qn('a:tr'))
    while len(tr_list) > needed:
        tbl_el.remove(tr_list[-1])
        tr_list = tbl_el.findall(qn('a:tr'))

    for r_idx, row_vals in enumerate(rows_data, start=1):
        for c_idx, val in enumerate(row_vals):
            set_cell_text_clean(tbl.cell(r_idx, c_idx), val, font_pt=13.5, bold=(c_idx == 0))


def add_explanation_card(slide, left_in, top_in, width_in, height_in, card_title, bullets, font_pt=15.5):
    """Add a sleek COMSATS-themed explanation panel card (exact match to COMSATS sample slides)."""
    # Card background shape using exact COMSATS theme colors (bg2 fill + accent4 1pt border)
    card = slide.shapes.add_shape(
        MSO_SHAPE.RECTANGLE, Inches(left_in), Inches(top_in), Inches(width_in), Inches(height_in)
    )
    card.name = 'Panel card'
    card.fill.solid()
    card.fill.fore_color.rgb = CARD_BG_RGB
    card.line.color.rgb = CARD_BORDER_RGB
    card.line.width = Pt(1.0)

    # Top accent bar (Navy COMSATS bar matching the theme)
    bar = slide.shapes.add_shape(
        MSO_SHAPE.RECTANGLE, Inches(left_in), Inches(top_in), Inches(width_in), Inches(0.06)
    )
    bar.name = 'Panel accent'
    bar.fill.solid()
    bar.fill.fore_color.rgb = NAVY_RGB
    bar.line.fill.background()

    # Title textbox
    tb_title = slide.shapes.add_textbox(
        Inches(left_in + 0.22), Inches(top_in + 0.18), Inches(width_in - 0.44), Inches(0.46)
    )
    tb_title.name = 'Panel title'
    tf_t = tb_title.text_frame
    tf_t.word_wrap = True
    tf_t.margin_left = tf_t.margin_right = tf_t.margin_top = tf_t.margin_bottom = 0
    p_t = tf_t.paragraphs[0]
    r_t = p_t.add_run()
    r_t.text = card_title
    r_t.font.name = 'Times New Roman'
    r_t.font.size = Pt(18.5)
    r_t.font.bold = True
    r_t.font.color.rgb = NAVY_RGB

    # Bullets textbox with clean hanging indents
    tb_body = slide.shapes.add_textbox(
        Inches(left_in + 0.22), Inches(top_in + 0.72), Inches(width_in - 0.44), Inches(height_in - 0.90)
    )
    tb_body.name = 'Panel text'
    tf_b = tb_body.text_frame
    tf_b.word_wrap = True
    tf_b.margin_left = tf_b.margin_right = tf_b.margin_top = tf_b.margin_bottom = 0

    for idx, b_text in enumerate(bullets):
        p = tf_b.paragraphs[0] if idx == 0 else tf_b.add_paragraph()
        p_el = p._p
        pPr = p_el.find(qn('a:pPr'))
        if pPr is None:
            pPr = p_el.makeelement(qn('a:pPr'))
            p_el.insert(0, pPr)
        pPr.set('marL', '260000')
        pPr.set('indent', '-260000')
        spcAft = pPr.makeelement(qn('a:spcAft'))
        spcPts = spcAft.makeelement(qn('a:spcPts'))
        spcPts.set('val', '750')
        spcAft.append(spcPts)
        pPr.append(spcAft)
        buSz = pPr.makeelement(qn('a:buSzPct'))
        buSz.set('val', '100000')
        pPr.append(buSz)
        buChar = pPr.makeelement(qn('a:buChar'))
        buChar.set('char', '\u2022')
        pPr.append(buChar)

        # Support optional bold lead-in separated by '::'
        if '::' in b_text:
            lead, rest = b_text.split('::', 1)
            for txt_part, is_bold in [(lead + ':', True), (rest, False)]:
                r = p.add_run()
                r.text = txt_part
                r.font.name = 'Times New Roman'
                r.font.size = Pt(font_pt)
                r.font.bold = is_bold
                r.font.color.rgb = NAVY_RGB if is_bold else DARK_RGB
        else:
            r = p.add_run()
            r.text = b_text
            r.font.name = 'Times New Roman'
            r.font.size = Pt(font_pt)
            r.font.color.rgb = DARK_RGB


def clear_diagram_slide_content(slide):
    """Remove any old images, placeholders, caption textboxes, or prior panel cards while keeping header/logo/footer."""
    keep_names = {'Text 0', 'Model category', 'Slide Number Placeholder 0', 'Slide label'}
    R_EMBED = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed'
    ASVG_BLIP = '{http://schemas.microsoft.com/office/drawing/2016/SVG/main}svgBlip'
    for sh in list(slide.shapes):
        if sh.name in keep_names:
            continue
        if sh.shape_type == 13 or sh.name in (
            'Diagram area', 'Text 3', 'Guideline', 'Gantt chart',
            'Panel card', 'Panel accent', 'Panel title', 'Panel text',
        ):
            # Drop old image / SVG relationships cleanly so no orphan media piles up across rebuilds
            if sh.shape_type == 13:
                for tag in (qn('a:blip'), ASVG_BLIP):
                    for el in sh._element.findall('.//' + tag):
                        rid = el.get(R_EMBED)
                        if rid and rid in slide.part.rels:
                            slide.part.drop_rel(rid)
            remove_shape(sh)
        elif sh.has_text_frame and sh.top.inches > 6.0 and sh.left.inches < 11.0:
            # Remove old bottom footnote captions added previously
            remove_shape(sh)


def add_vector_picture(slide, png_path, svg_path, left, top, width, height):
    """Embed a native OOXML pure-vector SVG (<asvg:svgBlip>) paired with a crisp 4x PNG fallback."""
    from pptx.opc.constants import RELATIONSHIP_TYPE as RT
    from pptx.opc.package import Part
    from pptx.opc.packuri import PackURI

    pic = slide.shapes.add_picture(png_path, left, top, width=width, height=height)
    if svg_path and os.path.exists(svg_path):
        with open(svg_path, 'rb') as f:
            svg_bytes = f.read()

        pkg = slide.part.package
        existing = {str(p.partname) for p in pkg.iter_parts()}
        idx = 1
        while f'/ppt/media/diagram_vec_{idx}.svg' in existing:
            idx += 1
        partname = PackURI(f'/ppt/media/diagram_vec_{idx}.svg')
        svg_part = Part(partname, 'image/svg+xml', pkg, svg_bytes)
        rId_svg = slide.part.relate_to(svg_part, RT.IMAGE)

        blip = pic._element.find('.//' + qn('a:blip'))
        extLst = blip.find(qn('a:extLst'))
        if extLst is None:
            extLst = etree.SubElement(blip, qn('a:extLst'))
        ext = etree.SubElement(extLst, qn('a:ext'))
        ext.set('uri', '{96DAC541-7B7A-43D3-8B79-37D633B846F1}')
        ASVG_NS = 'http://schemas.microsoft.com/office/drawing/2016/SVG/main'
        R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
        svg_blip = etree.SubElement(ext, f'{{{ASVG_NS}}}svgBlip', nsmap={'asvg': ASVG_NS})
        svg_blip.set(f'{{{R_NS}}}embed', rId_svg)
    return pic


def place_diagram_with_card(
    slide, img_filename, card_title, bullets,
    title_override=None, title_pt=None, category_override=None,
    card_w_in=3.92, font_pt=14.0
):
    """Place a large razor-sharp vector diagram on the left (~8.6") and a sleek explanation card on the right."""
    if title_override:
        t0 = find_shape(slide, 'Text 0')
        if t0 is not None:
            set_single_text(t0, title_override, font_pt=title_pt)
    if category_override:
        mc = find_shape(slide, 'Model category')
        if mc is not None:
            set_single_text(mc, category_override)

    clear_diagram_slide_content(slide)

    # Maximized Left Diagram Zone: x=0.28..~8.88, y=1.18..6.92 (5.74" tall!)
    gap_in = 0.22
    left_margin = 0.28
    right_margin = 0.34
    card_left = 13.333 - right_margin - card_w_in
    box_left = Inches(left_margin)
    box_top = Inches(1.18)
    box_w = Inches(card_left - gap_in - left_margin)
    box_h = Inches(5.74)

    stem = os.path.splitext(img_filename)[0]
    png_path = os.path.join(PPTX_FIG_DIR, f'{stem}.png')
    svg_path = os.path.join(PPTX_FIG_DIR, f'{stem}.svg')
    if not os.path.exists(png_path):
        png_path = os.path.join(FIG_DIR, img_filename)
        svg_path = None

    with PILImage.open(png_path) as im:
        iw, ih = im.size

    scale = min(box_w / iw, box_h / ih)
    final_w = int(iw * scale)
    final_h = int(ih * scale)
    left = int(box_left + (box_w - final_w) / 2)
    top = int(box_top + (box_h - final_h) / 2)
    add_vector_picture(slide, png_path, svg_path, left, top, width=final_w, height=final_h)

    # Sleek Right Explanation Card (aligned cleanly with diagram vertical span)
    add_explanation_card(
        slide,
        left_in=card_left,
        top_in=1.24,
        width_in=card_w_in,
        height_in=5.56,
        card_title=card_title,
        bullets=bullets,
        font_pt=font_pt,
    )


def place_diagram_fullwidth(slide, img_filename, title_override=None, category_override=None):
    """Place a wide full-canvas vector figure (e.g., Gantt chart) cleanly centered across the slide."""
    if title_override:
        t0 = find_shape(slide, 'Text 0')
        if t0 is not None:
            set_single_text(t0, title_override)
    if category_override:
        mc = find_shape(slide, 'Model category')
        if mc is not None:
            set_single_text(mc, category_override)

    clear_diagram_slide_content(slide)

    box_left, box_top, box_w, box_h = Inches(0.28), Inches(1.16), Inches(12.77), Inches(5.78)
    stem = os.path.splitext(img_filename)[0]
    png_path = os.path.join(PPTX_FIG_DIR, f'{stem}.png')
    svg_path = os.path.join(PPTX_FIG_DIR, f'{stem}.svg')
    if not os.path.exists(png_path):
        png_path = os.path.join(FIG_DIR, img_filename)
        svg_path = None

    with PILImage.open(png_path) as im:
        iw, ih = im.size

    scale = min(box_w / iw, box_h / ih)
    final_w = int(iw * scale)
    final_h = int(ih * scale)
    left = int(box_left + (box_w - final_w) / 2)
    top = int(box_top + (box_h - final_h) / 2)
    add_vector_picture(slide, png_path, svg_path, left, top, width=final_w, height=final_h)


def build_pptx():
    prs = Presentation(OUT_PPTX)
    assert len(prs.slides) == 34, f'Expected 34-slide COMSATS presentation, found {len(prs.slides)}'

    # ------------------------------------------------------------------
    # SLIDE 1: TITLE SLIDE (Consistent Dr. Farman Ullah supervisor)
    # ------------------------------------------------------------------
    s1 = prs.slides[0]
    s1.shapes[0].top = Inches(2.55)
    s1.shapes[0].height = Inches(1.25)
    set_single_text(s1.shapes[0], 'Persyst: Local-First Bi-Temporal Memory Engine\nfor Autonomous AI Coding Agents', font_pt=31)
    set_single_text(s1.shapes[1], '30% PRESENTATION')
    set_paragraphs(s1.shapes[2], [
        'M. Zain-ul-Abideen Asghar (CIIT/FA23-BCS-092/ATD)',
        'Muhammad Rayan (CIIT/FA23-BCS-078/ATD)',
        'Rehmatullah (CIIT/FA23-BCS-101/ATD)',
        'Supervisor: Dr. Farman Ullah',
    ], font_pt=19)

    # ------------------------------------------------------------------
    # SLIDE 2: AGENDA (Fix Box 04 font sizes to exact 22pt / 14pt matching all 7 boxes!)
    # ------------------------------------------------------------------
    s2 = prs.slides[1]
    tb40 = find_shape(s2, 'TextBox 40')
    if tb40 is not None:
        set_paragraphs(tb40, [
            'Core Structural Diagrams',
            'Class  \u2022  Data Model (Relational)  \u2022  Component',
        ])
        p0, p1 = tb40.text_frame.paragraphs[0], tb40.text_frame.paragraphs[1]
        p0.runs[0].font.bold = True
        p0.runs[0].font.size = Pt(22)
        p0.runs[0].font.color.rgb = NAVY_RGB
        p1.runs[0].font.bold = False
        p1.runs[0].font.size = Pt(14)
        p1.runs[0].font.color.rgb = MUTED_RGB

    # ------------------------------------------------------------------
    # SLIDES 7–10: FUNCTIONAL REQUIREMENTS (1/4 .. 4/4) — Clean upright cells & real en-dashes!
    # ------------------------------------------------------------------
    fr_slides_spec = [
        ('Module 1: Bi-Temporal Storage & Audit (1/4)', [
            ['FR-01', 'The system shall save each memory with its workspace ID, valid-from date, valid-until date, and 384-d vector in encrypted SQLite.', 'M1 / Store Memory (UC-01)', 'Text must be 1\u201310,000 chars; new facts start active (valid_until = NULL).'],
            ['FR-02', 'The system shall scan incoming text and mask API keys, tokens, passwords, and private keys before saving.', 'M1 / Secret Guard (UC-01)', 'Raw secrets must never be written to the database or search index.'],
            ['FR-03', 'The system shall extract and save key decisions, rules, and preferences from chats via save_conversation_insights.', 'M1 / Save Insights (UC-02)', 'Exact duplicate text boosts the existing memory instead of creating copies.'],
            ['FR-04', 'The system shall sign every search result with Ed25519 linked to the previous SHA-256 hash so tampering is detected.', 'M2 / Verify Audit (UC-06)', 'User query text is hashed by default to protect privacy.'],
        ]),
        ('Module 2: Hybrid Lexical-Semantic Search (2/4)', [
            ['FR-05', 'The system shall index memories in SQLite FTS5 with Porter stemming to match exact code names via BM25.', 'M3 / Keyword Search (UC-03)', 'Special symbols in queries are cleaned safely so searches never crash.'],
            ['FR-06', 'The system shall convert queries into 384-d local MiniLM embeddings and find nearest matches via sqlite-vec.', 'M3 / Vector Search (UC-03)', 'Uses a built-in hash fallback if local model files are unavailable offline.'],
            ['FR-07', 'The system shall merge keyword and vector rankings using Reciprocal Rank Fusion (k = 60) before temporal filtering.', 'M1, M3 / Hybrid RRF (UC-03)', 'Both search methods run across the workspace before combining ranks.'],
            ['FR-08', 'The system shall return only active facts by default and rebuild past state for any date using get_memories_as_of.', 'M1, M2 / Time Travel (UC-04)', 'A fact is valid at time T only if valid_from \u2264 T < valid_until.'],
        ]),
        ('Module 3: Contradiction & Update Detection (3/4)', [
            ['FR-09', 'The system shall check the top-20 similar memories and mark older conflicting decisions as replaced using deterministic rules.', 'M1, M2 / Auto-Update (UC-01)', 'Extra details that do not conflict (elaborations) stay active together.'],
            ['FR-10', 'The system shall show the complete change history and word-level differences for any topic via get_memory_history.', 'M2 / View History (UC-05)', 'Replaced memories are archived, never deleted, and logged in contradictions.'],
        ]),
        ('Module 4: MCP Interface & Evaluation Suite (4/4)', [
            ['FR-11', 'The system shall auto-configure Claude Desktop, VS Code, Cursor, and Antigravity via one init command and check health via doctor.', 'M1, M2, M3 / Setup CLI', 'Each code repository is strictly isolated by a SHA-256 workspace hash.'],
            ['FR-12', 'The system shall import 400 Express.js Git commits and compare BM25-only, Vector-only, and Hybrid RRF accuracy and speed.', 'M3 / Benchmark (UC-07, UC-08)', 'Rule tuning uses only the 30% dev split; the 70% test split stays frozen.'],
        ]),
    ]
    for offset, (lbl, rows) in enumerate(fr_slides_spec):
        fill_table_slide(prs.slides[6 + offset], lbl, rows)

    # ------------------------------------------------------------------
    # SLIDES 11–14: NON-FUNCTIONAL REQUIREMENTS (1/4 .. 4/4) — 1-to-1 Aligned with Report!
    # ------------------------------------------------------------------
    nfr_slides_spec = [
        ('Performance & Resource Usage (1/4)', [
            ['NFR-01', 'Performance', 'Median hybrid RRF query latency (excluding cold ONNX load) shall target \u2264 15 ms on laptop CPU for up to 1,000 memories.'],
            ['NFR-02', 'Efficiency', 'Peak resident RAM usage of the Node.js MCP server process shall remain \u2264 300 MB during normal coding sessions without a GPU.'],
        ]),
        ('Security & Data Privacy (2/4)', [
            ['NFR-03', 'Security', 'Workspace SQLite databases shall be encrypted at rest using AES-256 (SQLCipher), with key files restricted to 0600 permissions.'],
            ['NFR-04', 'Privacy', 'Persyst shall perform zero network egress during runtime memory storage and retrieval unless explicitly overridden.'],
            ['NFR-05', 'Security', 'The credential scanner shall redact 100% of 18 seeded secret patterns (OpenAI, GitHub PAT, AWS, JWT, PEM, DB URLs) before persistence.'],
            ['NFR-06', 'Integrity', 'Any single-byte change to a stored memory hash or attestation row shall be detected with 100% accuracy by verify_attestation.'],
        ]),
        ('Reliability & Usability (3/4)', [
            ['NFR-07', 'Reliability', 'Multi-table SQLite WAL writes shall preserve ACID consistency with zero corruption, plus offline deterministic hash fallback embeddings.'],
            ['NFR-08', 'Usability', 'Any developer shall configure Persyst in Claude Desktop or VS Code in \u2264 2 CLI commands (init and doctor) within 5 minutes.'],
        ]),
        ('Maintainability & Reproducibility (4/4)', [
            ['NFR-09', 'Maintainability', 'All 33+ automated sequential regression tests (npm test) shall execute deterministically in one command across Linux, macOS, and Windows.'],
            ['NFR-10', 'Reproducibility', 'The 400-commit Express.js benchmark shall reproduce identical dev/test splits and metric tables from a pinned commit hash and fixed seed.'],
        ]),
    ]
    for offset, (lbl, rows) in enumerate(nfr_slides_spec):
        fill_table_slide(prs.slides[10 + offset], lbl, rows)

    # ------------------------------------------------------------------
    # SECTION 03: CORE BEHAVIORAL DIAGRAMS (Slides 16–19) — Two-Column Executive Cards!
    # ------------------------------------------------------------------
    place_diagram_with_card(
        prs.slides[15], 'usecase.png',
        card_title='Reading the Diagram',
        bullets=[
            'Primary actors:: AI Coding Agent (MCP stdio) and Developer / Evaluator (CLI) on the left.',
            'Secondary actor:: Local Git / Express.js repository supplies commit history on the right.',
            'Mandatory \u00abinclude\u00bb:: Storing memories runs 18-rule secret redaction and local MiniLM embedding; search signs Ed25519 attestations.',
            'Conditional \u00abextend\u00bb:: Stage-1/2 conflict detection closes superseded valid_until intervals.',
        ],
        card_w_in=3.85, font_pt=13.8,
    )

    place_diagram_with_card(
        prs.slides[16], 'sequence.png',
        card_title='Write & Supersession Flow',
        bullets=[
            'Pre-write guard:: ToolRouter scrubs secrets via SecretScanner and embeds 384-d MiniLM vectors locally.',
            'Persistence:: MemoryRepository inserts the active record (valid_until = NULL) and fetches top-20 vector neighbours.',
            'Stage-1 & Stage-2 loop:: Pairs with cosSim > 0.70 are evaluated by ContradictionDetector.',
            'Non-destructive alt:: Conflicts close valid_until = t2; complementary elaborations stay active.',
        ],
        card_w_in=3.85, font_pt=13.8,
    )

    place_diagram_with_card(
        prs.slides[17], 'activity.png',
        card_title='Hybrid RRF Search Flow',
        bullets=[
            'Three swimlanes:: Separate MCP host client, retrieval pipeline, and embedded SQLite/ONNX engine.',
            'Parallel fork / join:: FTS5 Porter BM25 and sqlite-vec KNN execute independently before merging.',
            'RRF fusion (k = 60):: Combines exact identifier ranks and semantic meaning without score calibration.',
            'Temporal branch & audit:: Filters active or as_of time T, signs Ed25519 attestation, and returns ranked context.',
        ],
        card_w_in=3.85, font_pt=13.8,
    )

    place_diagram_with_card(
        prs.slides[18], 'state.png',
        card_title='MemoryRecord Lifecycle',
        bullets=[
            'Validation gate:: Incoming text is checked for 1\u201310,000 chars and redacted across 18 secret rules; invalid input moves to Rejected.',
            'Active state:: Persisted rows start with valid_until = NULL and boost access counts on search hits.',
            'Superseded (Archived):: Conflicting newer facts close valid_until = t2; excluded from default search yet queryable via as_of(T).',
            'Purged:: Only explicit deletion or confirmed workspace purge removes rows and vacuums WAL.',
        ],
        card_w_in=3.85, font_pt=13.6,
    )

    # ------------------------------------------------------------------
    # SECTION 04: CORE STRUCTURAL DIAGRAMS (Slides 21–23) — Two-Column Executive Cards!
    # ------------------------------------------------------------------
    place_diagram_with_card(
        prs.slides[20], 'class.png',
        card_title='Core Domain Structure',
        bullets=[
            'Protocol layer:: McpStdioServer owns ToolRouter (1-to-1 composition) for JSON-RPC tool dispatch.',
            'Governance & search:: ToolRouter orchestrates SecretScanner, ContradictionDetector, and HybridSearchEngine.',
            'Embeddings & audit:: HybridSearchEngine embeds queries via EmbeddingEngine and signs results in AttestationLedger.',
            'Persistence boundary:: MemoryRepository encapsulates all encrypted SQL and manages 0..* MemoryRecord entities.',
        ],
        card_w_in=3.82, font_pt=13.6,
    )

    place_diagram_with_card(
        prs.slides[21], 'data-model-relational.png',
        card_title='Bi-Temporal Schema',
        bullets=[
            'Core table:: memories stores sanitized text, workspace_id, valid_from, valid_until, assertion_time, and parent_id.',
            'Virtual indexes (1 : 0..1):: memories_fts (Porter BM25) and memories_vec (384-d float) stay synchronized by rowid.',
            'Lineage (1 : 0..*):: contradictions records old/new superseded IDs and rule reasons; provenance tracks source origin.',
            'Audit ledger:: attestations chains SHA-256 hashes and RFC 8032 Ed25519 signatures for every retrieval.',
        ],
        card_w_in=3.82, font_pt=13.6,
    )

    place_diagram_with_card(
        prs.slides[22], 'component.png',
        card_title='Runtime Architecture',
        bullets=[
            'Host clients:: Claude Desktop, Cursor, VS Code, Antigravity, and CLI connect locally via IMcpStdio.',
            'Write & read engines:: Governance pipeline sanitizes and supersedes; hybrid read pipeline fuses BM25 + KNN.',
            'Local intelligence:: On-device all-MiniLM-L6-v2 ONNX runs on CPU with deterministic offline fallback.',
            'Encrypted persistence:: Single AES-256 SQLite WAL database per workspace protected by 0600 local keys.',
        ],
        card_w_in=3.85, font_pt=13.8,
    )

    # ------------------------------------------------------------------
    # SECTION 05: MOCK-UPS (Slides 24–27) — Matching Divider + Fixed Title Clearance + Key Elements Cards!
    # ------------------------------------------------------------------
    sec5 = prs.slides[23]
    sc5 = find_shape(sec5, 'Section contents')
    if sc5 is not None:
        set_paragraphs(sc5, [
            'Mock-Up 1: Claude Desktop MCP View',
            'Mock-Up 2: Lineage & Audit Inspector',
            'Mock-Up 3: Diagnostics & Evaluation CLI',
        ])

    place_diagram_with_card(
        prs.slides[24], 'mockup-m1.png',
        title_override='Mock-Up 1: Claude Desktop MCP View',
        title_pt=30,
        category_override='Mock-up M1',
        card_title='Key Elements (M1)',
        bullets=[
            'Marker (1):: Active persyst local stdio MCP server badge with 21 tools and zero cloud egress.',
            'Marker (2):: Auto-save persists React 19 migration and supersedes stale Vue 3 memory (#101).',
            'Marker (3):: Fresh session auto-recall ranks active facts via RRF and excludes retired records.',
            'Marker (4):: Grounded response backed by AES-256 encryption and verified Ed25519 attestation (FR-01 to FR-09).',
        ],
        card_w_in=3.85, font_pt=13.6,
    )

    place_diagram_with_card(
        prs.slides[25], 'mockup-m2.png',
        title_override='Mock-Up 2: Lineage & Audit Inspector',
        title_pt=30,
        category_override='Mock-up M2',
        card_title='Key Elements (M2)',
        bullets=[
            'Marker (1):: status displays SHA-256 workspace ID, AES-256 state, and active vs. archived counts.',
            'Marker (2):: get_memory_history traces full supersession chains (#101 closed by #204).',
            'Marker (3):: get_memories_as_of rebuilds exact historical state as of 2026-11-01.',
            'Marker (4):: verify_attestation confirms Ed25519 signature and genesis-to-head SHA-256 chain (FR-04, FR-08, FR-10).',
        ],
        card_w_in=3.85, font_pt=13.6,
    )

    place_diagram_with_card(
        prs.slides[26], 'mockup-m3.png',
        title_override='Mock-Up 3: Diagnostics & Evaluation CLI',
        title_pt=30,
        category_override='Mock-up M3',
        card_title='Key Elements (M3)',
        bullets=[
            'Marker (1):: doctor and smoke tests verify Node runtime, SQLite WAL, AES-256, and 18/18 secret redaction.',
            'Marker (2):: Evaluation harness pins 400 Express.js commits with 50 queries and a strict 30/70 dev/test split.',
            'Marker (3):: Side-by-side comparison of BM25-only, sqlite-vec only, and Hybrid RRF across Recall@5, MRR@5, leakage, and latency.',
            'Related FRs:: FR-05, FR-06, FR-07, FR-11, FR-12.',
        ],
        card_w_in=3.85, font_pt=13.6,
    )

    # ------------------------------------------------------------------
    # SECTION 07: APPENDICES (Slide 32 Gantt Full-Width + Slide 33 Architecture with Card!)
    # ------------------------------------------------------------------
    place_diagram_fullwidth(prs.slides[31], 'gantt.png')

    place_diagram_with_card(
        prs.slides[32], 'arch-conceptual.png',
        card_title='Architecture Highlights',
        bullets=[
            'Zero-egress boundary:: Runs locally as a Node.js MCP stdio server with no remote cloud dependencies.',
            'Write governance (M1 + M3):: Enforces 18-pattern secret scrubbing, MiniLM vectors, and Stage-1/2 supersession.',
            'Hybrid read (M2):: Fuses FTS5 Porter BM25 and sqlite-vec KNN via RRF (k = 60) with bi-temporal filtering.',
            'Single-file SQLCipher:: All 6 relational, virtual, and Ed25519 audit tables live inside one AES-256 WAL file.',
        ],
        card_w_in=3.85, font_pt=13.6,
    )

    # ------------------------------------------------------------------
    # UPDATE ALL SLIDE NUMBERS SEQUENTIALLY (2..34)
    # ------------------------------------------------------------------
    for idx, sl in enumerate(prs.slides, start=1):
        sn = find_shape(sl, 'Slide Number Placeholder 0')
        if sn is not None:
            set_single_text(sn, str(idx))

    prs.save(OUT_PPTX)
    print(f'[OK] Rebuilt best-in-class COMSATS PowerPoint ({len(prs.slides)} slides): {OUT_PPTX}')


if __name__ == '__main__':
    build_pptx()
