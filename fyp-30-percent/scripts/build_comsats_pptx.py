#!/usr/bin/env python3
"""
Builds COMSATS_Persyst_30Percent_Presentation.pptx DIRECTLY from the official
COMSATS FYP_30_Presentation_Template.pptx, preserving 100% of its exact slide
masters, layouts, theme colors, fonts, rounded cards, tables, and geometry,
with clear, easy-to-understand wording and crisp 300-DPI UML diagrams.
"""

import copy
import os
from PIL import Image as PILImage
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.oxml.ns import qn

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
FIG_DIR = os.path.join(BASE_DIR, 'figures')
TEMPLATE_PPTX = '/home/zayn/.gemini/antigravity/brain/dbd06830-29cb-4201-bca5-5a59519f185e/.user_uploaded/media_1796202026900_2a4a89c8.pptx'
OUT_PPTX = os.path.join(BASE_DIR, 'COMSATS_Persyst_30Percent_Presentation.pptx')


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
    # Capture XML template from first paragraph (pPr and rPr)
    p0 = tf.paragraphs[0]._p
    p0_pPr = copy.deepcopy(p0.find(qn('a:pPr')))
    first_r = p0.find(qn('a:r'))
    r0_rPr = copy.deepcopy(first_r.find(qn('a:rPr'))) if first_r is not None else None
    if font_pt is not None:
        if r0_rPr is None:
            r0_rPr = p0.makeelement(qn('a:rPr'))
        r0_rPr.set('sz', str(int(font_pt * 100)))

    # Clear all existing paragraphs except first
    for p in list(tf._txBody.findall(qn('a:p')))[1:]:
        tf._txBody.remove(p)

    for idx, line in enumerate(lines):
        if idx == 0:
            p_el = tf.paragraphs[0]._p
            # Remove existing runs/fld/br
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

        # Support optional bold prefix separated by '::'
        if '::' in line:
            head, body = line.split('::', 1)
            for part_text, make_bold in [(head, True), (body, False)]:
                r_el = p_el.makeelement(qn('a:r'))
                rPr = copy.deepcopy(r0_rPr) if r0_rPr is not None else r_el.makeelement(qn('a:rPr'))
                if make_bold:
                    rPr.set('b', '1')
                else:
                    if 'b' in rPr.attrib:
                        del rPr.attrib['b']
                r_el.append(rPr)
                t_el = r_el.makeelement(qn('a:t'))
                t_el.text = part_text
                r_el.append(t_el)
                p_el.append(r_el)
        else:
            r_el = p_el.makeelement(qn('a:r'))
            if r0_rPr is not None:
                r_el.append(copy.deepcopy(r0_rPr))
            t_el = r_el.makeelement(qn('a:t'))
            t_el.text = line
            r_el.append(t_el)
            p_el.append(r_el)


def set_single_text(shape, text, font_pt=None):
    """Replace text inside a single-paragraph title/label shape keeping exact formatting."""
    set_paragraphs(shape, [text], font_pt=font_pt)


def remove_guidelines(slide):
    for sh in list(slide.shapes):
        if sh.name == 'Guideline':
            remove_shape(sh)


def set_cell_text(cell, text, font_pt=13.5):
    """Update a table cell's text preserving the template's exact cell run formatting."""
    tf = cell.text_frame
    p0 = tf.paragraphs[0]._p
    first_r = p0.find(qn('a:r'))
    r0_rPr = copy.deepcopy(first_r.find(qn('a:rPr'))) if first_r is not None else None
    if r0_rPr is None:
        end_rPr = p0.find(qn('a:endParaRPr'))
        if end_rPr is not None:
            r0_rPr = copy.deepcopy(end_rPr)
            r0_rPr.tag = qn('a:rPr')
    if font_pt is not None and r0_rPr is not None:
        r0_rPr.set('sz', str(int(font_pt * 100)))

    for p in list(tf._txBody.findall(qn('a:p')))[1:]:
        tf._txBody.remove(p)
    for child in list(p0):
        if child.tag in (qn('a:r'), qn('a:fld'), qn('a:br'), qn('a:endParaRPr')):
            p0.remove(child)

    r_el = p0.makeelement(qn('a:r'))
    if r0_rPr is not None:
        r_el.append(copy.deepcopy(r0_rPr))
    t_el = r_el.makeelement(qn('a:t'))
    t_el.text = text
    r_el.append(t_el)
    p0.append(r_el)


