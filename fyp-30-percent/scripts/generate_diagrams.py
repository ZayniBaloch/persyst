#!/usr/bin/env python3
"""
Generates all UML, ERD, Architecture, Gantt, and Interface Mock-Up diagrams
for the Persyst 30% FYP Evaluation (COMSATS University Islamabad, Abbottabad Campus).
Outputs both vector .pdf (for Overleaf LaTeX) and 300-DPI .png (for slides & DOCX).
"""

import os
import subprocess
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch, Circle, Polygon, Rectangle

OUT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'figures'))
os.makedirs(OUT_DIR, exist_ok=True)

NAVY = '#0F2742'
TEAL = '#0D7A75'
TEAL_LIGHT = '#E6F4F3'
BLUE_LIGHT = '#EDF4FC'
AMBER_LIGHT = '#FFF8E6'
AMBER_BORDER = '#D9822B'
RED_LIGHT = '#FDECEC'
RED_BORDER = '#C93B3B'
GREEN_LIGHT = '#EAF7EE'
GREEN_BORDER = '#2E8540'
GRAY_BG = '#F7F9FB'
GRAY_BORDER = '#6B7C93'
INK = '#1A2433'


def save_fig(fig, name):
    pdf_path = os.path.join(OUT_DIR, f'{name}.pdf')
    png_path = os.path.join(OUT_DIR, f'{name}.png')
    fig.savefig(pdf_path, bbox_inches='tight', pad_inches=0.15)
    fig.savefig(png_path, dpi=300, bbox_inches='tight', pad_inches=0.15)
    plt.close(fig)
    print(f'[OK] Generated {name}.pdf & {name}.png')


def run_dot(dot_source, name):
    dot_path = os.path.join(OUT_DIR, f'{name}.dot')
    pdf_path = os.path.join(OUT_DIR, f'{name}.pdf')
    png_path = os.path.join(OUT_DIR, f'{name}.png')
    with open(dot_path, 'w', encoding='utf-8') as f:
        f.write(dot_source)
    subprocess.run(['dot', '-Tpdf', dot_path, '-o', pdf_path], check=True)
    subprocess.run(['dot', '-Tpng', '-Gdpi=300', dot_path, '-o', png_path], check=True)
    os.remove(dot_path)
    print(f'[OK] Generated {name}.pdf & {name}.png (Graphviz)')


def draw_stick_actor(ax, x, y, label, sublabel=''):
    head = Circle((x, y + 0.42), 0.16, fill=False, edgecolor=NAVY, linewidth=2)
    ax.add_patch(head)
    ax.plot([x, x], [y + 0.26, y - 0.18], color=NAVY, lw=2)
    ax.plot([x - 0.24, x + 0.24], [y + 0.12, y + 0.12], color=NAVY, lw=2)
    ax.plot([x, x - 0.20], [y - 0.18, y - 0.52], color=NAVY, lw=2)
    ax.plot([x, x + 0.20], [y - 0.18, y - 0.52], color=NAVY, lw=2)
    ax.text(x, y - 0.68, label, ha='center', va='top', fontsize=9.5, fontweight='bold', color=INK)
    if sublabel:
        offset = -1.18 if '\n' in label else -0.96
        ax.text(x, y + offset, sublabel, ha='center', va='top', fontsize=8, color=GRAY_BORDER, style='italic')


def build_usecase():
    fig, ax = plt.subplots(figsize=(13, 8.2))
    ax.set_xlim(0, 13)
    ax.set_ylim(0, 8.2)
    ax.axis('off')

    # System boundary
    boundary = FancyBboxPatch((2.6, 0.45), 7.8, 7.3, boxstyle='round,pad=0.08,rounding_size=0.12',
                              facecolor='#FAFBFD', edgecolor=NAVY, linewidth=2)
    ax.add_patch(boundary)
    ax.text(6.5, 7.45, 'Persyst Local Bi-Temporal MCP Memory Engine', ha='center', va='center',
            fontsize=12, fontweight='bold', color=NAVY)

    # Actors
    draw_stick_actor(ax, 1.15, 5.5, 'AI Coding Agent', '(Primary Actor:\nClaude Desktop / IDE)')
    draw_stick_actor(ax, 1.15, 2.2, 'Developer /\nEvaluator', '(Primary Actor)')
    draw_stick_actor(ax, 11.85, 3.9, 'Git Repository', '(Secondary Actor:\nExpress.js / Local Git)')

    def uc(cx, cy, w, h, text, fill=BLUE_LIGHT, edge=NAVY):
        from matplotlib.patches import Ellipse
        el = Ellipse((cx, cy), w, h, facecolor=fill, edgecolor=edge, linewidth=1.6)
        ax.add_patch(el)
        ax.text(cx, cy, text, ha='center', va='center', fontsize=8.8, fontweight='bold', color=INK)

    # Core Use Cases (Left column inside boundary)
    uc(4.6, 6.45, 3.0, 0.76, 'UC-01: Store Memory\n(add_memory)')
    uc(4.6, 5.35, 3.1, 0.76, 'UC-02: Save Conversation\nInsights')
    uc(4.6, 4.25, 3.1, 0.76, 'UC-03: Search Memories\n(Hybrid RRF)')
    uc(4.6, 3.15, 3.1, 0.76, 'UC-04: Query Memories\nAs-Of Time T')
    uc(4.6, 2.05, 3.0, 0.72, 'UC-05: Trace Memory\nHistory & Diffs')
    uc(4.6, 1.02, 3.1, 0.72, 'UC-08: Run 3-Mode\nRetrieval Benchmark')

    # Included / Extended / Secondary Use Cases (Right column inside boundary)
    uc(8.55, 6.75, 2.75, 0.68, 'Scan & Redact\nCredentials', fill=TEAL_LIGHT, edge=TEAL)
    uc(8.55, 5.75, 2.75, 0.68, 'Embed Text\n(MiniLM 384-d)', fill=TEAL_LIGHT, edge=TEAL)
    uc(8.55, 4.70, 2.85, 0.74, 'Supersede Conflicting\nMemory (Stage 1 & 2)', fill=AMBER_LIGHT, edge=AMBER_BORDER)
    uc(8.55, 3.60, 2.85, 0.70, 'Sign Ed25519 &\nChain SHA-256 Log', fill=TEAL_LIGHT, edge=TEAL)
    uc(8.55, 2.40, 2.75, 0.72, 'UC-07: Ingest Git\nCommit History', fill=BLUE_LIGHT, edge=NAVY)
    uc(8.55, 1.25, 2.75, 0.70, 'UC-06: Verify Audit\nChain Integrity', fill=BLUE_LIGHT, edge=NAVY)

    # Actor associations (solid lines)
    for target_y in [6.45, 5.35, 4.25, 3.15, 2.05]:
        ax.plot([1.55, 3.08], [5.45, target_y], color=NAVY, lw=1.3)
    for target_y in [2.05, 1.02]:
        ax.plot([1.55, 3.08], [2.15, target_y], color=NAVY, lw=1.3)
    ax.plot([1.55, 7.18], [2.15, 1.25], color=NAVY, lw=1.2)
    ax.plot([1.55, 7.18], [2.15, 2.40], color=NAVY, lw=1.2)
    # Secondary actor association
    ax.plot([9.93, 11.45], [2.40, 3.85], color=NAVY, lw=1.4)

    def dashed_rel(x1, y1, x2, y2, stereotype, color=TEAL):
        ax.annotate('', xy=(x2, y2), xytext=(x1, y1),
                    arrowprops=dict(arrowstyle='->', linestyle='--', color=color, lw=1.4))
        mx, my = (x1 + x2) / 2, (y1 + y2) / 2
        ax.text(mx, my + 0.14, stereotype, ha='center', va='center', fontsize=8,
                color=color, fontweight='bold',
                bbox=dict(boxstyle='round,pad=0.12', facecolor='white', edgecolor='none', alpha=0.88))

    # <<include>> and <<extend>>
    dashed_rel(6.10, 6.55, 7.18, 6.75, '<<include>>')
    dashed_rel(6.10, 6.30, 7.18, 5.80, '<<include>>')
    dashed_rel(4.60, 5.73, 4.60, 6.07, '<<include>>')
    dashed_rel(7.12, 4.82, 6.05, 6.18, '<<extend>>', color=AMBER_BORDER)
    dashed_rel(6.15, 4.15, 7.12, 3.70, '<<include>>')

    save_fig(fig, 'usecase')


def build_ssd():
    fig, ax = plt.subplots(figsize=(10.5, 6.2))
    ax.set_xlim(0, 10.5)
    ax.set_ylim(0, 6.2)
    ax.axis('off')

    ax.text(5.25, 5.95, 'System Sequence Diagram (Analysis Level) — Store Insights & Hybrid RRF Retrieval',
            ha='center', va='center', fontsize=11, fontweight='bold', color=NAVY)

    # Actor & Black-Box System Lifelines
    box1 = FancyBboxPatch((1.2, 5.15), 2.4, 0.52, boxstyle='round,pad=0.05', facecolor=BLUE_LIGHT, edgecolor=NAVY, lw=1.8)
    box2 = FancyBboxPatch((6.7, 5.15), 2.6, 0.52, boxstyle='round,pad=0.05', facecolor=TEAL_LIGHT, edgecolor=TEAL, lw=1.8)
    ax.add_patch(box1)
    ax.add_patch(box2)
    ax.text(2.4, 5.41, 'agent : MCPClient\n(Claude Desktop)', ha='center', va='center', fontsize=9, fontweight='bold', color=INK)
    ax.text(8.0, 5.41, ':PersystServer\n(System Black Box)', ha='center', va='center', fontsize=9, fontweight='bold', color=INK)

    ax.plot([2.4, 2.4], [0.4, 5.15], '--', color=GRAY_BORDER, lw=1.5)
    ax.plot([8.0, 8.0], [0.4, 5.15], '--', color=GRAY_BORDER, lw=1.5)

    def msg(y, text, ret=False):
        if not ret:
            ax.annotate('', xy=(7.95, y), xytext=(2.45, y),
                        arrowprops=dict(arrowstyle='-|>', color=NAVY, lw=1.6))
            ax.text(5.2, y + 0.13, text, ha='center', va='bottom', fontsize=8.8, fontweight='bold', color=NAVY)
        else:
            ax.annotate('', xy=(2.45, y), xytext=(7.95, y),
                        arrowprops=dict(arrowstyle='->', linestyle='--', color=TEAL, lw=1.5))
            ax.text(5.2, y + 0.11, text, ha='center', va='bottom', fontsize=8.5, color=TEAL)

    msg(4.55, '1: save_conversation_insights(insights[], agent_id, session_id)')
    msg(4.00, '{stored_count, stored[{id}], superseded[{existing_memory_id, rule}]}', ret=True)
    msg(3.25, '2: search_memories(query, limit=5, mode="rrf", agent_id)')
    msg(2.70, '{results[{id, content, rrf_score}], attestation{id, signature, hash}}', ret=True)
    msg(1.95, '3: get_memories_as_of(as_of=ISO8601Timestamp, limit=10)')
    msg(1.40, '{as_of_ms, count, memories[{id, content, valid_from, valid_until}]}', ret=True)
    msg(0.80, '4: verify_attestation(attestation_id)')
    msg(0.42, '{valid: true, verified_records, head_hash}', ret=True)

    save_fig(fig, 'ssd')


def build_sequence():
    fig, ax = plt.subplots(figsize=(13.5, 8.4))
    ax.set_xlim(0, 13.5)
    ax.set_ylim(0, 8.4)
    ax.axis('off')

    cols = [
        (1.0, 'Agent\n:MCPClient', BLUE_LIGHT, NAVY),
        (3.2, ':ToolRouter', BLUE_LIGHT, NAVY),
        (5.4, ':SecretScanner', TEAL_LIGHT, TEAL),
        (7.6, ':EmbeddingEngine', TEAL_LIGHT, TEAL),
        (9.9, ':Contradiction\nDetector', AMBER_LIGHT, AMBER_BORDER),
        (12.2, ':Memory\nRepository', GREEN_LIGHT, GREEN_BORDER),
    ]
    for x, title, fc, ec in cols:
        b = FancyBboxPatch((x - 0.88, 7.55), 1.76, 0.62, boxstyle='round,pad=0.04', facecolor=fc, edgecolor=ec, lw=1.7)
        ax.add_patch(b)
        ax.text(x, 7.86, title, ha='center', va='center', fontsize=8.6, fontweight='bold', color=INK)
        ax.plot([x, x], [0.45, 7.55], '--', color=GRAY_BORDER, lw=1.2)

    def call(x1, x2, y, label, reply=False):
        style = '->' if reply else '-|>'
        ls = '--' if reply else '-'
        col = GRAY_BORDER if reply else NAVY
        ax.annotate('', xy=(x2, y), xytext=(x1, y),
                    arrowprops=dict(arrowstyle=style, linestyle=ls, color=col, lw=1.4))
        mx = (x1 + x2) / 2
        ax.text(mx, y + 0.09, label, ha='center', va='bottom', fontsize=8.0,
                fontweight='normal' if reply else 'bold', color=INK if not reply else GRAY_BORDER,
                bbox=dict(boxstyle='square,pad=0.06', facecolor='white', edgecolor='none', alpha=0.85))

    call(1.0, 3.2, 7.05, '1: addMemory(content, agentId, autoSupersede=true)')
    call(3.2, 5.4, 6.55, '2: scanAndSanitize(content)')
    call(5.4, 3.2, 6.15, 'redactedContent', reply=True)
    call(3.2, 7.6, 5.70, '3: generateEmbedding(redactedContent)')
    call(7.6, 3.2, 5.30, 'vec384 : Float32Array', reply=True)
    call(3.2, 12.2, 4.85, '4: insertMemory(redactedContent) + insertVector(id, vec384)')
    call(12.2, 3.2, 4.45, 'newMemoryId', reply=True)
    call(3.2, 12.2, 4.00, '5: searchVector(vec384, k=20)')
    call(12.2, 3.2, 3.62, 'candidates[0..19]', reply=True)

    # Loop + Alt frame
    loop_box = Rectangle((2.5, 1.15), 10.4, 2.25, fill=False, edgecolor=TEAL, lw=1.5)
    ax.add_patch(loop_box)
    ax.text(2.58, 3.26, 'loop [for each hit in candidates where cosSim > 0.70]', fontsize=8.2, fontweight='bold',
            color=TEAL, bbox=dict(boxstyle='square,pad=0.12', facecolor=TEAL_LIGHT, edgecolor=TEAL))

    call(3.2, 9.9, 2.82, '6: evaluateContradictionPair(hit.content, redactedContent, sim)')
    call(9.9, 3.2, 2.42, '{contradicts, rule, reason}', reply=True)

    alt_box = Rectangle((2.75, 1.28), 9.95, 0.98, fill=False, edgecolor=AMBER_BORDER, lw=1.3, linestyle='-.')
    ax.add_patch(alt_box)
    ax.text(2.83, 2.10, 'alt [contradicts == true]', fontsize=8.0, fontweight='bold', color=AMBER_BORDER)
    call(3.2, 12.2, 1.72, '7: logContradiction(hit.id, newMemoryId, reason) [sets valid_until = t2]')
    call(12.2, 3.2, 1.38, 'superseded = true', reply=True)

    call(3.2, 1.0, 0.72, '8: return {success: true, id: newMemoryId, contradictions_detected}', reply=True)

    save_fig(fig, 'sequence')