def fill_table_slide(slide, label_text, rows_data):
    """Populate a template FR/NFR table slide and trim any unused rows cleanly."""
    remove_guidelines(slide)
    lbl = find_shape(slide, 'Slide label')
    if lbl is not None:
        set_single_text(lbl, label_text)

    tbl_shape = find_shape(slide, 'Table')
    tbl = tbl_shape.table
    tbl_el = tbl._tbl
    tr_list = tbl_el.findall(qn('a:tr'))

    # Keep header row (index 0) and exact number of data rows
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
            set_cell_text(tbl.cell(r_idx, c_idx), val)


def insert_diagram_centered(slide, img_filename, title_override=None, category_override=None, caption_note=None):
    """Remove placeholder box/text/guideline and place a crisp aspect-preserved PNG in the Diagram area."""
    if title_override:
        t0 = find_shape(slide, 'Text 0')
        if t0 is not None:
            set_single_text(t0, title_override)
    if category_override:
        mc = find_shape(slide, 'Model category')
        if mc is not None:
            set_single_text(mc, category_override)

    # Read exact Diagram area bounds from template (and extend gently downward since Guideline is removed)
    box_left, box_top, box_w, box_h = Inches(0.50), Inches(1.42), Inches(12.33), Inches(5.25)
    if caption_note:
        box_h = Inches(4.88)

    for sh in list(slide.shapes):
        if sh.name in ('Diagram area', 'Text 3', 'Guideline', 'Gantt chart'):
            remove_shape(sh)

    img_path = os.path.join(FIG_DIR, img_filename)
    with PILImage.open(img_path) as im:
        iw, ih = im.size

    scale = min(box_w / iw, box_h / ih)
    final_w = int(iw * scale)
    final_h = int(ih * scale)
    left = int(box_left + (box_w - final_w) / 2)
    top = int(box_top + (box_h - final_h) / 2)
    slide.shapes.add_picture(img_path, left, top, width=final_w, height=final_h)

    if caption_note:
        tb = slide.shapes.add_textbox(Inches(0.50), Inches(6.38), Inches(12.33), Inches(0.42))
        tf = tb.text_frame
        tf.word_wrap = True
        p = tf.paragraphs[0]
        r = p.add_run()
        r.text = caption_note
        r.font.size = Pt(11.5)
        r.font.italic = True
        from pptx.dml.color import RGBColor
        r.font.color.rgb = RGBColor(0x59, 0x59, 0x59)
        from pptx.enum.text import PP_ALIGN
        p.alignment = PP_ALIGN.CENTER


def duplicate_slide(prs, src_slide):
    """Clone a slide cleanly (shapes + layout) within the same Presentation."""
    new_slide = prs.slides.add_slide(src_slide.slide_layout)
    # Remove default auto-created placeholders on new_slide before copying exact shapes
    for sh in list(new_slide.shapes):
        remove_shape(sh)
    for sh in src_slide.shapes:
        new_el = copy.deepcopy(sh._element)
        new_slide.shapes._spTree.append(new_el)
    return new_slide


def move_slide(prs, old_index, new_index):
    """Move slide in presentation slide order list."""
    sldIdLst = prs.slides._sldIdLst
    el = sldIdLst[old_index]
    sldIdLst.remove(el)
    sldIdLst.insert(new_index, el)


def delete_slide(prs, index):
    sldIdLst = prs.slides._sldIdLst
    rId = sldIdLst[index].rId
    prs.part.drop_rel(rId)
    sldIdLst.remove(sldIdLst[index])