def build_activity():
    fig, ax = plt.subplots(figsize=(12.2, 8.6))
    ax.set_xlim(0, 12.2)
    ax.set_ylim(0, 8.6)
    ax.axis('off')

    # 3 Swimlanes
    lanes = [
        (0.2, 3.6, 'AI Coding Agent\n(Claude Desktop / IDE)', '#F4F8FC'),
        (3.8, 4.4, 'Persyst MCP Server\n(RRF & Temporal Pipeline)', '#F7FBF9'),
        (8.2, 3.8, 'SQLite + ONNX Engine\n(FTS5 / sqlite-vec / Crypto)', '#FBF9F5'),
    ]
    for x, w, title, bg in lanes:
        r = Rectangle((x, 0.3), w, 8.0, facecolor=bg, edgecolor=NAVY, lw=1.5)
        ax.add_patch(r)
        hdr = Rectangle((x, 7.65), w, 0.65, facecolor=NAVY, edgecolor=NAVY)
        ax.add_patch(hdr)
        ax.text(x + w / 2, 7.97, title, ha='center', va='center', fontsize=9.2, fontweight='bold', color='white')

    def act(cx, cy, w, h, text, fc='white', ec=NAVY):
        b = FancyBboxPatch((cx - w / 2, cy - h / 2), w, h, boxstyle='round,pad=0.06,rounding_size=0.18',
                           facecolor=fc, edgecolor=ec, lw=1.6)
        ax.add_patch(b)
        ax.text(cx, cy, text, ha='center', va='center', fontsize=8.5, fontweight='bold', color=INK)

    def arrow(x1, y1, x2, y2, label=''):
        ax.annotate('', xy=(x2, y2), xytext=(x1, y1),
                    arrowprops=dict(arrowstyle='-|>', color=NAVY, lw=1.5))
        if label:
            ax.text((x1 + x2) / 2 + 0.08, (y1 + y2) / 2, label, fontsize=8, fontweight='bold', color=TEAL)

    # Start node
    ax.add_patch(Circle((2.0, 7.15), 0.14, facecolor=NAVY, edgecolor=NAVY))
    act(2.0, 6.35, 2.7, 0.62, 'Invoke search_memories\n(query, k, as_of?)', fc=BLUE_LIGHT)
    arrow(2.0, 7.01, 2.0, 6.68)

    act(6.0, 6.35, 3.2, 0.62, 'Parse & Sanitize Query\nCheck Workspace Boundary', fc=TEAL_LIGHT, ec=TEAL)
    arrow(3.35, 6.35, 4.4, 6.35)

    # Fork bar
    ax.plot([4.5, 7.5], [5.62, 5.62], color=NAVY, lw=4)
    arrow(6.0, 6.04, 6.0, 5.65)

    # Parallel branches in SQLite + ONNX lane
    act(10.1, 5.85, 3.1, 0.62, 'Execute FTS5 BM25\n(Porter Stemmer)', fc=AMBER_LIGHT, ec=AMBER_BORDER)
    act(10.1, 4.75, 3.1, 0.68, 'Embed Query (MiniLM)\n& sqlite-vec KNN', fc=AMBER_LIGHT, ec=AMBER_BORDER)
    arrow(7.0, 5.62, 8.55, 5.85)
    arrow(7.0, 5.62, 8.55, 4.85)

    # Join bar
    ax.plot([4.5, 7.5], [4.15, 4.15], color=NAVY, lw=4)
    arrow(8.55, 5.75, 6.6, 4.18)
    arrow(8.55, 4.65, 6.6, 4.18)

    act(6.0, 3.40, 3.4, 0.64, 'Reciprocal Rank Fusion\nscore = sum(1 / (60 + rank))', fc=TEAL_LIGHT, ec=TEAL)
    arrow(6.0, 4.12, 6.0, 3.72)

    # Decision diamond: Point-in-time T?
    diamond = Polygon([[6.0, 2.78], [6.65, 2.38], [6.0, 1.98], [5.35, 2.38]],
                      facecolor='white', edgecolor=NAVY, lw=1.6)
    ax.add_patch(diamond)
    ax.text(6.0, 2.38, 'as_of T\ngiven?', ha='center', va='center', fontsize=7.8, fontweight='bold', color=INK)
    arrow(6.0, 3.08, 6.0, 2.78)

    act(4.85, 1.32, 1.85, 0.56, 'Filter Current:\nvalid_until IS NULL', fc=GREEN_LIGHT, ec=GREEN_BORDER)
    act(7.15, 1.32, 1.85, 0.56, 'Filter As-Of T:\nvalid_from<=T<until', fc=GREEN_LIGHT, ec=GREEN_BORDER)
    arrow(5.55, 2.18, 4.85, 1.60, '[no]')
    arrow(6.45, 2.18, 7.15, 1.60, '[yes]')

    act(10.1, 1.32, 3.1, 0.62, 'Sign Ed25519 Attestation\n& Append SHA-256 Chain', fc=AMBER_LIGHT, ec=AMBER_BORDER)
    ax.plot([4.85, 4.85, 8.55], [1.04, 0.78, 0.78], color=NAVY, lw=1.4)
    ax.annotate('', xy=(8.58, 1.12), xytext=(8.55, 0.78), arrowprops=dict(arrowstyle='-|>', color=NAVY, lw=1.4))
    arrow(8.08, 1.32, 8.55, 1.32)

    act(2.0, 1.32, 2.8, 0.62, 'Inject Ranked Memories\ninto LLM Context', fc=BLUE_LIGHT)
    ax.plot([10.1, 10.1, 2.0], [1.01, 0.52, 0.52], color=NAVY, lw=1.4)
    ax.annotate('', xy=(2.0, 1.01), xytext=(2.0, 0.52), arrowprops=dict(arrowstyle='-|>', color=NAVY, lw=1.4))

    # Final bullseye
    ax.add_patch(Circle((0.68, 1.32), 0.16, fill=False, edgecolor=NAVY, lw=1.8))
    ax.add_patch(Circle((0.68, 1.32), 0.09, facecolor=NAVY, edgecolor=NAVY))
    arrow(0.60, 1.32, 0.84, 1.32)

    save_fig(fig, 'activity')


def build_state():
    dot = r"""
digraph StateMachine {
  rankdir=LR;
  bgcolor="white";
  pad="0.25";
  nodesep="0.65";
  ranksep="0.95";
  node [fontname="Helvetica", fontsize=10, color="#0F2742", penwidth=1.6];
  edge [fontname="Helvetica", fontsize=8.5, color="#0F2742", penwidth=1.3];

  start [shape=circle, label="", width=0.24, style=filled, fillcolor="#0F2742"];
  end [shape=doublecircle, label="", width=0.22, style=filled, fillcolor="#0F2742"];

  Pending [shape=Mrecord, style="filled,rounded", fillcolor="#EDF4FC",
           label="{PendingValidation|entry / validateLength(1..10000)\ldo / scanAndRedactSecrets()\l}"];

  Embedded [shape=Mrecord, style="filled,rounded", fillcolor="#E6F4F3", color="#0D7A75",
            label="{Embedded|entry / generateMiniLM384()\ldo / checkStage1And2Rules()\l}"];

  Active [shape=Mrecord, style="filled,rounded", fillcolor="#EAF7EE", color="#2E8540",
          label="{Active|valid_from = t1, valid_until = NULL\lsearchable in current-state RRF\l}"];

  Superseded [shape=Mrecord, style="filled,rounded", fillcolor="#FFF8E6", color="#D9822B",
              label="{Superseded (Archived)|valid_from = t1, valid_until = t2\lexcluded from current state;\lqueryable via get_memories_as_of(T)\l}"];

  Rejected [shape=Mrecord, style="filled,rounded", fillcolor="#FDECEC", color="#C93B3B",
            label="{Rejected|invalid size or empty content\l}"];

  Purged [shape=Mrecord, style="filled,rounded", fillcolor="#F7F9FB", color="#6B7C93",
          label="{Purged|deleted from memories, FTS5,\lsqlite-vec + WAL VACUUM\l}"];

  start -> Pending [label="add_memory(text)"];
  Pending -> Rejected [label="invalidContent\n[len == 0 || len > 10000]"];
  Rejected -> end;
  Pending -> Embedded [label="sanitized\n[valid] / redactSecrets()"];
  Embedded -> Active [label="persisted /\ninsertMemory() + insertVector()"];
  Active -> Active [label="searchHit() /\nboostAccessCount()"];
  Active -> Superseded [label="conflictingFactAdded\n[cosSim > 0.70 && stage2Conflict]\n/ set valid_until = t2, logContradiction()"];
  Superseded -> Superseded [label="get_memories_as_of(T)\n[t1 <= T < t2] / returnHistorical()"];
  Active -> Purged [label="delete_memory(id) or\npurgeWorkspace [confirmed]"];
  Superseded -> Purged [label="purgeWorkspace\n[confirmed]"];
  Purged -> end;
}
"""
    run_dot(dot, 'state')


def build_class():
    dot = r"""
digraph ClassDiagram {
  rankdir=TB;
  bgcolor="white";
  pad="0.2";
  nodesep="0.55";
  ranksep="0.75";
  node [shape=record, fontname="Helvetica", fontsize=9, color="#0F2742", style=filled, fillcolor="#FAFBFD", penwidth=1.5];
  edge [fontname="Helvetica", fontsize=8.2, color="#0F2742", penwidth=1.3];

  McpStdioServer [fillcolor="#EDF4FC", label="{McpStdioServer|- serverName : String\l- version : String\l- httpPort : int\l|+ startServer() : Promise\<void\>\l+ shutdown() : void\l}"];

  ToolRouter [fillcolor="#EDF4FC", label="{ToolRouter|- handlers : Map\<String, Function\>\l|+ registerTools(server : McpServer) : int\l+ addMemoryInternal(args : Object) : Promise\<Object\>\l+ saveConversationInsights(args : Object) : Promise\<Object\>\l+ executeToolInternal(name : String, args : Object) : Promise\<Object\>\l}"];

  SecretScanner [fillcolor="#E6F4F3", color="#0D7A75", label="{SecretScanner|- credentialPatterns : RegExp[]\l|+ scanAndSanitize(text : String) : ScanResult\l+ redactSecrets(text : String) : String\l}"];

  EmbeddingEngine [fillcolor="#E6F4F3", color="#0D7A75", label="{EmbeddingEngine|+ EMBED_DIM : int = 384\l- modelId : String = \"all-MiniLM-L6-v2\"\l|+ generateEmbedding(text : String) : Promise\<Float32Array\>\l- deterministicFallback(text : String) : Float32Array\l}"];

  ContradictionDetector [fillcolor="#FFF8E6", color="#D9822B", label="{ContradictionDetector|- cosThreshold : float = 0.70\l- antonymPairs : String[][]\l|+ evaluateContradictionPair(oldText : String, newText : String, sim : float) : RuleResult\l}"];

  HybridSearchEngine [fillcolor="#E6F4F3", color="#0D7A75", label="{HybridSearchEngine|- rrfK : int = 60\l- cache : LRUCache\l|+ searchRRF(query : String, limit : int, opts : Object) : Promise\<MemoryHit[]\>\l+ searchHybrid(query : String, limit : int) : Promise\<MemoryHit[]\>\l+ getOptimizedContext(query : String, maxTokens : int) : Promise\<ContextResult\>\l}"];

  MemoryRepository [fillcolor="#EAF7EE", color="#2E8540", label="{MemoryRepository|+ WORKSPACE_ID : String\l- db : SQLiteDatabase\l|+ insertMemory(content : String, score : float, prov : Object, ns : String) : int\l+ insertVector(id : int, vec : Float32Array) : void\l+ searchKeyword(query : String, limit : int, ns : String) : Row[]\l+ searchVector(vec : Float32Array, k : int, ns : String) : Row[]\l+ getMemoriesAsOf(timestampMs : long, ns : String, limit : int) : MemoryRecord[]\l+ logContradiction(oldId : int, newId : int, reason : String) : void\l+ purgeWorkspaceData(opts : Object) : PurgeReport\l}"];

  MemoryRecord [fillcolor="#FFFFFF", label="{MemoryRecord|+ id : int\l+ workspace_id : String\l+ content : String\l+ summary : String\l+ valid_from : long\l+ valid_until : long?\l+ assertion_time : long\l+ importance_score : float\l+ namespace : String\l|+ isCurrentlyValid() : boolean\l+ isValidAt(timestampMs : long) : boolean\l}"];

  AttestationLedger [fillcolor="#FFF8E6", color="#D9822B", label="{AttestationLedger|- keysDir : String\l|+ initializeKeys() : void\l+ createAttestation(query : String, hits : MemoryHit[], agentId : String) : Attestation\l+ verifyChainIntegrity(attestationId : String?) : VerifyReport\l}"];

  McpStdioServer -> ToolRouter [arrowhead=diamond, dir=back, headlabel="1", taillabel="1", label=" owns"];
  ToolRouter -> SecretScanner [arrowhead=vee, headlabel="1", taillabel="1", label=" uses"];
  ToolRouter -> EmbeddingEngine [arrowhead=vee, headlabel="1", taillabel="1", label=" uses"];
  ToolRouter -> ContradictionDetector [arrowhead=vee, headlabel="1", taillabel="1", label=" invokes"];
  ToolRouter -> HybridSearchEngine [arrowhead=vee, headlabel="1", taillabel="1", label=" delegates"];
  ToolRouter -> MemoryRepository [arrowhead=vee, headlabel="1", taillabel="1", label=" writes/reads"];
  HybridSearchEngine -> EmbeddingEngine [arrowhead=vee, label=" embeds query"];
  HybridSearchEngine -> MemoryRepository [arrowhead=vee, label=" queries BM25 + KNN"];
  HybridSearchEngine -> AttestationLedger [arrowhead=vee, label=" signs results"];
  MemoryRepository -> MemoryRecord [arrowhead=diamond, dir=back, headlabel="0..*", taillabel="1", label=" manages"];
  AttestationLedger -> MemoryRepository [arrowhead=vee, label=" persists chain"];
}
"""
    run_dot(dot, 'class')


def build_erd():
    dot = r"""
digraph ERD {
  rankdir=LR;
  bgcolor="white";
  pad="0.25";
  nodesep="0.65";
  ranksep="1.05";
  node [shape=plain, fontname="Helvetica", fontsize=9];
  edge [color="#0F2742", penwidth=1.5, fontname="Helvetica", fontsize=8.5];

  memories [label=<
    <TABLE BORDER="1" CELLBORDER="0" CELLSPACING="0" CELLPADDING="5" COLOR="#0F2742" BGCOLOR="#FAFBFD">
      <TR><TD BGCOLOR="#0F2742" ALIGN="CENTER" COLSPAN="2"><FONT COLOR="white"><B>memories</B></FONT></TD></TR>
      <TR><TD ALIGN="LEFT"><B>PK</B> id</TD><TD ALIGN="LEFT">INTEGER</TD></TR>
      <TR><TD ALIGN="LEFT"><B>FK</B> parent_id</TD><TD ALIGN="LEFT">INTEGER NULL</TD></TR>
      <TR><TD ALIGN="LEFT">workspace_id</TD><TD ALIGN="LEFT">TEXT NOT NULL</TD></TR>
      <TR><TD ALIGN="LEFT">namespace</TD><TD ALIGN="LEFT">TEXT DEFAULT 'shared'</TD></TR>
      <TR><TD ALIGN="LEFT">content</TD><TD ALIGN="LEFT">TEXT NOT NULL</TD></TR>
      <TR><TD ALIGN="LEFT">summary</TD><TD ALIGN="LEFT">TEXT</TD></TR>
      <TR><TD ALIGN="LEFT">importance_score</TD><TD ALIGN="LEFT">REAL DEFAULT 1.0</TD></TR>
      <TR><TD ALIGN="LEFT">valid_from</TD><TD ALIGN="LEFT">INTEGER NOT NULL</TD></TR>
      <TR><TD ALIGN="LEFT">valid_until</TD><TD ALIGN="LEFT">INTEGER NULL</TD></TR>
      <TR><TD ALIGN="LEFT">assertion_time</TD><TD ALIGN="LEFT">INTEGER NOT NULL</TD></TR>
      <TR><TD ALIGN="LEFT">created_at</TD><TD ALIGN="LEFT">INTEGER NOT NULL</TD></TR>
      <TR><TD ALIGN="LEFT">last_accessed</TD><TD ALIGN="LEFT">INTEGER NOT NULL</TD></TR>
      <TR><TD ALIGN="LEFT">access_count</TD><TD ALIGN="LEFT">INTEGER DEFAULT 0</TD></TR>
    </TABLE>
  >];

  memories_fts [label=<
    <TABLE BORDER="1" CELLBORDER="0" CELLSPACING="0" CELLPADDING="5" COLOR="#0D7A75" BGCOLOR="#E6F4F3">
      <TR><TD BGCOLOR="#0D7A75" ALIGN="CENTER" COLSPAN="2"><FONT COLOR="white"><B>memories_fts (FTS5 Virtual)</B></FONT></TD></TR>
      <TR><TD ALIGN="LEFT"><B>PK,FK</B> rowid</TD><TD ALIGN="LEFT">INTEGER (memories.id)</TD></TR>
      <TR><TD ALIGN="LEFT">content</TD><TD ALIGN="LEFT">TEXT (porter unicode61)</TD></TR>
    </TABLE>
  >];

  memories_vec [label=<
    <TABLE BORDER="1" CELLBORDER="0" CELLSPACING="0" CELLPADDING="5" COLOR="#0D7A75" BGCOLOR="#E6F4F3">
      <TR><TD BGCOLOR="#0D7A75" ALIGN="CENTER" COLSPAN="2"><FONT COLOR="white"><B>memories_vec (sqlite-vec)</B></FONT></TD></TR>
      <TR><TD ALIGN="LEFT"><B>PK,FK</B> rowid</TD><TD ALIGN="LEFT">INTEGER (memories.id)</TD></TR>
      <TR><TD ALIGN="LEFT">embedding</TD><TD ALIGN="LEFT">FLOAT[384]</TD></TR>
    </TABLE>
  >];

  contradictions [label=<
    <TABLE BORDER="1" CELLBORDER="0" CELLSPACING="0" CELLPADDING="5" COLOR="#D9822B" BGCOLOR="#FFF8E6">
      <TR><TD BGCOLOR="#D9822B" ALIGN="CENTER" COLSPAN="2"><FONT COLOR="white"><B>contradictions</B></FONT></TD></TR>
      <TR><TD ALIGN="LEFT"><B>PK</B> id</TD><TD ALIGN="LEFT">INTEGER</TD></TR>
      <TR><TD ALIGN="LEFT"><B>FK</B> old_memory_id</TD><TD ALIGN="LEFT">INTEGER NOT NULL</TD></TR>
      <TR><TD ALIGN="LEFT"><B>FK</B> new_memory_id</TD><TD ALIGN="LEFT">INTEGER NOT NULL</TD></TR>
      <TR><TD ALIGN="LEFT">workspace_id</TD><TD ALIGN="LEFT">TEXT NOT NULL</TD></TR>
      <TR><TD ALIGN="LEFT">reason</TD><TD ALIGN="LEFT">TEXT</TD></TR>
      <TR><TD ALIGN="LEFT">detected_at</TD><TD ALIGN="LEFT">INTEGER NOT NULL</TD></TR>
    </TABLE>
  >];

  provenance [label=<
    <TABLE BORDER="1" CELLBORDER="0" CELLSPACING="0" CELLPADDING="5" COLOR="#2E8540" BGCOLOR="#EAF7EE">
      <TR><TD BGCOLOR="#2E8540" ALIGN="CENTER" COLSPAN="2"><FONT COLOR="white"><B>provenance</B></FONT></TD></TR>
      <TR><TD ALIGN="LEFT"><B>PK</B> id</TD><TD ALIGN="LEFT">INTEGER</TD></TR>
      <TR><TD ALIGN="LEFT"><B>FK</B> memory_id</TD><TD ALIGN="LEFT">INTEGER NOT NULL</TD></TR>
      <TR><TD ALIGN="LEFT">workspace_id</TD><TD ALIGN="LEFT">TEXT NOT NULL</TD></TR>
      <TR><TD ALIGN="LEFT">source_type</TD><TD ALIGN="LEFT">TEXT NOT NULL</TD></TR>
      <TR><TD ALIGN="LEFT">source_id</TD><TD ALIGN="LEFT">TEXT NULL</TD></TR>
      <TR><TD ALIGN="LEFT">confidence</TD><TD ALIGN="LEFT">REAL DEFAULT 1.0</TD></TR>
      <TR><TD ALIGN="LEFT">created_at</TD><TD ALIGN="LEFT">INTEGER NOT NULL</TD></TR>
    </TABLE>
  >];

  attestations [label=<
    <TABLE BORDER="1" CELLBORDER="0" CELLSPACING="0" CELLPADDING="5" COLOR="#0F2742" BGCOLOR="#EDF4FC">
      <TR><TD BGCOLOR="#0F2742" ALIGN="CENTER" COLSPAN="2"><FONT COLOR="white"><B>attestations (Hash-Chained Audit)</B></FONT></TD></TR>
      <TR><TD ALIGN="LEFT"><B>PK</B> attestation_id</TD><TD ALIGN="LEFT">TEXT (UUID)</TD></TR>
      <TR><TD ALIGN="LEFT">workspace_id</TD><TD ALIGN="LEFT">TEXT NOT NULL</TD></TR>
      <TR><TD ALIGN="LEFT">query</TD><TD ALIGN="LEFT">TEXT (SHA-256 / Redacted)</TD></TR>
      <TR><TD ALIGN="LEFT">memories_retrieved</TD><TD ALIGN="LEFT">TEXT (JSON [{id,hash,score}])</TD></TR>
      <TR><TD ALIGN="LEFT">agent_id</TD><TD ALIGN="LEFT">TEXT NULL</TD></TR>
      <TR><TD ALIGN="LEFT">timestamp</TD><TD ALIGN="LEFT">TEXT (ISO-8601)</TD></TR>
      <TR><TD ALIGN="LEFT">previous_hash</TD><TD ALIGN="LEFT">TEXT NULL (SHA-256)</TD></TR>
      <TR><TD ALIGN="LEFT">signature</TD><TD ALIGN="LEFT">TEXT NOT NULL (Ed25519)</TD></TR>
      <TR><TD ALIGN="LEFT">hash</TD><TD ALIGN="LEFT">TEXT NOT NULL (SHA-256)</TD></TR>
    </TABLE>
  >];

  memories -> memories [label="versions (parent_id)\n0..1 -> 0..*", dir=both, arrowtail=teeodot, arrowhead=crowodot];
  memories -> memories_fts [label="1 : 0..1 indexed in", dir=both, arrowtail=teetee, arrowhead=teeodot];
  memories -> memories_vec [label="1 : 0..1 embedded in", dir=both, arrowtail=teetee, arrowhead=teeodot];
  memories -> provenance [label="1 : 0..* attributed by", dir=both, arrowtail=teetee, arrowhead=crowodot];
  memories -> contradictions [label="1 : 0..* superseded / superseding", dir=both, arrowtail=teetee, arrowhead=crowodot];
  attestations -> attestations [label="previous_hash\n0..1 -> 0..1", dir=both, arrowtail=teeodot, arrowhead=teeodot];
}
"""
    run_dot(dot, 'data-model-relational')