def build_pptx():
    prs = Presentation(TEMPLATE_PPTX)

    # ------------------------------------------------------------------
    # SLIDE 1: TITLE SLIDE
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
        'Supervisor: Mr. Farman Ullah',
    ], font_pt=19)

    # ------------------------------------------------------------------
    # SLIDE 2: AGENDA (Update Section 04 text since we use Relational SQLite)
    # ------------------------------------------------------------------
    s2 = prs.slides[1]
    tb40 = find_shape(s2, 'TextBox 40')
    if tb40 is not None:
        # Keep heading line + updated subtitle line
        set_paragraphs(tb40, [
            'Core Structural Diagrams',
            'Class  •  Data Model (Relational)  •  Component',
        ])
        # Restore bold navy on first line and smaller muted on second line
        from pptx.dml.color import RGBColor
        p0, p1 = tb40.text_frame.paragraphs[0], tb40.text_frame.paragraphs[1]
        p0.runs[0].font.bold = True
        p0.runs[0].font.size = Pt(16)
        p0.runs[0].font.color.rgb = RGBColor(0x1F, 0x38, 0x64)
        p1.runs[0].font.bold = False
        p1.runs[0].font.size = Pt(12)
        p1.runs[0].font.color.rgb = RGBColor(0x59, 0x59, 0x59)

    # ------------------------------------------------------------------
    # SLIDE 4: INTRODUCTION (3 crisp, easy-to-understand cards -- fits cleanly!)
    # ------------------------------------------------------------------
    s4 = prs.slides[3]
    remove_guidelines(s4)
    set_paragraphs(find_shape(s4, 'Text 3'), [
        'AI chats forget project rules every new session, wasting time and tokens.',
        'Old notes stay mixed with new ones (Vue 3 vs. React 19), causing wrong code.',
        'Pure vector search confuses exact names like getUserById vs. getUserByEmail.',
        'Cloud tools send private code to external servers.',
    ], font_pt=15)
    set_paragraphs(find_shape(s4, 'Text 6'), [
        'Local memory server for Claude Desktop and coding IDEs over MCP.',
        'One AES-256 encrypted SQLite file stored directly on the user\'s laptop.',
        'Combines keyword search (BM25) and meaning search (MiniLM) via RRF.',
        'Marks replaced facts as outdated while keeping full history.',
    ], font_pt=15)
    set_paragraphs(find_shape(s4, 'Text 9'), [
        'Save key project decisions locally with zero cloud transfer.',
        'Feed only up-to-date facts into fresh chats automatically.',
        'Match both exact code names and plain-English questions.',
        'Sign every retrieval with Ed25519 for tamper checks.',
    ], font_pt=15)

    # ------------------------------------------------------------------
    # SLIDE 5: SCOPE (In Scope vs Out of Scope in plain, clear terms)
    # ------------------------------------------------------------------
    s5 = prs.slides[4]
    remove_guidelines(s5)
    set_paragraphs(find_shape(s5, 'Text 3'), [
        'M1 (Storage & Audit): Encrypted local SQLite store with valid-time dates, secret masking, and signed audit logs.',
        'M2 (Hybrid Search): Keyword (BM25) + local MiniLM embeddings fused via RRF (k = 60) with time-travel search.',
        'M3 (Update Detection): Rule-based detector that retires old conflicting decisions without deleting history.',
        'M4 (MCP & Benchmark): One-command Claude Desktop / IDE setup plus a 400-commit Express.js benchmark.',
    ], font_pt=15.5)
    set_paragraphs(find_shape(s5, 'Text 6'), [
        'No cloud hosting, remote servers, or multi-user SaaS sync.',
        'No custom AI model training (uses pre-trained MiniLM on CPU).',
        'No multi-hop graph traversal or agent reputation scoring (future work).',
        'No standalone web GUI dashboard (runs inside Claude Desktop, IDEs, and CLI).',
        'No formal legal certifications (SOC 2 / EU AI Act) or employee tracking.',
    ], font_pt=15.5)

    # ------------------------------------------------------------------
    # SLIDES 7 & 8: DUPLICATE FR -> 4 MODULE SLIDES, NFR -> 4 CATEGORY SLIDES
    # ------------------------------------------------------------------
    fr_slides_spec = [
        ('Module 1: Bi-Temporal Storage & Audit (1/4)', [
            ['FR-01', 'The system shall save each memory with its workspace ID, valid-from date, valid-until date, and 384-d vector in encrypted SQLite.', 'M1 / Store Memory', 'Text must be 1--10,000 chars; new facts start active (valid_until = NULL).'],
            ['FR-02', 'The system shall scan incoming text and mask API keys, tokens, passwords, and private keys before saving.', 'M1 / Secret Guard', 'Raw secrets must never be written to the database or search index.'],
            ['FR-03', 'The system shall extract and save key decisions, rules, and preferences from chats via save_conversation_insights.', 'M1 / Save Insights', 'Exact duplicate text boosts the existing memory instead of creating copies.'],
            ['FR-04', 'The system shall sign every search result with Ed25519 linked to the previous SHA-256 hash so tampering is detected.', 'M2 / Verify Audit', 'User query text is hashed by default to protect privacy.'],
        ]),
        ('Module 2: Hybrid Lexical-Semantic Search (2/4)', [
            ['FR-05', 'The system shall index memories in SQLite FTS5 with Porter stemming to match exact code names via BM25.', 'M3 / Keyword Search', 'Special symbols in queries are cleaned safely so searches never crash.'],
            ['FR-06', 'The system shall convert queries into 384-d local MiniLM embeddings and find nearest matches via sqlite-vec.', 'M3 / Vector Search', 'Uses a built-in hash fallback if local model files are unavailable offline.'],
            ['FR-07', 'The system shall merge keyword and vector rankings using Reciprocal Rank Fusion (k = 60) before temporal filtering.', 'M1, M3 / Hybrid RRF', 'Both search methods run across the workspace before combining ranks.'],
            ['FR-08', 'The system shall return only active facts by default and rebuild past state for any date using get_memories_as_of.', 'M1, M2 / Time Travel', 'A fact is valid at time T only if valid_from <= T < valid_until.'],
        ]),
        ('Module 3: Contradiction & Update Detection (3/4)', [
            ['FR-09', 'The system shall check the top-20 similar memories and mark older conflicting decisions as replaced using deterministic rules.', 'M1, M2 / Auto-Update', 'Extra details that do not conflict (elaborations) stay active together.'],
            ['FR-10', 'The system shall show the complete change history and word-level differences for any topic via get_memory_history.', 'M2 / View History', 'Replaced memories are archived, never deleted, and logged in contradictions.'],
        ]),
        ('Module 4: MCP Interface & Evaluation Suite (4/4)', [
            ['FR-11', 'The system shall auto-configure Claude Desktop, VS Code, Cursor, and Antigravity via one init command and check health via doctor.', 'M1, M2, M3 / Setup', 'Each code repository is strictly isolated by a SHA-256 workspace hash.'],
            ['FR-12', 'The system shall import 400 Express.js Git commits and compare BM25-only, Vector-only, and Hybrid RRF accuracy and speed.', 'M3 / Benchmark', 'Rule tuning uses only the 30% dev split; the 70% test split stays frozen.'],
        ]),
    ]

    nfr_slides_spec = [
        ('Performance & Resource Usage (1/4)', [
            ['NFR-01', 'Performance', 'Normal hybrid RRF searches shall finish in 15 ms or less (median) on a standard laptop CPU for up to 1,000 memories.'],
            ['NFR-02', 'Efficiency', 'The Persyst server process shall use 300 MB of RAM or less during normal coding sessions without needing a GPU.'],
        ]),
        ('Security & Data Privacy (2/4)', [
            ['NFR-03', 'Security', 'Workspace SQLite databases shall be encrypted at rest with AES-256, with key files restricted to owner-only permissions (0600).'],
            ['NFR-04', 'Privacy', 'Persyst shall send zero data to external cloud servers during normal memory saving and searching.'],
            ['NFR-05', 'Security', 'The credential scanner shall mask 100% of 18 common secret types (OpenAI, GitHub, AWS, JWT, PEM, DB URLs) before saving.'],
            ['NFR-06', 'Integrity', 'Any single-byte change to a stored memory hash or audit row shall be detected with 100% accuracy by verify_attestation.'],
        ]),
        ('Reliability & Fault Tolerance (3/4)', [
            ['NFR-07', 'Reliability', 'Database writes across memories, FTS5, vectors, and contradictions shall remain ACID-safe under SQLite WAL mode with zero corruption.'],
            ['NFR-08', 'Resilience', 'If offline ONNX weights are missing, fallback embeddings shall keep 100% of save and search calls working without crashing.'],
        ]),
        ('Usability, Testing & Reproducibility (4/4)', [
            ['NFR-09', 'Usability', 'Any developer shall be able to connect Persyst to Claude Desktop or VS Code in 2 commands or fewer within 5 minutes.'],
            ['NFR-10', 'Reproducibility', 'All 33+ automated tests and the 400-commit Express.js benchmark shall run in one command and give identical results from a fixed seed.'],
        ]),
    ]

    # Template currently has FR at index 6 (Slide 7) and NFR at index 7 (Slide 8)
    fr_base = prs.slides[6]
    nfr_base = prs.slides[7]

    # Fill first FR slide and clone 3 more right after index 6
    fill_table_slide(fr_base, fr_slides_spec[0][0], fr_slides_spec[0][1])
    for offset, (lbl, rows) in enumerate(fr_slides_spec[1:], start=1):
        new_sl = duplicate_slide(prs, fr_base)
        fill_table_slide(new_sl, lbl, rows)
        move_slide(prs, len(prs.slides) - 1, 6 + offset)

    # Now NFR base has shifted by +3 -> index 10 (Slide 11)
    nfr_idx = 10
    nfr_base = prs.slides[nfr_idx]
    fill_table_slide(nfr_base, nfr_slides_spec[0][0], nfr_slides_spec[0][1])
    for offset, (lbl, rows) in enumerate(nfr_slides_spec[1:], start=1):
        new_sl = duplicate_slide(prs, nfr_base)
        fill_table_slide(new_sl, lbl, rows)
        move_slide(prs, len(prs.slides) - 1, nfr_idx + offset)

    # Current slide shift after adding 6 slides (+3 FR, +3 NFR):
    # Original Slide 09 (idx 8) -> now idx 14 (Slide 15: Section 03 Core Behavioral Diagrams)
    # Original Slide 10 (idx 9) -> now idx 15 (Slide 16: Use Case Diagram)
    # Original Slide 11 (idx 10) -> now idx 16 (Slide 17: Sequence Diagram)
    # Original Slide 12 (idx 11) -> now idx 17 (Slide 18: Activity Diagram)
    # Original Slide 13 (idx 12) -> now idx 18 (Slide 19: State Machine Diagram)
    # Original Slide 14 (idx 13) -> now idx 19 (Slide 20: Section 04 Core Structural Diagrams)
    # Original Slide 15 (idx 14) -> now idx 20 (Slide 21: Class Diagram)
    # Original Slide 16 (idx 15) -> now idx 21 (Slide 22: Data Model Relational)
    # Original Slide 17 (idx 16) -> now idx 22 (Slide 23: Data Model Document -- REMOVE!)
    # Original Slide 18 (idx 17) -> now idx 23 (Slide 24: Component Diagram)

    # ------------------------------------------------------------------
    # SECTION 03: CORE BEHAVIORAL DIAGRAMS
    # ------------------------------------------------------------------
    insert_diagram_centered(
        prs.slides[15], 'usecase.png',
        caption_note='Primary actors (AI Coding Agent, Developer / Evaluator) start use cases on the left; Git Repository is the secondary system actor on the right.'
    )
    insert_diagram_centered(prs.slides[16], 'sequence.png')
    insert_diagram_centered(prs.slides[17], 'activity.png')
    insert_diagram_centered(prs.slides[18], 'state.png')

    # ------------------------------------------------------------------
    # SECTION 04: CORE STRUCTURAL DIAGRAMS (Remove Document NoSQL slide)
    # ------------------------------------------------------------------
    sec4 = prs.slides[19]
    set_paragraphs(find_shape(sec4, 'Section contents'), [
        'Class Diagram',
        'Data Model Diagram (Relational SQLite)',
        'Component Diagram',
    ])
    insert_diagram_centered(prs.slides[20], 'class.png')
    insert_diagram_centered(prs.slides[21], 'data-model-relational.png')
    # Delete unused Document-based NoSQL slide (index 22)
    delete_slide(prs, 22)
    # Component Diagram is now index 22!
    insert_diagram_centered(prs.slides[22], 'component.png')

    # ------------------------------------------------------------------
    # SECTION 05: MOCK-UPS (idx 23 = Divider, 24 = M1, 25 = M2, 26 = M3)
    # ------------------------------------------------------------------
    sec5 = prs.slides[23]
    set_paragraphs(find_shape(sec5, 'Section contents'), [
        'Mock-Up 1: Claude Desktop MCP Integration',
        'Mock-Up 2: Bi-Temporal History & Audit View',
        'Mock-Up 3: Diagnostics & 3-Mode Evaluation CLI',
    ])
    insert_diagram_centered(prs.slides[24], 'mockup-m1.png', title_override='Mock-Up 1: Claude Desktop MCP Integration', category_override='Mock-up M1')
    insert_diagram_centered(prs.slides[25], 'mockup-m2.png', title_override='Mock-Up 2: Bi-Temporal History & Audit View', category_override='Mock-up M2')
    insert_diagram_centered(prs.slides[26], 'mockup-m3.png', title_override='Mock-Up 3: Diagnostics & 3-Mode Evaluation CLI', category_override='Mock-up M3')

    # ------------------------------------------------------------------
    # SECTION 06: NEXT MILESTONE -- 60% ROADMAP (idx 27 = Divider, 28 & 29 = Roadmap)
    # ------------------------------------------------------------------
    rm1 = prs.slides[28]
    remove_guidelines(rm1)
    set_single_text(find_shape(rm1, 'Text 2'), 'Express.js Dataset & Human Labels')
    set_paragraphs(find_shape(rm1, 'Text 3'), [
        'Extract 400 real commits from the Express.js Git repository.',
        'Double-check 50 test queries (25 exact code names + 25 plain-English questions).',
        'Label real updates vs. extra details (30% dev / 70% frozen test split).',
        'Related FRs: FR-05, FR-06, FR-08, FR-12',
    ], font_pt=16)
    set_single_text(find_shape(rm1, 'Text 5'), '3-Mode Search Comparison & Tuning')
    set_paragraphs(find_shape(rm1, 'Text 6'), [
        'Compare Keyword-only (BM25), Vector-only, and Hybrid RRF in one command.',
        'Measure Recall@k, MRR@k, and stale-fact leakage percentage.',
        'Tune contradiction rules only on the 30% dev split to keep test scores honest.',
        'Related FRs: FR-07, FR-09, FR-10, FR-12',
    ], font_pt=16)

    rm2 = prs.slides[29]
    remove_guidelines(rm2)
    set_single_text(find_shape(rm2, 'Text 2'), 'Integration & Speed Profiling')
    set_paragraphs(find_shape(rm2, 'Text 3'), [
        'Measure warm/cold search speed (ms) and peak RAM on a standard laptop CPU.',
        'Test MCP workflows across Claude Desktop, VS Code, Cursor, and Antigravity.',
        'Report honest error analysis on subtle contradictions missed by rules.',
        'Related FR / NFRs: FR-04, FR-11, NFR-01 to NFR-10',
    ], font_pt=16)
    set_single_text(find_shape(rm2, 'Text 5'), '60% Defense Deliverables')
    set_paragraphs(find_shape(rm2, 'Text 6'), [
        'Working ~60% demo: live Claude Desktop MCP assistant + automated 3-mode benchmark.',
        'Complete labeled Express.js dataset and reproducible metric tables.',
        'Updated LaTeX report adding Chapter 4 (Implementation) and Chapter 5 (Testing).',
    ], font_pt=16)

    # ------------------------------------------------------------------
    # SECTION 07: APPENDICES (idx 30 = Divider, 31 = Gantt, 32 = Architecture)
    # ------------------------------------------------------------------
    insert_diagram_centered(prs.slides[31], 'gantt.png')
    insert_diagram_centered(prs.slides[32], 'arch-conceptual.png')

    # ------------------------------------------------------------------
    # SLIDE 34: THANK YOU (idx 33)
    # ------------------------------------------------------------------
    ty = prs.slides[33]
    set_single_text(find_shape(ty, 'Text 1'), 'Questions?  |  Ready for Live Claude Desktop 30% MVP Demo')

    # ------------------------------------------------------------------
    # UPDATE ALL SLIDE NUMBERS SEQUENTIALLY (2..N)
    # ------------------------------------------------------------------
    for idx, sl in enumerate(prs.slides, start=1):
        sn = find_shape(sl, 'Slide Number Placeholder 0')
        if sn is not None:
            set_single_text(sn, str(idx))

    prs.save(OUT_PPTX)
    print(f'[OK] Generated template-exact PowerPoint ({len(prs.slides)} slides): {OUT_PPTX}')


if __name__ == '__main__':
    build_pptx()