def build_component_and_arch():
    comp_dot = r"""
digraph ComponentDiagram {
  rankdir=TB;
  bgcolor="white";
  pad="0.25";
  nodesep="0.6";
  ranksep="0.8";
  node [shape=component, fontname="Helvetica", fontsize=9.5, style=filled, color="#0F2742", penwidth=1.5];
  edge [fontname="Helvetica", fontsize=8.5, color="#0F2742", penwidth=1.3];

  subgraph cluster_clients {
    label="External MCP Clients (Host Processes)";
    fontname="Helvetica-Bold"; fontsize=10; color="#6B7C93"; style="dashed,rounded";
    ClaudeDesktop [fillcolor="#EDF4FC", label="«component»\nClaude Desktop App"];
    IDEs [fillcolor="#EDF4FC", label="«component»\nCursor / VS Code / Antigravity"];
    CLIInit [fillcolor="#EDF4FC", label="«component»\nCLI Setup & Benchmark Runner\n(bin/init.js, bench)"];
  }

  MCPInterface [shape=circle, width=0.35, fixedsize=true, label="", fillcolor="#0D7A75", color="#0D7A75"];

  subgraph cluster_persyst {
    label="Persyst Local MCP Server Process (Node.js v20+)";
    fontname="Helvetica-Bold"; fontsize=10.5; color="#0F2742"; style="rounded"; bgcolor="#FAFBFD";

    Router [fillcolor="#E6F4F3", color="#0D7A75", label="«component»\nMCP Stdio & Tool Router\n(src/server.js, src/tools.js)"];
    WritePipe [fillcolor="#FFF8E6", color="#D9822B", label="«component»\nWrite & Governance Pipeline\nSecretScanner + ContradictionDetector"];
    ReadPipe [fillcolor="#E6F4F3", color="#0D7A75", label="«component»\nHybrid RRF Read Pipeline\nBM25 + Vector + Validity Filter"];
    AuditComp [fillcolor="#FFF8E6", color="#D9822B", label="«component»\nCryptographic Audit Engine\nEd25519 + SHA-256 Chain"];
    ONNXComp [fillcolor="#EAF7EE", color="#2E8540", label="«component»\nLocal Embedding Engine\nall-MiniLM-L6-v2 (ONNX CPU)"];
    StorageComp [fillcolor="#EAF7EE", color="#2E8540", label="«component»\nBi-Temporal Storage Engine\nbetter-sqlite3-multiple-ciphers\n+ FTS5 + sqlite-vec"];
  }

  DBFile [shape=cylinder, style=filled, fillcolor="#EDF4FC", color="#0F2742",
          label="Encrypted Workspace SQLite\n(~/.scopekeep/workspaces/<id>/scopekeep.db)"];

  ClaudeDesktop -> MCPInterface [style=dashed, arrowhead=vee, label="JSON-RPC 2.0\n(stdio)"];
  IDEs -> MCPInterface [style=dashed, arrowhead=vee, label="JSON-RPC 2.0\n(stdio)"];
  CLIInit -> Router [style=dashed, arrowhead=vee, label="config & eval"];
  MCPInterface -> Router [ arrowhead=none, penwidth=2.0, color="#0D7A75", label="IMcpStdio"];

  Router -> WritePipe [label="add_memory /\nsave_conversation_insights"];
  Router -> ReadPipe [label="search_memories (RRF) /\nget_memories_as_of"];
  Router -> AuditComp [label="verify_attestation"];

  WritePipe -> ONNXComp [label="embed(384-d)"];
  ReadPipe -> ONNXComp [label="embed(query)"];
  WritePipe -> StorageComp [label="ACID write +\nclose valid_until"];
  ReadPipe -> StorageComp [label="FTS5 BM25 +\nsqlite-vec KNN"];
  ReadPipe -> AuditComp [label="sign retrieval"];
  AuditComp -> StorageComp [label="append chain"];
  StorageComp -> DBFile [label="AES-256 WAL I/O"];
}
"""
    run_dot(comp_dot, 'component')

    # Layered Architecture + Package Diagram
    layered_dot = r"""
digraph LayeredArch {
  rankdir=TB;
  bgcolor="white";
  pad="0.2";
  nodesep="0.4";
  ranksep="0.55";
  node [shape=box, style="filled,rounded", fontname="Helvetica", fontsize=9.5, penwidth=1.5];
  edge [color="#0F2742", penwidth=1.4];

  L1 [fillcolor="#EDF4FC", color="#0F2742", width=8.5,
      label="Layer 1: Protocol & Client Interface Layer\nMCP Stdio Transport (JSON-RPC 2.0)  |  CLI Commands (init, doctor, status, export)  |  Optional Auth Loopback Gateway"];
  L2 [fillcolor="#FFF8E6", color="#D9822B", width=8.5,
      label="Layer 2: Memory Governance & Security Layer\nSecret & PII Redactor  |  Workspace Root Hash Boundary  |  Two-Stage Contradiction & Supersession Detector  |  Ed25519 Attestation Signer"];
  L3 [fillcolor="#E6F4F3", color="#0D7A75", width=8.5,
      label="Layer 3: Hybrid Retrieval & Temporal Reasoning Layer\nFTS5 Porter BM25 Ranker  |  all-MiniLM-L6-v2 ONNX Embedder  |  Reciprocal Rank Fusion (k = 60)  |  Bi-Temporal Validity Filter (current & as-of-T)"];
  L4 [fillcolor="#EAF7EE", color="#2E8540", width=8.5,
      label="Layer 4: Embedded Encrypted Persistence Layer\nSQLite (WAL Mode, AES-256 via SQLCipher)  |  memories  |  memories_fts  |  memories_vec (384-d)  |  contradictions  |  provenance  |  attestations"];

  L1 -> L2 [label=" validated tool requests"];
  L2 -> L3 [label=" sanitized text & temporal rules"];
  L3 -> L4 [label=" transactional SQL & vector KNN"];
}
"""
    run_dot(layered_dot, 'arch-layered')

    pkg_dot = r"""
digraph PackageDiagram {
  rankdir=TB;
  bgcolor="white";
  pad="0.25";
  node [shape=tab, style=filled, fontname="Helvetica", fontsize=9.5, penwidth=1.5, color="#0F2742"];
  edge [style=dashed, arrowhead=vee, color="#0F2742", fontname="Helvetica", fontsize=8.5];

  Entry [fillcolor="#EDF4FC", label="«package»\ncli & bootstrap\n(index.js, bin/init.js, bin/diagnostics.js, bin/privacy.js)"];
  Transport [fillcolor="#E6F4F3", color="#0D7A75", label="«package»\nmcp-interface\n(src/server.js, src/tools.js, src/sdk.js)"];
  Retrieval [fillcolor="#E6F4F3", color="#0D7A75", label="«package»\nhybrid-retrieval\n(src/search.js, src/embeddings.js, src/cache.js)"];
  Governance [fillcolor="#FFF8E6", color="#D9822B", label="«package»\ntemporal-governance\n(src/contradiction-detector.js, src/secret-scanner.js, src/attestation.js)"];
  Storage [fillcolor="#EAF7EE", color="#2E8540", label="«package»\nbitemporal-storage\n(src/database.js, src/paths.js, src/setup-wasm.js)"];
  EvalPkg [fillcolor="#F7F9FB", color="#6B7C93", label="«package»\nevaluation-suite\n(test/*, Express.js benchmark & metrics runner)"];

  Entry -> Transport [label="«import»"];
  Entry -> Storage [label="«import»"];
  Transport -> Retrieval [label="«import»"];
  Transport -> Governance [label="«import»"];
  Transport -> Storage [label="«import»"];
  Retrieval -> Storage [label="«import»"];
  Retrieval -> Governance [label="«import»"];
  Governance -> Storage [label="«import»"];
  EvalPkg -> Retrieval [label="«evaluate»"];
  EvalPkg -> Governance [label="«evaluate»"];
}
"""
    run_dot(pkg_dot, 'package')


def build_conceptual_arch():
    fig, ax = plt.subplots(figsize=(12.5, 6.8))
    ax.set_xlim(0, 12.5)
    ax.set_ylim(0, 6.8)
    ax.axis('off')

    def box(x, y, w, h, title, body, fc, ec):
        b = FancyBboxPatch((x, y), w, h, boxstyle='round,pad=0.06,rounding_size=0.14',
                           facecolor=fc, edgecolor=ec, lw=1.8)
        ax.add_patch(b)
        ax.text(x + w / 2, y + h - 0.30, title, ha='center', va='center', fontsize=10, fontweight='bold', color=ec)
        ax.text(x + w / 2, y + (h - 0.42) / 2, body, ha='center', va='center', fontsize=8.6, color=INK)

    box(3.4, 5.55, 5.7, 0.98, 'AI Coding Agents & MCP Clients',
        'Claude Desktop App  •  Cursor  •  Antigravity IDE  •  VS Code', BLUE_LIGHT, NAVY)

    outer = FancyBboxPatch((0.8, 1.85), 10.9, 3.05, boxstyle='round,pad=0.08,rounding_size=0.16',
                           facecolor='#FAFBFD', edgecolor=NAVY, lw=2.0)
    ax.add_patch(outer)
    ax.text(6.25, 4.62, 'Persyst Local MCP Server (Node.js v20+, Zero Cloud Egress)',
            ha='center', va='center', fontsize=11, fontweight='bold', color=NAVY)

    box(1.15, 2.15, 3.15, 2.15, 'WRITE PATH (M1 + M3)',
        '1. Secret & PII Scanner\n2. MiniLM 384-d Embedding\n3. Stage 1: Top-20 cos > 0.70\n4. Stage 2: Polarity / Antonym /\n   Slot Supersession (close valid_until)',
        AMBER_LIGHT, AMBER_BORDER)
    box(4.65, 2.15, 3.20, 2.15, 'READ PATH (M2)',
        '1. Independent FTS5 BM25\n2. Independent sqlite-vec KNN\n3. Reciprocal Rank Fusion (k=60)\n4. Bi-Temporal Validity Filter\n   (valid_until IS NULL or as-of T)',
        TEAL_LIGHT, TEAL)
    box(8.20, 2.15, 3.15, 2.15, 'AUDIT & EVAL (M1 + M4)',
        '1. Canonical Query + Hit Hash\n2. Ed25519 Digital Signature\n3. SHA-256 Tamper-Evident Chain\n4. 3-Mode Benchmark Suite\n   (BM25 vs Vector vs Hybrid RRF)',
        BLUE_LIGHT, NAVY)

    box(1.6, 0.30, 9.3, 1.08, 'ENCRYPTED SINGLE-FILE SQLITE STORE (AES-256 at rest, WAL Mode)',
        'memories (text, valid_from, valid_until, assertion_time)  |  memories_fts (Porter BM25)  |  memories_vec (384-d)  |  contradictions  |  provenance  |  attestations',
        GREEN_LIGHT, GREEN_BORDER)

    ax.annotate('', xy=(6.25, 4.92), xytext=(6.25, 5.55),
                arrowprops=dict(arrowstyle='<->', color=NAVY, lw=2.0))
    ax.text(6.40, 5.23, 'MCP over stdio (JSON-RPC 2.0)', fontsize=9, fontweight='bold', color=TEAL)

    for cx in [2.72, 6.25, 9.77]:
        ax.annotate('', xy=(cx, 1.40), xytext=(cx, 2.15),
                    arrowprops=dict(arrowstyle='<->', color=GREEN_BORDER, lw=1.7))

    save_fig(fig, 'arch-conceptual')


def build_gantt():
    fig, ax = plt.subplots(figsize=(12.5, 6.2))
    tasks = [
        ('1. Proposal, Scope Calibration & Literature Review (All)', 0, 1.2, GREEN_BORDER, '10% Done'),
        ('2. SRS, SDD, UML Models & Overleaf Chapters 1–3 (All)', 1.0, 1.6, TEAL, '30% Done'),
        ('3. Core MCP MVP: Claude Desktop + RRF + Insight Store (Zain)', 1.2, 1.6, TEAL, '30% Done'),
        ('4. Express.js 400-Commit Extraction & Mining Script (Rayan)', 2.4, 1.6, AMBER_BORDER, '60% Next'),
        ('5. Human Labeling: 50 Queries & Supersession Pairs (Rayan, All)', 3.2, 1.5, AMBER_BORDER, '60% Next'),
        ('6. 3-System Benchmark Runner & CIs (Rehmatullah)', 3.0, 1.8, AMBER_BORDER, '60% Next'),
        ('7. Contradiction Detector Dev-Split Tuning & Error Report (Zain)', 3.8, 1.6, AMBER_BORDER, '60% Next'),
        ('8. Full Temporal & Latency Evaluation + 60% Defense (All)', 4.8, 1.2, NAVY, '60% Milestone'),
        ('9. 3-Task IDE Refactoring Demo & Packaging (All)', 5.8, 1.2, NAVY, '100% Final'),
        ('10. Final Thesis Chapters 4–8, Turnitin & Viva (All)', 6.6, 1.4, NAVY, '100% Final'),
    ]
    months = ['Oct 2026', 'Nov 2026', 'Dec 2026\n(30% Eval)', 'Jan 2027', 'Feb 2027\n(60% Eval)', 'Mar 2027', 'Apr 2027', 'May 2027\n(100% Eval)']

    y_positions = list(range(len(tasks), 0, -1))
    for idx, (label, start, dur, color, status) in enumerate(tasks):
        y = y_positions[idx]
        ax.barh(y, dur, left=start, height=0.56, color=color, alpha=0.88, edgecolor=INK, linewidth=0.8)
        ax.text(start + dur + 0.08, y, status, va='center', ha='left', fontsize=8, fontweight='bold', color=color)

    for m_x, m_label in [(1.1, '10%'), (2.75, '30% Now'), (5.95, '60%'), (7.95, '100%')]:
        ax.axvline(m_x, color='#C93B3B', linestyle='--', lw=1.3, alpha=0.75)

    ax.set_yticks(y_positions)
    ax.set_yticklabels([t[0] for t in tasks], fontsize=8.8, fontweight='bold', color=INK)
    ax.set_xlim(0, 8.8)
    ax.set_xticks(range(8))
    ax.set_xticklabels(months, fontsize=8.8, fontweight='bold', color=NAVY)
    ax.grid(axis='x', linestyle=':', alpha=0.5)
    ax.set_title('Persyst Two-Semester FYP Schedule & Milestone Roadmap (10% -> 30% -> 60% -> 100%)',
                 fontsize=11.5, fontweight='bold', color=NAVY, pad=12)
    ax.spines['top'].set_visible(False)
    ax.spines['right'].set_visible(False)

    save_fig(fig, 'gantt')


def draw_window_frame(ax, title, subtitle):
    ax.set_xlim(0, 12)
    ax.set_ylim(0, 7.2)
    ax.axis('off')
    win = FancyBboxPatch((0.2, 0.2), 11.6, 6.8, boxstyle='round,pad=0.04,rounding_size=0.16',
                         facecolor='#131924', edgecolor='#2E3A4E', lw=2)
    ax.add_patch(win)
    bar = FancyBboxPatch((0.2, 6.38), 11.6, 0.62, boxstyle='round,pad=0.02,rounding_size=0.12',
                         facecolor='#1E2736', edgecolor='#2E3A4E', lw=1.2)
    ax.add_patch(bar)
    for idx, col in enumerate(['#FF5F56', '#FFBD2E', '#27C93F']):
        ax.add_patch(Circle((0.58 + idx * 0.28, 6.69), 0.08, facecolor=col, edgecolor='none'))
    ax.text(6.0, 6.71, title, ha='center', va='center', fontsize=9.8, fontweight='bold', color='#E6EDF3')
    ax.text(11.5, 6.71, subtitle, ha='right', va='center', fontsize=8.2, color='#7DC4C0', fontweight='bold')


def draw_callout(ax, x, y, num):
    """Draw numbered red callout badge matching COMSATS mockup-based requirement notation."""
    ax.add_patch(Circle((x, y), 0.17, facecolor='#B00020', edgecolor='#FFFFFF', lw=1.2, zorder=10))
    ax.text(x, y, str(num), ha='center', va='center', fontsize=8.5, fontweight='bold', color='#FFFFFF', zorder=11)


def draw_uml_3d_node(ax, x, y, w, h, d, stereotype, title, artifacts, fill='#FFFFFF', top_fill='#EEF2F7', side_fill='#DDE4EE'):
    """Draw a crisp UML 2 3D deployment node box matching COMSATS Guidelines Part B."""
    from matplotlib.patches import Polygon
    # Front face
    ax.add_patch(Rectangle((x, y), w, h, facecolor=fill, edgecolor='#1B263B', lw=1.4, zorder=3))
    # Top face
    top = Polygon([[x, y + h], [x + d, y + h + d], [x + w + d, y + h + d], [x + w, y + h]],
                  closed=True, facecolor=top_fill, edgecolor='#1B263B', lw=1.2, zorder=2)
    ax.add_patch(top)
    # Right face
    side = Polygon([[x + w, y], [x + w + d, y + d], [x + w + d, y + h + d], [x + w, y + h]],
                   closed=True, facecolor=side_fill, edgecolor='#1B263B', lw=1.2, zorder=2)
    ax.add_patch(side)
    # Header text
    ax.text(x + w / 2, y + h - 0.25, stereotype, ha='center', va='center', fontsize=8.5, color='#334155', zorder=4)
    ax.text(x + w / 2, y + h - 0.52, title, ha='center', va='center', fontsize=9.8, fontweight='bold', color='#0F172A', zorder=4)
    # Inner artifacts
    n = len(artifacts)
    if n > 0:
        inner_top = y + h - 0.78
        inner_bot = y + 0.14
        slot_h = (inner_top - inner_bot) / n
        for idx, (art_st, art_name) in enumerate(artifacts):
            ay = inner_top - (idx + 1) * slot_h + 0.05
            ah = slot_h - 0.10
            ax.add_patch(Rectangle((x + 0.22, ay), w - 0.44, ah, facecolor='#F8FAFC', edgecolor='#475569', lw=1.0, zorder=4))
            ax.text(x + w / 2, ay + ah * 0.65, art_st, ha='center', va='center', fontsize=7.6, color='#475569', zorder=5)
            ax.text(x + w / 2, ay + ah * 0.30, art_name, ha='center', va='center', fontsize=7.8, fontweight='bold', color='#1E293B', zorder=5)


def build_deployment():
    """UML 2 Deployment Diagram matching COMSATS Guidelines Part B (deployment.pdf style)."""
    fig, ax = plt.subplots(figsize=(12, 7.6))
    ax.set_xlim(0, 12)
    ax.set_ylim(0, 7.6)
    ax.axis('off')

    # Outer dashed boundary: Local Workstation (Zero Cloud Egress)
    ax.add_patch(FancyBboxPatch((0.25, 0.22), 11.5, 7.12, boxstyle='round,pad=0.05',
                                facecolor='#FAFCFF', edgecolor='#1B365D', lw=1.3, ls='--', zorder=1))
    ax.text(0.45, 7.15, '«device» Developer Workstation  (Linux / macOS / Windows • Commodity CPU • Zero Runtime Cloud Egress)',
            fontsize=9.2, fontweight='bold', color='#1B365D', va='center', zorder=4)

    # Top row: Client nodes
    draw_uml_3d_node(ax, 0.55, 5.15, 3.25, 1.55, 0.18,
                     '«client application»', 'Claude Desktop App',
                     [('«artifact»', 'claude_desktop_config.json')],
                     fill='#FFFFFF', top_fill='#EBF3FA', side_fill='#D6E4F2')
    draw_uml_3d_node(ax, 4.30, 5.15, 3.30, 1.55, 0.18,
                     '«client application»', 'AI Coding IDEs',
                     [('«artifact»', 'Cursor / VS Code / Antigravity')],
                     fill='#FFFFFF', top_fill='#EBF3FA', side_fill='#D6E4F2')
    draw_uml_3d_node(ax, 8.10, 5.15, 3.25, 1.55, 0.18,
                     '«client tool»', 'Developer CLI & Test Suite',
                     [('«artifact»', 'bin/init.js, doctor, npm test')],
                     fill='#FFFFFF', top_fill='#EBF3FA', side_fill='#D6E4F2')

    # Center node: Persyst MCP Server Runtime
    draw_uml_3d_node(ax, 2.35, 2.45, 7.15, 1.90, 0.20,
                     '«execution environment»', 'Node.js v20.19+ ESM Process  (Persyst Engine)',
                     [('«artifact» MCP Server & Governance', 'index.js, src/server.js, tools.js, contradiction-detector.js'),
                      ('«artifact» Local ONNX & Native Bindings', 'all-MiniLM-L6-v2 (384-d CPU), better-sqlite3-ciphers, sqlite-vec')],
                     fill='#FFFFFF', top_fill='#E6F4F1', side_fill='#CCE6E1')

    # Bottom row: Local Storage & Git Repo
    draw_uml_3d_node(ax, 0.75, 0.48, 4.95, 1.42, 0.18,
                     '«storage node»', 'Encrypted Local Storage (~/.scopekeep/)',
                     [('«database» AES-256 WAL + FTS5 + Vec', 'workspaces/<hash>/memory.db  |  keys (0600)')],
                     fill='#FFFFFF', top_fill='#FFF4E6', side_fill='#FDE2C4')
    draw_uml_3d_node(ax, 6.40, 0.48, 4.85, 1.42, 0.18,
                     '«storage node»', 'Local Git Repository',
                     [('«artifact» Version History & Corpus', '.git/  (Active Repo / Express.js 400-Commit Corpus)')],
                     fill='#FFFFFF', top_fill='#F1F5F9', side_fill='#E2E8F0')

    # Communication paths
    # Claude Desktop -> Node
    ax.plot([2.18, 4.10], [5.15, 4.55], color='#1B263B', lw=1.4, zorder=2)
    ax.text(2.45, 4.84, 'JSON-RPC 2.0\n(stdio pipe)', ha='center', va='center', fontsize=7.8, style='italic',
            color='#0F172A', bbox=dict(boxstyle='round,pad=0.14', facecolor='#FAFCFF', edgecolor='none'))
    # IDEs -> Node
    ax.plot([5.95, 5.95], [5.15, 4.55], color='#1B263B', lw=1.4, zorder=2)
    ax.text(5.95, 4.84, 'JSON-RPC 2.0\n(stdio pipe)', ha='center', va='center', fontsize=7.8, style='italic',
            color='#0F172A', bbox=dict(boxstyle='round,pad=0.14', facecolor='#FAFCFF', edgecolor='none'))
    # CLI -> Node
    ax.plot([9.72, 7.80], [5.15, 4.55], color='#1B263B', lw=1.4, zorder=2)
    ax.text(9.35, 4.84, 'CLI / node:test\n(local IPC)', ha='center', va='center', fontsize=7.8, style='italic',
            color='#0F172A', bbox=dict(boxstyle='round,pad=0.14', facecolor='#FAFCFF', edgecolor='none'))
    # Node -> SQLite
    ax.plot([4.35, 3.25], [2.45, 2.08], color='#1B263B', lw=1.4, zorder=2)
    ax.text(3.30, 2.26, 'In-process C FFI (SQLCipher + WAL)', ha='center', va='center', fontsize=7.8, style='italic',
            color='#0F172A', bbox=dict(boxstyle='round,pad=0.12', facecolor='#FAFCFF', edgecolor='none'))
    # Node -> Git
    ax.plot([7.55, 8.80], [2.45, 2.08], color='#1B263B', lw=1.4, zorder=2)
    ax.text(8.65, 2.26, 'Read-only git log pipe', ha='center', va='center', fontsize=7.8, style='italic',
            color='#0F172A', bbox=dict(boxstyle='round,pad=0.12', facecolor='#FAFCFF', edgecolor='none'))

    save_fig(fig, 'deployment')


def build_mockups():
    # Mockup M1: Claude Desktop App MCP Integration (Save Insights + Feed Context)
    fig, ax = plt.subplots(figsize=(12, 7.2))
    draw_window_frame(ax, 'Claude Desktop — Connected to Persyst Local MCP Server (stdio)', 'Mock-up M1')

    # Left sidebar
    ax.add_patch(Rectangle((0.35, 0.35), 2.55, 5.9, facecolor='#18202C', edgecolor='#2A3546'))
    ax.text(0.55, 5.95, 'MCP SERVERS (1 Active)', fontsize=8, fontweight='bold', color='#8B949E')
    ax.add_patch(FancyBboxPatch((0.5, 5.25), 2.25, 0.52, boxstyle='round,pad=0.04', facecolor='#133636', edgecolor='#1F8A84'))
    ax.text(0.65, 5.51, '● persyst (stdio • local)\n   19 MCP tools ready', fontsize=7.8, color='#A8F0EC', va='center')
    draw_callout(ax, 2.74, 5.74, 1)
    ax.text(0.55, 4.85, 'RECENT SESSIONS', fontsize=8, fontweight='bold', color='#8B949E')
    ax.text(0.58, 4.45, '▸ Sprint 1: Auth & Vue UI\n▸ Sprint 2: React 19 Migration\n▸ Rate-Limit Refactoring', fontsize=8, color='#C9D1D9', va='top')

    # Chat area: Turn 1 (Saving insights) & Turn 2 (Feeding context in new session)
    ax.add_patch(FancyBboxPatch((3.15, 4.75), 8.4, 1.32, boxstyle='round,pad=0.05', facecolor='#1F2937', edgecolor='#374151'))
    ax.text(3.35, 5.85, 'Session 1 — Developer Prompt:', fontsize=8.3, fontweight='bold', color='#93C5FD')
    ax.text(3.35, 5.52, '"We migrated the dashboard from Vue 3 to React 19 and set getUserById rate limit to 60 req/min."',
            fontsize=8.2, color='#F3F4F6', va='top')
    ax.text(3.35, 4.95, '⚙ MCP Auto-Save: save_conversation_insights(...) → ✓ Stored #204, Superseded #101 (Vue 3)',
            fontsize=7.6, color='#6EE7B7', fontweight='bold')
    draw_callout(ax, 11.48, 5.96, 2)

    ax.add_patch(FancyBboxPatch((3.15, 2.55), 8.4, 1.98, boxstyle='round,pad=0.05', facecolor='#172332', edgecolor='#1D4ED8'))
    ax.text(3.35, 4.30, 'Session 2 (New Chat) — Developer Prompt:', fontsize=8.3, fontweight='bold', color='#93C5FD')
    ax.text(3.35, 4.02, '"Add a profile card component and check our getUserById rate limit."', fontsize=8.3, color='#F3F4F6')
    ax.text(3.35, 3.65, '⚙ MCP Auto-Recall: search_memories(query="dashboard framework getUserById", mode="rrf")',
            fontsize=7.6, color='#FCD34D', fontweight='bold')
    ax.text(3.35, 3.30, '   ↳ Fed to Claude: [#204] Decision: Frontend migrated to React 19  (RRF=0.0325, valid_until=NULL)\n'
                        '                    [#205] Config: getUserById enforces 60 req/min  (BM25 #1 + Vec #2, Signed ✓)\n'
                        '   ↳ Excluded stale memory [#101] "Vue 3" (closed valid_until = 2026-12-02T09:14Z)',
            fontsize=7.6, color='#D1FAE5', va='top', family='monospace')
    draw_callout(ax, 11.48, 4.42, 3)

    ax.add_patch(FancyBboxPatch((3.15, 0.45), 8.4, 1.88, boxstyle='round,pad=0.05', facecolor='#1B2533', edgecolor='#2E8540'))
    ax.text(3.35, 2.08, 'Claude Response (Grounded in Persyst Local Memory):', fontsize=8.3, fontweight='bold', color='#86EFAC')
    ax.text(3.35, 1.75, '"Using your active React 19 setup (superseding the retired Vue 3 config) and respecting the\n'
                        '60 req/min rate limit on getUserById, here is the ProfileCard.tsx component..."',
            fontsize=8.3, color='#E5E7EB', va='top')
    ax.text(3.35, 0.72, '[Local SQLite AES-256 Encrypted  •  Zero Cloud Egress  •  Attestation #a9f3e2fa Verified]',
            fontsize=7.8, color='#7DC4C0', fontweight='bold')
    draw_callout(ax, 11.48, 2.22, 4)

    save_fig(fig, 'mockup-m1')

    # Mockup M2: Bi-Temporal Supersession, Time-Travel & Cryptographic Audit CLI View
    fig, ax = plt.subplots(figsize=(12, 7.2))
    draw_window_frame(ax, 'Persyst CLI & MCP Inspector — Bi-Temporal Time-Travel & Audit Verification', 'Mock-up M2')

    term_lines = [
        ('$ node index.js status', '#60A5FA'),
        ('Persyst / ScopeKeep 3.0  |  Workspace: ws_e2c760b2deaedbf0eb51  |  AES-256 Encryption: ENABLED', '#D1D5DB'),
        ('Memories: 31 active, 4 superseded (archived)  |  Capture: off  |  Claude Desktop MCP: configured', '#6EE7B7'),
        ('', '#D1D5DB'),
        ('> MCP Tool: get_memory_history({ query: "dashboard framework" })', '#FCD34D'),
        ('  Version 1 [#101]: "Decision: Frontend uses Vue 3 for dashboard components."', '#FCA5A5'),
        ('     valid_from: 2026-10-15T09:00:00Z  |  valid_until: 2026-12-02T09:14:22Z  [SUPERSEDED by #204]', '#FCA5A5'),
        ('  Version 2 [#204]: "Decision: Frontend migrated to React 19 for dashboard components."', '#86EFAC'),
        ('     valid_from: 2026-12-02T09:14:22Z  |  valid_until: NULL  [ACTIVE CURRENT STATE]', '#86EFAC'),
        ('', '#D1D5DB'),
        ('> MCP Tool: get_memories_as_of({ as_of: "2026-11-01T00:00:00Z" })', '#FCD34D'),
        ('  ✓ Reconstructed point-in-time state @ 2026-11-01: Returns [#101] "Frontend uses Vue 3"', '#93C5FD'),
        ('', '#D1D5DB'),
        ('> MCP Tool: verify_attestation({ attestation_id: "2c87606f-3259-413c-84ff-003664c6e7eb" })', '#FCD34D'),
        ('  ✓ Ed25519 Signature: VALID   |   SHA-256 Previous-Hash Link: VERIFIED (Genesis -> Head intact)', '#6EE7B7'),
    ]
    y = 5.95
    for line, col in term_lines:
        ax.text(0.55, y, line, fontsize=8.3, color=col, family='monospace', va='center')
        y -= 0.37
    draw_callout(ax, 11.42, 5.95, 1)
    draw_callout(ax, 11.42, 4.47, 2)
    draw_callout(ax, 11.42, 2.25, 3)
    draw_callout(ax, 11.42, 1.14, 4)

    save_fig(fig, 'mockup-m2')

    # Mockup M3: 3-System Benchmark & Diagnostic Suite View
    fig, ax = plt.subplots(figsize=(12, 7.2))
    draw_window_frame(ax, 'Persyst Evaluation Runner — BM25 vs Vector vs Hybrid RRF (k = 60)', 'Mock-up M3')

    bench_lines = [
        ('$ npm run test:smoke && node index.js doctor', '#60A5FA'),
        ('PASS  Node.js v26.13.1 (>=20.19)   |   PASS  SQLite WAL & Quick-Check   |   PASS  AES-256 Encryption', '#6EE7B7'),
        ('PASS  Portable MCP Boundary        |   PASS  Secret Redactor (18/18)    |   PASS  RRF Retrieval Pipeline', '#6EE7B7'),
        ('', '#D1D5DB'),
        ('=== PERSYST RETRIEVAL & TEMPORAL EVALUATION HARNESS (RRF k = 60) ===', '#FCD34D'),
        ('Corpus: Express.js Git History (Target: 400 commits, 25 Lexical + 25 Semantic Queries, 30/70 Split)', '#D1D5DB'),
        ('--------------------------------------------------------------------------------------------------', '#6B7280'),
        ('System Mode           | Lexical Recall@5 | Semantic Recall@5 | Overall MRR@5 | Stale Leakage | p50 Latency', '#93C5FD'),
        ('--------------------------------------------------------------------------------------------------', '#6B7280'),
        ('1. FTS5 BM25-Only     | Exact ID Strong  | Paraphrase Weak   | Baseline 1    | Filtered (0%) |   < 2.0 ms', '#E5E7EB'),
        ('2. sqlite-vec Only    | Blurs Exact IDs  | Paraphrase Strong | Baseline 2    | Filtered (0%) |   < 8.5 ms', '#E5E7EB'),
        ('3. Persyst Hybrid RRF | Combines Both    | Combines Both     | Fused RRF     | Filtered (0%) |  < 11.0 ms', '#86EFAC'),
        ('--------------------------------------------------------------------------------------------------', '#6B7280'),
        ('[30% Status] Core RRF + M3 Supersession + MCP Harness READY  |  [60% Next] Full 400-Commit Labeled Run', '#7DC4C0'),
    ]
    y = 5.95
    for line, col in bench_lines:
        ax.text(0.52, y, line, fontsize=8.0, color=col, family='monospace', va='center')
        y -= 0.39
    draw_callout(ax, 11.48, 5.95, 1)
    draw_callout(ax, 11.48, 4.00, 2)
    draw_callout(ax, 11.48, 2.05, 3)

    save_fig(fig, 'mockup-m3')


if __name__ == '__main__':
    build_usecase()
    build_ssd()
    build_sequence()
    build_activity()
    build_state()
    build_class()
    build_erd()
    build_component_and_arch()
    build_conceptual_arch()
    build_deployment()
    build_gantt()
    build_mockups()
    print('\nAll 16 diagram sets (PDF + 300-DPI PNG) generated successfully in:', OUT_DIR)
