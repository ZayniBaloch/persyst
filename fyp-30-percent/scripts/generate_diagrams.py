#!/usr/bin/env python3
"""
Best-in-Class Vector UML 2.5, ERD, Architecture, Gantt & UI Mock-Up Generator
for the Persyst 30% FYP Evaluation (COMSATS University Islamabad, Abbottabad Campus).

Generates precision SVG diagrams compiled via rsvg-convert (Cairo + Pango + HarfBuzz)
into both lossless vector .pdf (for Overleaf LaTeX) and 3x high-DPI .png (for PPTX).
"""

import html
import os
import re
import subprocess

OUT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'figures'))
os.makedirs(OUT_DIR, exist_ok=True)

# ---------------------------------------------------------------------------
# Unified Academic / COMSATS-Harmonized Design Palette
# ---------------------------------------------------------------------------
FONT_SANS = "Inter, DejaVu Sans, sans-serif"
FONT_MONO = "JetBrainsMono Nerd Font, DejaVu Sans Mono, monospace"

NAVY = "#142B55"
NAVY_DARK = "#0D1E3D"
NAVY_SOFT = "#E6EFFA"
BLUE = "#1D4ED8"
BLUE_LIGHT = "#EBF3FF"
BLUE_BORDER = "#1E40AF"

TEAL = "#0B5D56"
TEAL_LIGHT = "#E6FAF5"
TEAL_BORDER = "#0F766E"

AMBER = "#9A3412"
AMBER_LIGHT = "#FEF6E4"
AMBER_BORDER = "#B45309"

GREEN = "#14532D"
GREEN_LIGHT = "#E9FBF0"
GREEN_BORDER = "#15803D"

RED = "#B91C1C"
RED_LIGHT = "#FEECEC"
RED_BORDER = "#B91C1C"

PURPLE = "#4C1D95"
PURPLE_LIGHT = "#F1EDFF"
PURPLE_BORDER = "#6D28D9"

NOTE_BG = "#FEF3C7"
NOTE_BORDER = "#B45309"

SLATE_BG = "#F4F7FB"
SLATE_ALT = "#E9EEF5"
SLATE_BORDER = "#94A3B8"
INK = "#020617"
MUTED = "#1E293B"
SUBTLE = "#334155"

PPTX_FIG_DIR = os.path.join(OUT_DIR, "pptx")
os.makedirs(PPTX_FIG_DIR, exist_ok=True)


def esc(s: str) -> str:
    return html.escape(str(s), quote=True)


class SvgCanvas:
    """Clean, declarative SVG builder with authentic UML 2.5 vector primitives."""

    def __init__(self, width: int, height: int, bg: str = "#FFFFFF"):
        self.w = width
        self.h = height
        self.bg = bg
        self.banner_parts = []
        self.parts = []

    def add(self, raw: str):
        self.parts.append(raw)

    @staticmethod
    def _sw(sw: float, stroke: str) -> float:
        if stroke == "none" or sw <= 0:
            return sw
        return round(max(sw * 1.28, 1.45), 2)

    def defs(self) -> str:
        markers = []
        for name, color in [
            ("navy", NAVY),
            ("blue", BLUE),
            ("teal", TEAL),
            ("amber", AMBER),
            ("green", GREEN),
            ("red", RED),
            ("muted", MUTED),
            ("ink", INK),
        ]:
            # Solid filled UML arrowhead
            markers.append(
                f'<marker id="arr-{name}" viewBox="0 0 12 12" refX="10.5" refY="6" '
                f'markerWidth="9.5" markerHeight="9.5" orient="auto-start-reverse">'
                f'<path d="M 1 1.3 L 11.2 6 L 1 10.7 z" fill="{color}"/></marker>'
            )
            # Open V UML arrowhead (return / async / include / extend / state)
            markers.append(
                f'<marker id="open-{name}" viewBox="0 0 12 12" refX="10" refY="6" '
                f'markerWidth="10" markerHeight="10" orient="auto-start-reverse">'
                f'<path d="M 1.5 1.5 L 10.5 6 L 1.5 10.5" fill="none" '
                f'stroke="{color}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></marker>'
            )
            # Filled UML composition diamond
            markers.append(
                f'<marker id="comp-{name}" viewBox="0 0 16 12" refX="1" refY="6" '
                f'markerWidth="14" markerHeight="11" orient="auto">'
                f'<path d="M 1 6 L 8 1.3 L 15 6 L 8 10.7 z" fill="{color}" stroke="{color}" stroke-width="1.2"/></marker>'
            )
            # Hollow UML aggregation diamond
            markers.append(
                f'<marker id="agg-{name}" viewBox="0 0 16 12" refX="1" refY="6" '
                f'markerWidth="14" markerHeight="11" orient="auto">'
                f'<path d="M 1 6 L 8 1.3 L 15 6 L 8 10.7 z" fill="#FFFFFF" stroke="{color}" stroke-width="1.8"/></marker>'
            )
        # No SVG <filter> drop shadows -> razor-sharp pure vector paths in PowerPoint & PDF!
        return "<defs>" + "".join(markers) + "</defs>"

    def rect(self, x, y, w, h, fill="#FFFFFF", stroke="none", sw=1.5, rx=0, dash="", shadow=False, opacity=1.0):
        d = f' stroke-dasharray="{dash}"' if dash else ""
        op = f' opacity="{opacity}"' if opacity < 1.0 else ""
        sw_eff = self._sw(sw, stroke)
        self.add(
            f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" '
            f'fill="{fill}" stroke="{stroke}" stroke-width="{sw_eff}"{d}{op}/>'
        )

    def line(self, x1, y1, x2, y2, stroke=NAVY, sw=1.6, dash="", m_end="", m_start="", opacity=1.0):
        d = f' stroke-dasharray="{dash}"' if dash else ""
        me = f' marker-end="url(#{m_end})"' if m_end else ""
        ms = f' marker-start="url(#{m_start})"' if m_start else ""
        op = f' opacity="{opacity}"' if opacity < 1.0 else ""
        sw_eff = self._sw(sw, stroke)
        self.add(
            f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" '
            f'stroke="{stroke}" stroke-width="{sw_eff}"{d}{ms}{me}{op}/>'
        )

    def path(self, d_str, fill="none", stroke=NAVY, sw=1.6, dash="", m_end="", m_start="", opacity=1.0):
        da = f' stroke-dasharray="{dash}"' if dash else ""
        me = f' marker-end="url(#{m_end})"' if m_end else ""
        ms = f' marker-start="url(#{m_start})"' if m_start else ""
        op = f' opacity="{opacity}"' if opacity < 1.0 else ""
        sw_eff = self._sw(sw, stroke)
        self.add(
            f'<path d="{d_str}" fill="{fill}" stroke="{stroke}" stroke-width="{sw_eff}" '
            f'stroke-linejoin="round" stroke-linecap="round"{da}{ms}{me}{op}/>'
        )

    def polyline(self, pts, stroke=NAVY, sw=1.6, dash="", m_end="", m_start=""):
        pstr = " ".join(f"{x},{y}" for x, y in pts)
        da = f' stroke-dasharray="{dash}"' if dash else ""
        me = f' marker-end="url(#{m_end})"' if m_end else ""
        ms = f' marker-start="url(#{m_start})"' if m_start else ""
        sw_eff = self._sw(sw, stroke)
        self.add(
            f'<polyline points="{pstr}" fill="none" stroke="{stroke}" stroke-width="{sw_eff}" '
            f'stroke-linejoin="round" stroke-linecap="round"{da}{ms}{me}/>'
        )

    def circle(self, cx, cy, r, fill="#FFFFFF", stroke=NAVY, sw=1.6):
        sw_eff = self._sw(sw, stroke)
        self.add(f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{sw_eff}"/>')

    def ellipse(self, cx, cy, rx, ry, fill="#FFFFFF", stroke=NAVY, sw=1.6, shadow=False):
        sw_eff = self._sw(sw, stroke)
        self.add(
            f'<ellipse cx="{cx}" cy="{cy}" rx="{rx}" ry="{ry}" fill="{fill}" '
            f'stroke="{stroke}" stroke-width="{sw_eff}"/>'
        )

    def text(
        self, x, y, txt, size=12, fill=INK, weight="500", anchor="middle",
        font=FONT_SANS, style="normal", baseline="central"
    ):
        # Upgrade thin regular weights to crisp medium/semibold so glyphs never look faint on projectors
        w_map = {"400": "500", "500": "600"}
        eff_weight = w_map.get(str(weight), str(weight))
        # Brighten muted slate text on dark UI mockups for crisp contrast
        dark_brighten = {"#94A3B8": "#CBD5E1", "#E2E8F0": "#F8FAFC", "#F1F5F9": "#FFFFFF"}
        eff_fill = dark_brighten.get(fill, fill)
        eff_size = round(size + 0.45, 2) if size < 10.0 else size
        self.add(
            f'<text x="{x}" y="{y}" font-family="{font}" font-size="{eff_size}" '
            f'font-weight="{eff_weight}" font-style="{style}" fill="{eff_fill}" '
            f'text-anchor="{anchor}" dominant-baseline="{baseline}">{esc(txt)}</text>'
        )

    def multiline(
        self, x, y, lines, size=12, lh=16, fill=INK, weight="400", anchor="middle",
        font=FONT_SANS, style="normal", valign="middle"
    ):
        n = len(lines)
        if valign == "middle":
            y0 = y - (n - 1) * lh / 2.0
        elif valign == "top":
            y0 = y
        else:
            y0 = y - (n - 1) * lh
        for i, ln in enumerate(lines):
            self.text(x, y0 + i * lh, ln, size=size, fill=fill, weight=weight,
                      anchor=anchor, font=font, style=style)

    def pill_label(self, x, y, txt, size=10.5, fill=NAVY, bg="#FFFFFF", border="none",
                   weight="600", style="normal", pad_x=6, pad_y=3, font=FONT_SANS):
        approx_w = max(24, len(txt) * size * 0.56 + pad_x * 2)
        h = size + pad_y * 2
        self.rect(x - approx_w / 2, y - h / 2, approx_w, h, fill=bg, stroke=border, sw=1.0, rx=4)
        self.text(x, y, txt, size=size, fill=fill, weight=weight, style=style, font=font)

    def title_banner(self, title: str, subtitle: str = ""):
        self.banner_parts.append(
            f'<text x="{self.w / 2}" y="24" font-family="{FONT_SANS}" font-size="16.5" '
            f'font-weight="700" fill="{NAVY}" text-anchor="middle" dominant-baseline="central">{esc(title)}</text>'
        )
        if subtitle:
            self.banner_parts.append(
                f'<text x="{self.w / 2}" y="43" font-family="{FONT_SANS}" font-size="11.2" '
                f'font-weight="600" fill="{SUBTLE}" text-anchor="middle" dominant-baseline="central">{esc(subtitle)}</text>'
            )

    def uml_note(self, x, y, w, h, lines, size=10.5, lh=15):
        fold = 12
        d = (
            f"M {x} {y} L {x+w-fold} {y} L {x+w} {y+fold} L {x+w} {y+h} "
            f"L {x} {y+h} Z"
        )
        self.path(d, fill=NOTE_BG, stroke=NOTE_BORDER, sw=1.3)
        self.path(
            f"M {x+w-fold} {y} L {x+w-fold} {y+fold} L {x+w} {y+fold}",
            fill="#F6E5B2", stroke=NOTE_BORDER, sw=1.1
        )
        self.multiline(x + 10, y + h / 2, lines, size=size, lh=lh, fill="#5C4408",
                       weight="500", anchor="start", valign="middle")

    def uml_stick_actor(self, cx, cy, name_lines, sub_lines=None, color=NAVY):
        # Head
        self.circle(cx, cy - 26, 10, fill="#FFFFFF", stroke=color, sw=2.0)
        # Body
        self.line(cx, cy - 16, cx, cy + 10, stroke=color, sw=2.0)
        # Arms
        self.line(cx - 17, cy - 7, cx + 17, cy - 7, stroke=color, sw=2.0)
        # Legs
        self.line(cx, cy + 10, cx - 13, cy + 30, stroke=color, sw=2.0)
        self.line(cx, cy + 10, cx + 13, cy + 30, stroke=color, sw=2.0)
        # Name
        ny = cy + 44
        self.multiline(cx, ny, name_lines, size=11.5, lh=14.5, fill=INK, weight="700", valign="top")
        if sub_lines:
            sy = ny + len(name_lines) * 14.5 + 2
            self.multiline(cx, sy, sub_lines, size=9.8, lh=13, fill=SUBTLE, style="italic", valign="top")

    def uml_pentagon_frame(self, x, y, w, h, op_label, guard, stroke=TEAL, tab_fill=TEAL_LIGHT, bg="none", tab_w=64):
        self.rect(x, y, w, h, fill=bg, stroke=stroke, sw=1.5, rx=2)
        th = 22
        tw = tab_w
        notch = 8
        d = f"M {x} {y} L {x+tw} {y} L {x+tw} {y+th-notch} L {x+tw-notch} {y+th} L {x} {y+th} Z"
        self.path(d, fill=tab_fill, stroke=stroke, sw=1.4)
        self.text(x + (tw - 4) / 2, y + th / 2, op_label, size=10.5, fill=stroke, weight="700")
        if guard:
            self.text(x + tw + 10, y + th / 2, guard, size=10.5, fill=INK, weight="600", anchor="start")

    def uml_component_icon(self, x, y, stroke=NAVY):
        # Standard UML 2 component icon (top-right inside component box)
        self.rect(x, y, 16, 18, fill="#FFFFFF", stroke=stroke, sw=1.2)
        self.rect(x - 4, y + 3, 8, 4, fill="#FFFFFF", stroke=stroke, sw=1.1)
        self.rect(x - 4, y + 11, 8, 4, fill="#FFFFFF", stroke=stroke, sw=1.1)

    def uml_artifact_icon(self, x, y, stroke=NAVY):
        fold = 5
        d = f"M {x} {y} L {x+12-fold} {y} L {x+12} {y+fold} L {x+12} {y+15} L {x} {y+15} Z"
        self.path(d, fill="#FFFFFF", stroke=stroke, sw=1.1)
        self.path(f"M {x+12-fold} {y} L {x+12-fold} {y+fold} L {x+12} {y+fold}", fill=SLATE_ALT, stroke=stroke, sw=1.0)

    def uml_3d_cube(self, x, y, w, h, stereotype, title, depth=12, fill="#FFFFFF",
                    top_fill="#E2E8F0", side_fill="#CBD5E1", stroke=NAVY, title_color=NAVY):
        # Top face
        self.path(
            f"M {x} {y} L {x+depth} {y-depth} L {x+w+depth} {y-depth} L {x+w} {y} Z",
            fill=top_fill, stroke=stroke, sw=1.4
        )
        # Right face
        self.path(
            f"M {x+w} {y} L {x+w+depth} {y-depth} L {x+w+depth} {y+h-depth} L {x+w} {y+h} Z",
            fill=side_fill, stroke=stroke, sw=1.4
        )
        # Front face
        self.rect(x, y, w, h, fill=fill, stroke=stroke, sw=1.6)
        if stereotype:
            self.text(x + w / 2, y + 15, f"\u00ab{stereotype}\u00bb", size=9.8, fill=MUTED, style="italic")
            self.text(x + w / 2, y + 31, title, size=11.5, fill=title_color, weight="700")
        else:
            self.text(x + w / 2, y + 20, title, size=11.5, fill=title_color, weight="700")

    def uml_start_node(self, cx, cy, r=9):
        self.circle(cx, cy, r, fill=INK, stroke=INK, sw=1)

    def uml_end_node(self, cx, cy, r=10.5):
        self.circle(cx, cy, r, fill="#FFFFFF", stroke=INK, sw=1.8)
        self.circle(cx, cy, r - 4, fill=INK, stroke=INK, sw=1)

    def _build_svg(self, vx: float, vy: float, vw: float, vh: float, include_banner: bool) -> str:
        body_parts = (self.banner_parts + self.parts) if include_banner else self.parts
        return (
            f'<?xml version="1.0" encoding="UTF-8"?>\n'
            f'<svg xmlns="http://www.w3.org/2000/svg" width="{vw}" height="{vh}" '
            f'viewBox="{vx} {vy} {vw} {vh}">\n'
            f'{self.defs()}\n'
            f'<rect x="{vx}" y="{vy}" width="{vw}" height="{vh}" fill="{self.bg}"/>\n'
            + "\n".join(body_parts)
            + "\n</svg>\n"
        )

    @staticmethod
    def _to_colorless_svg(svg_str: str, name: str) -> str:
        """Convert PPTX SVG strictly to crisp, publication-grade colorless monochrome (R == G == B)."""
        # Update color-referring legend copy on UML Use Case diagram for colorless mode
        if name == "usecase":
            svg_str = svg_str.replace(
                "\u2022 Blue: Primary use cases",
                "\u2022 Solid line: Actor association",
            ).replace(
                "\u2022 Teal (\u00abinclude\u00bb): Mandatory sub-steps",
                "\u2022 Dashed \u00abinclude\u00bb: Mandatory sub-step",
            ).replace(
                "\u2022 Amber (\u00abextend\u00bb): Conditional conflict",
                "\u2022 Dashed \u00abextend\u00bb: Conditional conflict",
            )

        if name == "gantt":
            # Progressive high-contrast neutral grayscale steps (10% -> 30% -> 60% -> 100%)
            color_map = {
                "#14532D": "#6E6E6E",  # 10% Done
                "#0B5D56": "#4A4A4A",  # 30% Done
                "#9A3412": "#2B2B2B",  # 60% Next
                "#142B55": "#0D0D0D",  # 100% Final
                "#B91C1C": "#0D0D0D",  # 100% Final gate
                "#0D1E3D": "#000000",
                "#020617": "#000000",
                "#1E293B": "#262626",
                "#334155": "#404040",
                "#94A3B8": "#888888",
                "#E2E8F0": "#DCDCDC",
                "#F4F7FB": "#F5F5F5",
                "#FFFFFF": "#FFFFFF",
            }
        elif name.startswith("mockup-"):
            # Crisp neutral monochrome dark UI / terminal mockups (zero hue, high readability)
            color_map = {
                "#FFFFFF": "#FFFFFF",
                "#F8FAFC": "#FFFFFF",
                "#F1F5F9": "#FFFFFF",
                "#ECFDF5": "#F2F2F2",
                "#E2E8F0": "#E5E5E5",
                "#CBD5E1": "#CCCCCC",
                "#94A3B8": "#A6A6A6",
                # Syntax / highlight text -> crisp white & silver
                "#60A5FA": "#FFFFFF",
                "#93C5FD": "#F0F0F0",
                "#FBBF24": "#FFFFFF",
                "#6EE7B7": "#E8E8E8",
                "#5EEAD4": "#E0E0E0",
                "#34D399": "#E0E0E0",
                "#A7F3D0": "#E8E8E8",
                # Stale / excluded warning lines -> distinct muted gray
                "#FCA5A5": "#B0B0B0",
                "#F87171": "#A6A6A6",
                # Window & panel surfaces -> pure neutral dark charcoal
                "#0D1320": "#121212",
                "#091B16": "#141414",
                "#0D1729": "#141414",
                "#0D2926": "#181818",
                "#111928": "#1A1A1A",
                "#11323A": "#262626",
                "#121B2B": "#1C1C1C",
                "#13203A": "#1E1E1E",
                "#0F261F": "#1E1E1E",
                "#151F30": "#202020",
                "#162033": "#222222",
                "#162133": "#1E1E1E",
                "#182336": "#2C2C2C",
                "#1E293B": "#2B2B2B",
                # Borders -> crisp neutral grays
                "#263348": "#4A4A4A",
                "#293548": "#525252",
                "#334155": "#5C5C5C",
                "#1E3A5F": "#595959",
                "#1F8A7D": "#7A7A7A",
                "#3B82F6": "#8C8C8C",
                "#2E8540": "#7A7A7A",
                # Traffic light window dots -> neutral grayscale
                "#FF5F56": "#666666",
                "#FFBD2E": "#8C8C8C",
                "#27C93F": "#B3B3B3",
                # Numbered callout badges -> crisp black with white ring
                "#B91C1C": "#000000",
            }
        else:
            # Classic crisp academic colorless UML / ERD / Architecture palette
            color_map = {
                "#FFFFFF": "#FFFFFF",
                # Subtle page / container backgrounds
                "#FAFBFD": "#F8F8F8",
                "#F8FAFC": "#F8F8F8",
                "#F8FFFE": "#F8F8F8",
                "#FFFDF7": "#F6F6F6",
                "#F4F7FB": "#F6F6F6",
                "#F4FBF9": "#F6F6F6",
                # Pastel element fills -> clean soft light gray (preserves headers, ovals, badges, notes)
                "#EBF3FF": "#F2F2F2",
                "#E6EFFA": "#F0F0F0",
                "#E6FAF5": "#F2F2F2",
                "#FEF6E4": "#F2F2F2",
                "#E9FBF0": "#F2F2F2",
                "#FEECEC": "#F2F2F2",
                "#F1EDFF": "#F2F2F2",
                "#EDE9FE": "#F2F2F2",
                "#FEF3C7": "#F2F2F2",
                "#ECFDF5": "#F2F2F2",
                # Mid-light fills (3D cube faces, folded note corner, dividers)
                "#E9EEF5": "#E8E8E8",
                "#E2E8F0": "#E5E5E5",
                "#DCE6F5": "#E6E6E6",
                "#DBEAFE": "#E6E6E6",
                "#CCFBF1": "#E6E6E6",
                "#DCFCE7": "#E6E6E6",
                "#F6E5B2": "#D9D9D9",
                "#CBD5E1": "#D4D4D4",
                "#C4D4EC": "#D4D4D4",
                "#BFDBFE": "#D4D4D4",
                "#99F6E4": "#D4D4D4",
                "#BBF7D0": "#D4D4D4",
                "#FDE68A": "#D4D4D4",
                "#94A3B8": "#808080",
                # Dark strokes, headers, text, and arrows -> crisp black & deep charcoal
                "#020617": "#000000",
                "#0D1E3D": "#000000",
                "#142B55": "#1A1A1A",
                "#1E40AF": "#1A1A1A",
                "#1D4ED8": "#1A1A1A",
                "#4C1D95": "#1A1A1A",
                "#6D28D9": "#1A1A1A",
                "#0B5D56": "#2B2B2B",
                "#0F766E": "#2B2B2B",
                "#14532D": "#2B2B2B",
                "#15803D": "#2B2B2B",
                "#9A3412": "#383838",
                "#B45309": "#383838",
                "#B91C1C": "#262626",
                "#5C4408": "#1A1A1A",
                "#1E293B": "#262626",
                "#334155": "#404040",
            }

        def repl(match: re.Match) -> str:
            hx = match.group(0).upper()
            if hx in color_map:
                return color_map[hx]
            r = int(hx[1:3], 16)
            g = int(hx[3:5], 16)
            b = int(hx[5:7], 16)
            y = round(0.2126 * r + 0.7152 * g + 0.0722 * b)
            return f"#{y:02X}{y:02X}{y:02X}"

        return re.sub(r"#[0-9A-Fa-f]{6}\b", repl, svg_str)

    def render(self, name: str):
        from PIL import Image, ImageChops

        # 1. Report-ready full vector PDF + 4x PNG (with title banner)
        svg_path = os.path.join(OUT_DIR, f"{name}.svg")
        pdf_path = os.path.join(OUT_DIR, f"{name}.pdf")
        png_path = os.path.join(OUT_DIR, f"{name}.png")
        with open(svg_path, "w", encoding="utf-8") as f:
            f.write(self._build_svg(0, 0, self.w, self.h, include_banner=True))
        subprocess.run(["rsvg-convert", "-f", "pdf", svg_path, "-o", pdf_path], check=True)
        subprocess.run(["rsvg-convert", "-z", "4", "-f", "png", svg_path, "-o", png_path], check=True)
        os.remove(svg_path)

        # 2. PPTX-ready tight-cropped colorless pure-vector SVG (path-outlined via pdftocairo) + 4x crisp PNG
        # Keep banner only for Gantt (slide title is just "Gantt Chart"); strip redundant banner on all other slides!
        keep_pptx_banner = (name == "gantt")
        tmp_svg = os.path.join(PPTX_FIG_DIR, f"{name}_raw.svg")
        tmp_png = os.path.join(PPTX_FIG_DIR, f"{name}_probe.png")
        with open(tmp_svg, "w", encoding="utf-8") as f:
            f.write(self._to_colorless_svg(self._build_svg(0, 0, self.w, self.h, include_banner=keep_pptx_banner), name))
        subprocess.run(["rsvg-convert", "-z", "1", "-f", "png", tmp_svg, "-o", tmp_png], check=True)

        with Image.open(tmp_png).convert("RGB") as im:
            bg_im = Image.new("RGB", im.size, (255, 255, 255))
            diff = ImageChops.difference(im, bg_im)
            bbox = diff.getbbox()
        os.remove(tmp_svg)
        os.remove(tmp_png)

        pad = 8
        if bbox:
            x0 = max(0, bbox[0] - pad)
            y0 = max(0, bbox[1] - pad)
            x1 = min(self.w, bbox[2] + pad)
            y1 = min(self.h, bbox[3] + pad)
        else:
            x0, y0, x1, y1 = 0, 0, self.w, self.h
        vw, vh = x1 - x0, y1 - y0

        pptx_src_svg = os.path.join(PPTX_FIG_DIR, f"{name}_src.svg")
        pptx_pdf = os.path.join(PPTX_FIG_DIR, f"{name}.pdf")
        pptx_svg = os.path.join(PPTX_FIG_DIR, f"{name}.svg")
        pptx_png = os.path.join(PPTX_FIG_DIR, f"{name}.png")
        with open(pptx_src_svg, "w", encoding="utf-8") as f:
            f.write(self._to_colorless_svg(self._build_svg(x0, y0, vw, vh, include_banner=keep_pptx_banner), name))
        subprocess.run(["rsvg-convert", "-f", "pdf", pptx_src_svg, "-o", pptx_pdf], check=True)
        subprocess.run(["pdftocairo", "-svg", pptx_pdf, pptx_svg], check=True)
        subprocess.run(["rsvg-convert", "-z", "4", "-f", "png", pptx_src_svg, "-o", pptx_png], check=True)
        os.remove(pptx_src_svg)
        os.remove(pptx_pdf)
        print(f"[OK] Generated {name} (report {self.w}x{self.h} | pptx colorless tight {vw}x{vh} vector+4x PNG)")


# ===========================================================================
# 1. UML 2.5 USE CASE DIAGRAM (usecase)
# ===========================================================================
def build_usecase():
    c = SvgCanvas(1040, 760)
    c.title_banner(
        "UML Use Case Diagram — Persyst Local Bi-Temporal MCP Memory Engine",
        "Primary actors on the left initiate workflows; external Git repository acts as secondary data source on the right"
    )

    # System boundary
    bx, by, bw, bh = 225, 68, 595, 668
    c.rect(bx, by, bw, bh, fill=SLATE_BG, stroke=NAVY, sw=2.2, rx=10, shadow=True)
    # Boundary header bar
    c.rect(bx, by, bw, 38, fill=NAVY, stroke=NAVY, sw=1, rx=8)
    c.rect(bx, by + 24, bw, 14, fill=NAVY, stroke="none")
    c.text(bx + bw / 2, by + 19, "Persyst Local Bi-Temporal MCP Memory Engine (stdio)", size=13, fill="#FFFFFF", weight="700")

    # Actors (strictly separated vertically so association lines never tangle)
    c.uml_stick_actor(102, 235, ["AI Coding Agent"], ["(Primary Actor:", "Claude Desktop / IDE)"], color=NAVY)
    c.uml_stick_actor(102, 545, ["Developer /", "Evaluator"], ["(Primary Actor:", "CLI & Benchmark)"], color=NAVY)
    c.uml_stick_actor(930, 560, ["Git Repository"], ["(Secondary Actor:", "Express.js / Local Git)"], color=TEAL)

    # Use case coordinates:
    # Left column inside boundary: UC-01..UC-08 ordered cleanly!
    lx = 390
    rx = 690
    # Left column: 7 primary user-initiated use cases
    left_ucs = [
        ("uc1", lx, 152, 134, 30, ["UC-01: Store Memory", "(add_memory)"], BLUE_LIGHT, NAVY),
        ("uc2", lx, 240, 134, 30, ["UC-02: Save Conversation", "Insights"], BLUE_LIGHT, NAVY),
        ("uc3", lx, 336, 134, 30, ["UC-03: Search Memories", "(Hybrid RRF)"], BLUE_LIGHT, NAVY),
        ("uc4", lx, 424, 134, 30, ["UC-04: Query Memories", "As-Of Time T"], BLUE_LIGHT, NAVY),
        ("uc5", lx, 510, 134, 30, ["UC-05: Trace Memory", "History & Diffs"], BLUE_LIGHT, NAVY),
        ("uc6", lx, 594, 134, 30, ["UC-06: Verify Audit", "Chain Integrity"], BLUE_LIGHT, NAVY),
        ("uc8", lx, 678, 134, 30, ["UC-08: Run 3-Mode", "Retrieval Benchmark"], BLUE_LIGHT, NAVY),
    ]
    # Right column: included / extending / secondary-linked use cases
    right_ucs = [
        ("inc_red", rx, 146, 112, 28, ["Scan & Redact", "Credentials (18 Rules)"], TEAL_LIGHT, TEAL),
        ("inc_emb", rx, 224, 112, 28, ["Embed Text Locally", "(MiniLM 384-d)"], TEAL_LIGHT, TEAL),
        ("ext_sup", rx, 306, 112, 30, ["Supersede Conflicting", "Memory (Stage 1 & 2)"], AMBER_LIGHT, AMBER),
        ("inc_sig", rx, 396, 112, 28, ["Sign Ed25519 &", "SHA-256 Chain Log"], TEAL_LIGHT, TEAL),
        ("uc7",     rx, 560, 112, 30, ["UC-07: Ingest Git", "Commit History"], BLUE_LIGHT, NAVY),
    ]

    pos = {}
    for uid, x, y, erx, ery, lines, fill, edge in left_ucs + right_ucs:
        pos[uid] = (x, y, erx, ery)

    # 1. Draw Actor Association Lines FIRST (clean straight fans from actor anchor points)
    ax_agent = (128, 228)
    for uid in ("uc1", "uc2", "uc3", "uc4", "uc5"):
        tx, ty, erx, _ = pos[uid]
        c.line(ax_agent[0], ax_agent[1], tx - erx, ty, stroke=NAVY, sw=1.45)

    ax_dev = (128, 538)
    for uid in ("uc4", "uc5", "uc6", "uc8"):
        tx, ty, erx, _ = pos[uid]
        c.line(ax_dev[0], ax_dev[1], tx - erx, ty, stroke=BLUE, sw=1.45)

    # Developer -> UC-07 via clean bottom-edge bus routed cleanly between UC-05 and UC-06 (no oval intersection!)
    c.polyline([(128, 552), (552, 552), (578, 560)], stroke=BLUE, sw=1.45)

    # Secondary Actor (Git Repository) -> UC-07 & UC-08
    c.line(802, 560, 902, 556, stroke=TEAL, sw=1.6)
    c.polyline([(524, 678), (856, 678), (856, 574), (902, 566)], stroke=TEAL, sw=1.5)

    # 2. Draw <<include>> and <<extend>> dashed UML dependencies with crisp open arrows
    # UC-02 --<<include>>--> UC-01 (vertical straight arrow)
    c.line(lx, 210, lx, 184, stroke=TEAL, sw=1.5, dash="5,4", m_end="open-teal")
    c.pill_label(lx, 197, "\u00abinclude\u00bb", size=9.6, fill=TEAL, bg=SLATE_BG, pad_x=4, pad_y=1)

    # UC-01 --<<include>>--> Scan & Redact
    c.line(524, 146, 576, 146, stroke=TEAL, sw=1.5, dash="5,4", m_end="open-teal")
    c.pill_label(550, 134, "\u00abinclude\u00bb", size=9.6, fill=TEAL, bg=SLATE_BG, pad_x=3, pad_y=1)

    # UC-01 --<<include>>--> Embed Text (clean elbow)
    c.polyline([(520, 162), (548, 162), (548, 224), (576, 224)], stroke=TEAL, sw=1.5, dash="5,4", m_end="open-teal")
    c.pill_label(548, 193, "\u00abinclude\u00bb", size=9.6, fill=TEAL, bg=SLATE_BG, pad_x=3, pad_y=1)

    # Supersede --<<extend>>--> UC-01 (from extending to base per UML 2.5!)
    c.polyline([(578, 306), (534, 306), (534, 174), (500, 174)], stroke=AMBER, sw=1.6, dash="5,4", m_end="open-amber")
    c.pill_label(548, 266, "\u00abextend\u00bb", size=9.6, fill=AMBER, bg=SLATE_BG, pad_x=4, pad_y=1)

    # UC-03 --<<include>>--> Sign Ed25519
    c.polyline([(524, 336), (552, 336), (552, 396), (576, 396)], stroke=TEAL, sw=1.5, dash="5,4", m_end="open-teal")
    c.pill_label(552, 366, "\u00abinclude\u00bb", size=9.6, fill=TEAL, bg=SLATE_BG, pad_x=3, pad_y=1)

    # UC-07 --<<include>>--> UC-01 note: omit crossing line; instead show clean legend note inside bottom right!
    c.uml_note(
        584, 622, 218, 86,
        [
            "UML 2.5 Notation Legend:",
            "\u2022 Blue: Primary use cases",
            "\u2022 Teal (\u00abinclude\u00bb): Mandatory sub-steps",
            "\u2022 Amber (\u00abextend\u00bb): Conditional conflict",
        ],
        size=9.5, lh=14
    )

    # 3. Draw all Use Case Ovals on top so line joins are razor-clean
    for uid, x, y, erx, ery, lines, fill, edge in left_ucs + right_ucs:
        c.ellipse(x, y, erx, ery, fill=fill, stroke=edge, sw=1.7, shadow=True)
        c.multiline(x, y, lines, size=10.8, lh=14, fill=INK, weight="600")

    c.render("usecase")


# ===========================================================================
# 2. ANALYSIS-LEVEL SYSTEM SEQUENCE DIAGRAM (ssd) — PlantUML-Grade 4 Scenarios
# ===========================================================================
def build_ssd():
    c = SvgCanvas(940, 1110)
    c.title_banner(
        "System Sequence Diagram (Analysis Level) — Persyst MCP Engine",
        "Black-box JSON-RPC 2.0 system events across storage, hybrid retrieval, time travel, and audit verification"
    )

    lx = 165
    rx = 745
    top_y = 104
    bot_y = 1022

    # Lifelines dashed
    c.line(lx, top_y + 42, lx, bot_y, stroke=MUTED, sw=1.5, dash="6,5")
    c.line(rx, top_y + 24, rx, bot_y, stroke=MUTED, sw=1.5, dash="6,5")

    # Top Actor & System Box
    c.circle(lx, top_y - 12, 9, fill="#FFFFFF", stroke=NAVY, sw=1.8)
    c.line(lx, top_y - 3, lx, top_y + 15, stroke=NAVY, sw=1.8)
    c.line(lx - 13, top_y + 4, lx + 13, top_y + 4, stroke=NAVY, sw=1.8)
    c.line(lx, top_y + 15, lx - 10, top_y + 28, stroke=NAVY, sw=1.8)
    c.line(lx, top_y + 15, lx + 10, top_y + 28, stroke=NAVY, sw=1.8)
    c.text(lx, top_y + 41, "AI Coding Agent / Developer", size=11.5, fill=NAVY, weight="700")

    c.rect(rx - 108, top_y - 14, 216, 42, fill=NAVY_SOFT, stroke=NAVY, sw=1.8, rx=5, shadow=True)
    c.multiline(rx, top_y + 7, [":PersystServer", "(System Black Box)"], size=11.5, lh=15, fill=NAVY, weight="700")

    # Bottom Actor & System Box
    c.rect(rx - 108, bot_y, 216, 40, fill=NAVY_SOFT, stroke=NAVY, sw=1.8, rx=5)
    c.multiline(rx, bot_y + 20, [":PersystServer", "(System Black Box)"], size=11, lh=14, fill=NAVY, weight="700")
    c.circle(lx, bot_y + 12, 8, fill="#FFFFFF", stroke=NAVY, sw=1.8)
    c.line(lx, bot_y + 20, lx, bot_y + 34, stroke=NAVY, sw=1.8)
    c.line(lx - 11, bot_y + 25, lx + 11, bot_y + 25, stroke=NAVY, sw=1.8)
    c.line(lx, bot_y + 34, lx - 9, bot_y + 45, stroke=NAVY, sw=1.8)
    c.line(lx, bot_y + 34, lx + 9, bot_y + 45, stroke=NAVY, sw=1.8)
    c.text(lx, bot_y + 57, "AI Coding Agent / Developer", size=11, fill=NAVY, weight="700")

    # Yellow UML explanatory note
    c.uml_note(
        220, 152, 500, 38,
        ["Time flows top to bottom. Vertical bars on :PersystServer indicate black-box execution."],
        size=10.5, lh=14
    )

    def scenario_banner(y, label):
        c.line(58, y, 882, y, stroke=TEAL, sw=1.4)
        c.rect(250, y - 13, 440, 26, fill=TEAL_LIGHT, stroke=TEAL, sw=1.4, rx=4)
        c.text(470, y, label, size=11.2, fill=NAVY, weight="700")

    def call_msg(y, num, label):
        c.line(lx, y, rx - 7, y, stroke=NAVY, sw=1.7, m_end="arr-navy")
        c.pill_label((lx + rx) / 2, y - 12, f"{num}  {label}", size=10.5, fill=INK,
                     bg="#FFFFFF", weight="600", font=FONT_MONO, pad_x=6, pad_y=1)

    def ret_msg(y, num, label, color=TEAL):
        c.line(rx - 7, y, lx, y, stroke=color, sw=1.5, dash="6,4", m_end=f"open-{'teal' if color==TEAL else 'red'}")
        c.pill_label((lx + rx) / 2, y - 12, f"{num}  {label}", size=10.2, fill=color,
                     bg="#FFFFFF", weight="500", font=FONT_MONO, pad_x=6, pad_y=1)

    # --- Scenario 1 ---
    scenario_banner(220, "Scenario 1: Save Conversation Insights & Supersede")
    c.rect(rx - 7, 254, 14, 152, fill=BLUE_LIGHT, stroke=NAVY, sw=1.4)
    call_msg(262, "1", "save_conversation_insights(insights[], agent_id, auto_supersede=true)")
    c.uml_pentagon_frame(118, 286, 684, 122, "alt", "[valid length 1..10,000 chars]", stroke=BLUE, tab_fill=BLUE_LIGHT, tab_w=54)
    ret_msg(330, "2", "stored[{id, redacted}], superseded[{old_id, valid_until, rule}]")
    c.line(118, 354, 802, 354, stroke=BLUE, sw=1.1, dash="5,4")
    c.text(132, 368, "[empty or > 10,000 chars]", size=10, fill=RED, weight="600", anchor="start")
    ret_msg(394, "3", "validationError(\"content must be 1..10,000 chars\")", color=RED)

    # --- Scenario 2 ---
    scenario_banner(446, "Scenario 2: Hybrid Lexical-Semantic Context Search (RRF)")
    c.rect(rx - 7, 480, 14, 140, fill=TEAL_LIGHT, stroke=TEAL, sw=1.4)
    call_msg(488, "4", "search_memories(query, limit=5, mode=\"rrf\", agent_id)")
    c.uml_pentagon_frame(118, 512, 684, 108, "opt", "[matching active memories exist (valid_until IS NULL)]", stroke=TEAL, tab_fill=TEAL_LIGHT, tab_w=54)
    ret_msg(556, "5", "results[{id, content, rrf_score, bm25_rank, vec_rank}]")
    ret_msg(598, "6", "attestation{id, signature: Ed25519, hash: SHA-256}")

    # --- Scenario 3 ---
    scenario_banner(658, "Scenario 3: Point-in-Time Historical Reconstruction (as_of)")
    c.rect(rx - 7, 692, 14, 82, fill=AMBER_LIGHT, stroke=AMBER, sw=1.4)
    call_msg(700, "7", "get_memories_as_of(as_of=\"2026-11-01T00:00:00Z\", limit=10)")
    ret_msg(756, "8", "memories[{id, content, valid_from, valid_until}]  (active at T)")

    # --- Scenario 4 ---
    scenario_banner(812, "Scenario 4: Verify Cryptographic Audit Chain Integrity")
    c.rect(rx - 7, 846, 14, 148, fill=GREEN_LIGHT, stroke=GREEN, sw=1.4)
    call_msg(854, "9", "verify_attestation(attestation_id)")
    c.uml_pentagon_frame(118, 876, 684, 122, "alt", "[Ed25519 signature valid & SHA-256 chain intact]", stroke=GREEN, tab_fill=GREEN_LIGHT, tab_w=54)
    ret_msg(920, "10", "{valid: true, verified_records, head_hash}")
    c.line(118, 940, 802, 940, stroke=GREEN, sw=1.1, dash="5,4")
    c.text(132, 954, "[tampered row or broken previous_hash link]", size=10, fill=RED, weight="600", anchor="start")
    ret_msg(986, "11", "{valid: false, broken_link_id, reason: \"hash_mismatch\"}", color=RED)

    c.render("ssd")


# ===========================================================================
# 3. DESIGN-LEVEL UML 2.5 SEQUENCE DIAGRAM (sequence) — Write & Supersession
# ===========================================================================
def build_sequence():
    c = SvgCanvas(1080, 845)
    c.title_banner(
        "Design Sequence Diagram — Memory Write & Two-Stage Supersession",
        "Refines UC-01 / UC-02 across internal domain classes with activation bars and UML combined fragments"
    )

    cols = [
        ("Agent\n:MCPClient",        84,  NAVY_SOFT,   NAVY),
        (":ToolRouter",              284, BLUE_LIGHT,  NAVY),
        (":SecretScanner",           446, TEAL_LIGHT,  TEAL),
        (":Embedding\nEngine",       612, TEAL_LIGHT,  TEAL),
        (":Contradiction\nDetector", 784, AMBER_LIGHT, AMBER),
        (":Memory\nRepository",      972, GREEN_LIGHT, GREEN),
    ]
    top_y = 74
    bot_y = 778
    xs = [col[1] for col in cols]

    # Subtle background tints of combined fragments FIRST (behind lifelines & activation bars!)
    c.rect(236, 480, 788, 232, fill="#F8FFFE", stroke="none", rx=2)
    c.rect(254, 576, 754, 122, fill="#FFFDF7", stroke="none", rx=2)

    # Lifelines
    for _, x, _, _ in cols:
        c.line(x, top_y + 44, x, bot_y, stroke=SUBTLE, sw=1.35, dash="6,5")

    # Top & Bottom Participant Headers
    for label, x, fill, stroke in cols:
        lines = label.split("\n")
        c.rect(x - 66, top_y, 132, 44, fill=fill, stroke=stroke, sw=1.7, rx=5, shadow=True)
        c.multiline(x, top_y + 22, lines, size=11, lh=14.5, fill=INK, weight="700")
        c.rect(x - 66, bot_y, 132, 40, fill=fill, stroke=stroke, sw=1.6, rx=5)
        c.multiline(x, bot_y + 20, lines, size=10.5, lh=13.5, fill=INK, weight="700")

    # Activation Bars (exact execution spans — cleanly visible inside loop/alt!)
    c.rect(xs[0] - 6, 146, 12, 598, fill="#E2E8F0", stroke=NAVY, sw=1.2)
    c.rect(xs[1] - 6, 152, 12, 586, fill=BLUE_LIGHT, stroke=NAVY, sw=1.3)
    c.rect(xs[2] - 6, 198, 12, 44,  fill=TEAL_LIGHT, stroke=TEAL, sw=1.3)
    c.rect(xs[3] - 6, 272, 12, 44,  fill=TEAL_LIGHT, stroke=TEAL, sw=1.3)
    c.rect(xs[5] - 6, 348, 12, 42,  fill=GREEN_LIGHT, stroke=GREEN, sw=1.3)
    c.rect(xs[5] - 6, 420, 12, 42,  fill=GREEN_LIGHT, stroke=GREEN, sw=1.3)
    c.rect(xs[4] - 6, 514, 12, 44,  fill=AMBER_LIGHT, stroke=AMBER, sw=1.3)
    c.rect(xs[5] - 6, 614, 12, 42,  fill=GREEN_LIGHT, stroke=GREEN, sw=1.3)

    # Combined fragment borders & pentagon tabs ON TOP (transparent fill so activation bars shine through!)
    c.uml_pentagon_frame(
        236, 480, 788, 232, "loop",
        "[for each hit in candidates[0..19] where cosSim > 0.70]",
        stroke=TEAL, tab_fill=TEAL_LIGHT, bg="none", tab_w=62
    )
    c.uml_pentagon_frame(
        254, 576, 754, 122, "alt",
        "[stage2Conflict == true (polarity / antonym / slot rule)]",
        stroke=AMBER, tab_fill=AMBER_LIGHT, bg="none", tab_w=54
    )
    c.line(254, 668, 1008, 668, stroke=AMBER, sw=1.1, dash="5,4")
    c.text(302, 682, "[elaboration guard or unrelated]  \u2192  keep both memories active (no supersession)",
           size=10, fill=MUTED, weight="600", anchor="start")

    def sync_call(i1, i2, y, num, txt):
        x1 = xs[i1] + (6 if i2 > i1 else -6)
        x2 = xs[i2] - (7 if i2 > i1 else -7)
        c.line(x1, y, x2, y, stroke=NAVY, sw=1.7, m_end="arr-navy")
        mx = (x1 + x2) / 2
        c.pill_label(mx, y - 11, f"{num}: {txt}", size=10.1, fill=INK, bg="#FFFFFF",
                     weight="600", font=FONT_MONO, pad_x=5, pad_y=1)

    def ret_call(i1, i2, y, txt, color=MUTED):
        x1 = xs[i1] - 6
        x2 = xs[i2] + 7
        c.line(x1, y, x2, y, stroke=color, sw=1.45, dash="5,4", m_end="open-muted")
        mx = (x1 + x2) / 2
        c.pill_label(mx, y - 10, txt, size=9.8, fill=color, bg="#FFFFFF",
                     weight="500", font=FONT_MONO, pad_x=5, pad_y=1)

    sync_call(0, 1, 154, "1", "addMemory(content, autoSupersede)")
    sync_call(1, 2, 200, "2", "scanAndSanitize(content)")
    ret_call(2, 1, 240, "redactedContent")

    sync_call(1, 3, 274, "3", "generateEmbedding(redactedContent)")
    ret_call(3, 1, 314, "vec384 : Float32Array")

    sync_call(1, 5, 350, "4", "insertMemory(redacted) + insertVector(id, vec384)")
    ret_call(5, 1, 388, "newMemoryId (valid_until = NULL)")

    sync_call(1, 5, 422, "5", "searchVector(vec384, k=20, activeOnly=true)")
    ret_call(5, 1, 460, "candidates[0..19] with L2 \u2192 cosSim")

    sync_call(1, 4, 518, "6", "evaluateContradictionPair(hit.content, redacted, sim)")
    ret_call(4, 1, 556, "{contradicts, rule, reason}")

    sync_call(1, 5, 616, "7", "logContradiction(hit.id, newId, reason) [valid_until = t2]")
    ret_call(5, 1, 654, "superseded = true")

    # Final return
    c.line(xs[1] - 6, 742, xs[0] + 7, 742, stroke=GREEN, sw=1.7, dash="6,4", m_end="open-green")
    c.pill_label(345, 728, "8: return {success: true, id: newMemoryId, superseded[]}", size=10.1,
                 fill=GREEN, bg="#FFFFFF", weight="700", font=FONT_MONO, pad_x=6, pad_y=1)

    c.render("sequence")


# ===========================================================================
# 4. UML 2.5 SWIMLANE ACTIVITY DIAGRAM (activity) — 100% Orthogonal Routing
# ===========================================================================
def build_activity():
    c = SvgCanvas(1040, 868)
    c.title_banner(
        "UML Activity Diagram — Hybrid RRF Retrieval & Bi-Temporal Filtering",
        "100% orthogonal UML 2.5 swimlanes showing parallel BM25 + MiniLM execution, RRF fusion, validity branch, and signing"
    )

    # 3 Swimlanes
    top = 68
    bot = 846
    lanes = [
        ("AI Coding Agent", "(Claude Desktop / IDE)", 24,  284, "#F8FAFC"),
        ("Persyst MCP Server", "(RRF & Temporal Pipeline)", 308, 376, "#F4FBF9"),
        ("SQLite + ONNX Engine", "(FTS5 / sqlite-vec / Crypto)", 684, 332, "#FFFDF7"),
    ]
    for title, sub, lx, lw, bg in lanes:
        c.rect(lx, top, lw, bot - top, fill=bg, stroke=NAVY, sw=1.6)
        c.rect(lx, top, lw, 48, fill=NAVY, stroke=NAVY, sw=1.4)
        c.text(lx + lw / 2, top + 16, title, size=12.5, fill="#FFFFFF", weight="700")
        c.text(lx + lw / 2, top + 34, sub, size=10.2, fill="#CBD5E1", weight="500")

    def action(cx, cy, w, h, lines, fill="#FFFFFF", stroke=NAVY):
        c.rect(cx - w / 2, cy - h / 2, w, h, fill=fill, stroke=stroke, sw=1.7, rx=14, shadow=True)
        c.multiline(cx, cy, lines, size=11, lh=15, fill=INK, weight="600")

    def diamond(cx, cy, dw, dh, lines, fill=AMBER_LIGHT, stroke=AMBER):
        d = f"M {cx} {cy-dh/2} L {cx+dw/2} {cy} L {cx} {cy+dh/2} L {cx-dw/2} {cy} Z"
        c.path(d, fill=fill, stroke=stroke, sw=1.7)
        c.multiline(cx, cy, lines, size=10.2, lh=13, fill=INK, weight="700")

    # Lane centers
    l1 = 166
    l2 = 496
    l3 = 850

    # Start node (Lane 1)
    c.uml_start_node(l1, 146, r=9)
    c.line(l1, 155, l1, 182, stroke=NAVY, sw=1.7, m_end="arr-navy")

    # A1: Invoke search_memories
    action(l1, 212, 232, 56, ["Invoke search_memories", "(query, limit, mode='rrf', as_of?)"], BLUE_LIGHT, NAVY)
    # A1 -> A2
    c.line(l1 + 116, 212, l2 - 128, 212, stroke=NAVY, sw=1.7, m_end="arr-navy")

    # A2: Parse & Sanitize
    action(l2, 212, 252, 56, ["Parse & Sanitize FTS5 Query", "Enforce Canonical Workspace ID"], TEAL_LIGHT, TEAL)

    # UML FORK BAR (Single clean incoming flow into TOP center of horizontal fork bar)
    fork_y = 282
    c.polyline([(l2, 240), (l2, 258), (l3, 258), (l3, fork_y - 4)], stroke=NAVY, sw=1.7, m_end="arr-navy")
    c.rect(l3 - 130, fork_y - 3, 260, 6, fill=INK, stroke=INK, sw=1, rx=2)

    # Parallel Branch 1 (Left in Lane 3) & Branch 2 (Right in Lane 3)
    b1x, b2x = 766, 934
    c.line(b1x, fork_y + 3, b1x, 316, stroke=NAVY, sw=1.7, m_end="arr-navy")
    c.line(b2x, fork_y + 3, b2x, 316, stroke=NAVY, sw=1.7, m_end="arr-navy")

    action(b1x, 354, 148, 72, ["Execute FTS5", "BM25 Search", "(Porter Stemmer)"], AMBER_LIGHT, AMBER)
    action(b2x, 354, 148, 72, ["Embed Query", "(MiniLM 384-d)", "& sqlite-vec KNN"], AMBER_LIGHT, AMBER)

    # UML JOIN BAR (Single clean outgoing flow leaving BOTTOM center of horizontal join bar)
    join_y = 424
    c.line(b1x, 390, b1x, join_y - 3, stroke=NAVY, sw=1.7, m_end="arr-navy")
    c.line(b2x, 390, b2x, join_y - 3, stroke=NAVY, sw=1.7, m_end="arr-navy")
    c.rect(l3 - 130, join_y - 3, 260, 6, fill=INK, stroke=INK, sw=1, rx=2)

    # Join -> RRF Fusion (Lane 2)
    c.polyline([(l3, join_y + 3), (l3, 440), (l2, 440), (l2, 452)], stroke=NAVY, sw=1.7, m_end="arr-navy")
    action(l2, 484, 276, 60, ["Reciprocal Rank Fusion (k = 60)", "score(d) = \u03a3 1 / (60 + rank_m(d))"], TEAL_LIGHT, TEAL)

    # RRF -> Decision Diamond
    c.line(l2, 514, l2, 538, stroke=NAVY, sw=1.7, m_end="arr-navy")
    diamond(l2, 572, 128, 66, ["as_of T", "supplied?"])

    # Decision branches (100% orthogonal!)
    f1x, f2x = 404, 588
    c.polyline([(l2 - 64, 572), (f1x, 572), (f1x, 618)], stroke=NAVY, sw=1.7, m_end="arr-navy")
    c.pill_label(404, 558, "[no: current]", size=9.6, fill=TEAL, bg="#F4FBF9", pad_x=4, pad_y=1)

    c.polyline([(l2 + 64, 572), (f2x, 572), (f2x, 618)], stroke=NAVY, sw=1.7, m_end="arr-navy")
    c.pill_label(588, 558, "[yes: historical]", size=9.6, fill=AMBER, bg="#F4FBF9", pad_x=4, pad_y=1)

    action(f1x, 650, 166, 60, ["Filter Current State", "valid_until IS NULL"], GREEN_LIGHT, GREEN)
    action(f2x, 650, 166, 60, ["Filter As-Of Time T", "valid_from \u2264 T < until"], GREEN_LIGHT, GREEN)

    # UML Merge Diamond in Lane 2: incoming flows enter LEFT & RIGHT; single outgoing exits BOTTOM (zero overlap!)
    merge_y = 716
    c.polyline([(f1x, 680), (f1x, merge_y), (l2 - 16, merge_y)], stroke=NAVY, sw=1.7, m_end="arr-navy")
    c.polyline([(f2x, 680), (f2x, merge_y), (l2 + 16, merge_y)], stroke=NAVY, sw=1.7, m_end="arr-navy")
    diamond(l2, merge_y, 30, 30, [], fill="#FFFFFF", stroke=NAVY)

    # Merge bottom -> Sign Attestation (Lane 3) cleanly at sign_y=768!
    sign_y = 768
    c.polyline([(l2, merge_y + 15), (l2, sign_y), (l3 - 128, sign_y)], stroke=NAVY, sw=1.7, m_end="arr-navy")
    action(l3, sign_y, 252, 58, ["Sign Ed25519 Attestation", "& Append SHA-256 Chain"], AMBER_LIGHT, AMBER)

    # Sign Attestation -> Return Ranked Context (Lane 1) along clean bottom channel y=824 -> up at x=294 -> left into action
    c.polyline([(l3, sign_y + 29), (l3, 824), (294, 824), (294, 650), (l1 + 114, 650)], stroke=NAVY, sw=1.7, m_end="arr-navy")
    action(l1, 650, 224, 62, ["Inject Signed Ranked", "Memories into LLM Context"], BLUE_LIGHT, NAVY)
    c.line(l1, 681, l1, 738, stroke=NAVY, sw=1.7, m_end="arr-navy")
    c.uml_end_node(l1, 750, r=11)

    c.render("activity")


# ===========================================================================
# 5. UML 2.5 STATE MACHINE DIAGRAM (state) — Compact Balanced Vertical Grid!
# ===========================================================================
def build_state():
    c = SvgCanvas(1060, 760)
    c.title_banner(
        "UML State Machine Diagram — Bi-Temporal MemoryRecord Lifecycle",
        "Non-destructive temporal transitions from validation and embedding to active search, archival supersession, and purge"
    )

    def state_box(x, y, w, h, name, body_lines, fill="#FFFFFF", stroke=NAVY, hdr_fill=NAVY_SOFT):
        c.rect(x, y, w, h, fill=fill, stroke=stroke, sw=1.9, rx=14, shadow=True)
        # Header divider
        c.path(
            f"M {x} {y+28} L {x+w} {y+28}",
            fill="none", stroke=stroke, sw=1.2
        )
        c.text(x + w / 2, y + 15, name, size=12.5, fill=stroke, weight="700")
        c.multiline(x + 12, y + 30 + (h - 32) / 2, body_lines, size=10.5, lh=15.5,
                    fill=INK, weight="500", anchor="start", font=FONT_MONO, valign="middle")

    # Start Node (Top-Left)
    c.uml_start_node(74, 134, r=10)
    c.line(84, 134, 166, 134, stroke=NAVY, sw=1.8, m_end="open-navy")
    c.pill_label(122, 118, "add_memory()", size=9.8, fill=NAVY, bg="#FFFFFF", font=FONT_MONO, pad_x=4, pad_y=1)

    # State 1: PendingValidation (Top-Left/Center)
    state_box(
        170, 86, 336, 94, "PendingValidation",
        [
            "entry / validateLength(1..10000)",
            "do    / scanAndRedactSecrets(18 rules)",
        ],
        fill=BLUE_LIGHT, stroke=NAVY
    )

    # Transition: PendingValidation -> Rejected (Right)
    c.line(506, 134, 684, 134, stroke=RED, sw=1.8, m_end="open-red")
    c.pill_label(595, 118, "invalidContent", size=10, fill=RED, bg="#FFFFFF", weight="700", pad_x=4, pad_y=1)
    c.pill_label(595, 148, "[len == 0 || len > 10000]", size=9.5, fill=RED, bg="#FFFFFF", font=FONT_MONO, pad_x=4, pad_y=1)

    # State 2: Rejected (Top-Right)
    state_box(
        688, 92, 248, 82, "Rejected",
        [
            "do / return validationError",
            "   (never persisted to DB)",
        ],
        fill=RED_LIGHT, stroke=RED
    )
    # Rejected -> Final node (Right)
    c.line(936, 134, 984, 134, stroke=RED, sw=1.7, m_end="open-red")
    c.uml_end_node(998, 134, r=11)

    # Transition: PendingValidation -> Embedded (Down)
    c.line(338, 180, 338, 250, stroke=TEAL, sw=1.8, m_end="open-teal")
    c.pill_label(440, 214, "sanitized [valid] / redactSecrets()", size=10, fill=TEAL, bg="#FFFFFF", font=FONT_MONO, pad_x=5, pad_y=1)

    # State 3: Embedded (Middle-Left)
    state_box(
        170, 254, 336, 94, "Embedded",
        [
            "entry / generateMiniLM384()",
            "do    / checkStage1And2Rules(top20)",
        ],
        fill=TEAL_LIGHT, stroke=TEAL
    )

    # Transition: Embedded -> Active (Down)
    c.line(338, 348, 338, 430, stroke=GREEN, sw=1.8, m_end="open-green")
    c.pill_label(446, 388, "persisted / insertMemory() + insertVector()", size=10, fill=GREEN, bg="#FFFFFF", font=FONT_MONO, pad_x=5, pad_y=1)

    # State 4: Active (Lower-Left with generous left margin for self-loop!)
    state_box(
        152, 434, 326, 108, "Active",
        [
            "valid_from = t1, valid_until = NULL",
            "searchable in default hybrid RRF",
            "do / serve current-state context",
        ],
        fill=GREEN_LIGHT, stroke=GREEN
    )

    # Self-transition on Active (Left loop cleanly inside canvas!)
    c.path(
        "M 152 466 L 96 466 L 96 512 L 149 512",
        stroke=GREEN, sw=1.6, m_end="open-green"
    )
    c.text(84, 448, "searchHit()", size=9.6, fill=GREEN, weight="700", font=FONT_MONO)
    c.text(84, 530, "/ boostAccessCount()", size=9.2, fill=GREEN, font=FONT_MONO)

    # Transition: Active -> Superseded (Huge 186px clean corridor: 478..664!)
    c.line(478, 488, 660, 488, stroke=AMBER, sw=1.9, m_end="open-amber")
    c.pill_label(570, 452, "conflictingFactAdded", size=10.2, fill=AMBER, bg="#FFFFFF", weight="700", pad_x=4, pad_y=1)
    c.pill_label(570, 470, "[cosSim > 0.70 && rule]", size=9.4, fill=AMBER, bg="#FFFFFF", font=FONT_MONO, pad_x=4, pad_y=1)
    c.pill_label(570, 508, "/ valid_until=t2, log()", size=9.4, fill=AMBER, bg="#FFFFFF", font=FONT_MONO, pad_x=4, pad_y=1)

    # State 5: Superseded (Archived) (Middle/Lower-Right)
    state_box(
        664, 434, 344, 108, "Superseded (Archived)",
        [
            "valid_from = t1, valid_until = t2",
            "excluded from default RRF search",
            "queryable via get_memories_as_of(T)",
        ],
        fill=AMBER_LIGHT, stroke=AMBER
    )

    # Self-transition on Superseded (Top loop!)
    c.path(
        "M 782 434 L 782 390 L 892 390 L 892 431",
        stroke=AMBER, sw=1.6, m_end="open-amber"
    )
    c.pill_label(837, 366, "get_memories_as_of(T) [t1 \u2264 T < t2]", size=9.6, fill=AMBER, bg="#FFFFFF", font=FONT_MONO, pad_x=4, pad_y=1)
    c.text(837, 381, "/ returnHistorical()", size=9.2, fill=AMBER, font=FONT_MONO)

    # Transitions: Active -> Purged AND Superseded -> Purged
    c.polyline([(366, 542), (366, 668), (598, 668)], stroke=MUTED, sw=1.7, m_end="open-muted")
    c.pill_label(482, 650, "delete_memory(id) or", size=9.5, fill=MUTED, bg="#FFFFFF", font=FONT_MONO, pad_x=4, pad_y=1)
    c.pill_label(482, 684, "purgeWorkspace [confirmed]", size=9.5, fill=MUTED, bg="#FFFFFF", font=FONT_MONO, pad_x=4, pad_y=1)

    # Superseded -> Purged
    c.line(788, 542, 788, 620, stroke=MUTED, sw=1.7, m_end="open-muted")
    c.pill_label(890, 580, "purgeWorkspace [confirmed]", size=9.6, fill=MUTED, bg="#FFFFFF", font=FONT_MONO, pad_x=4, pad_y=1)

    # State 6: Purged (Bottom-Right)
    state_box(
        602, 624, 334, 86, "Purged",
        [
            "deleted from memories, FTS5,",
            "sqlite-vec + WAL VACUUM",
        ],
        fill=SLATE_ALT, stroke=MUTED
    )
    # Purged -> Final node
    c.line(936, 668, 984, 668, stroke=MUTED, sw=1.7, m_end="open-muted")
    c.uml_end_node(998, 668, r=11)

    # UML Note (Bottom-Left)
    c.uml_note(
        34, 624, 294, 92,
        [
            "Bi-Temporal Governance Invariant:",
            "Supersession never deletes rows. Only",
            "valid_until closes so time-travel queries",
            "and lineage diffs remain 100% intact.",
        ],
        size=10.2, lh=15.5
    )
    c.line(328, 652, 366, 616, stroke=NOTE_BORDER, sw=1.2, dash="4,3")

    c.render("state")


# ===========================================================================
# 6. UML 2.5 CLASS DIAGRAM (class) — Clean 3x3 Orthogonal Grid (Zero Tiny Text!)
# ===========================================================================
def build_class():
    c = SvgCanvas(1140, 860)
    c.title_banner(
        "UML Class Diagram — Persyst Core Engine Domain Model",
        "Strict modular decomposition showing composition, directed associations, multiplicities, and typed operations"
    )

    def class_box(x, y, w, name, attrs, methods, hdr_bg=NAVY_SOFT, stroke=NAVY):
        hh = 30
        lh = 15.5
        ah = len(attrs) * lh + 12
        mh = len(methods) * lh + 12
        th = hh + ah + mh
        c.rect(x, y, w, th, fill="#FFFFFF", stroke=stroke, sw=1.7, rx=5, shadow=True)
        c.rect(x, y, w, hh, fill=hdr_bg, stroke=stroke, sw=1.5, rx=5)
        c.rect(x, y + hh - 6, w, 6, fill=hdr_bg, stroke="none")
        c.line(x, y + hh, x + w, y + hh, stroke=stroke, sw=1.3)
        c.line(x, y + hh + ah, x + w, y + hh + ah, stroke=stroke, sw=1.1)
        # Class badge (C)
        c.circle(x + 16, y + hh / 2, 8.5, fill=stroke, stroke=stroke, sw=1)
        c.text(x + 16, y + hh / 2, "C", size=10, fill="#FFFFFF", weight="700")
        c.text(x + 31, y + hh / 2, name, size=12, fill=INK, weight="700", anchor="start")
        for i, a in enumerate(attrs):
            c.text(x + 10, y + hh + 12 + i * lh, a, size=10.2, fill=INK, font=FONT_MONO, anchor="start")
        for i, m in enumerate(methods):
            c.text(x + 10, y + hh + ah + 12 + i * lh, m, size=10.2, fill=NAVY_DARK, font=FONT_MONO, anchor="start")
        return th

    # Column X coordinates & widths (3 crisp columns with generous routing channels!)
    # Col 1: x=24..346 (w=322)
    # Col 2: x=402..750 (w=348)
    # Col 3: x=806..1116 (w=310)

    # Row 1: Protocol & Audit
    h_srv = class_box(
        24, 72, 310, "McpStdioServer",
        ["- serverName : String", "- version : String", "- httpEnabled : boolean"],
        ["+ startServer() : Promise<void>", "+ shutdown() : void"],
        hdr_bg=NAVY_SOFT, stroke=NAVY
    )
    h_rtr = class_box(
        402, 66, 352, "ToolRouter",
        ["- handlers : Map<String, Function>"],
        [
            "+ registerTools(srv : McpServer) : int",
            "+ addMemoryInternal(args) : Promise<Obj>",
            "+ saveConversationInsights(args) : Obj",
            "+ executeTool(name, args) : Promise<Obj>",
        ],
        hdr_bg=NAVY_SOFT, stroke=NAVY
    )
    h_att = class_box(
        812, 72, 304, "AttestationLedger",
        ["- keysDir : String", "- algorithm : String = \"Ed25519\""],
        [
            "+ initializeKeys() : void",
            "+ createAttestation(q, hits) : Attest",
            "+ verifyChainIntegrity(id?) : Report",
        ],
        hdr_bg=AMBER_LIGHT, stroke=AMBER
    )

    # Row 2: Governance & Hybrid Search
    h_sec = class_box(
        24, 296, 310, "SecretScanner",
        ["- patterns : RegExp[18]"],
        [
            "+ scanAndSanitize(text) : ScanResult",
            "+ redactSecrets(text) : String",
        ],
        hdr_bg=TEAL_LIGHT, stroke=TEAL
    )
    h_con = class_box(
        402, 296, 352, "ContradictionDetector",
        ["- cosThreshold : float = 0.70", "- antonymPairs : String[][]"],
        [
            "+ evaluatePair(old, new, sim) : RuleRes",
            "- isElaborationSubset(a, b) : boolean",
        ],
        hdr_bg=AMBER_LIGHT, stroke=AMBER
    )
    h_hyb = class_box(
        812, 296, 304, "HybridSearchEngine",
        ["- rrfK : int = 60", "- cache : LRUCache"],
        [
            "+ searchRRF(q, limit, opts) : Hit[]",
            "+ searchHybrid(q, limit) : Hit[]",
            "+ getOptimizedContext(q, maxTok) : Ctx",
        ],
        hdr_bg=TEAL_LIGHT, stroke=TEAL
    )

    # Row 3: Embeddings, Repository & Domain Record
    h_emb = class_box(
        24, 540, 310, "EmbeddingEngine",
        ["+ EMBED_DIM : int = 384", "- modelId : \"all-MiniLM-L6-v2\""],
        [
            "+ generateEmbedding(text) : Float32[384]",
            "- hashFallback(text) : Float32[384]",
        ],
        hdr_bg=TEAL_LIGHT, stroke=TEAL
    )
    h_rep = class_box(
        402, 514, 352, "MemoryRepository",
        ["+ WORKSPACE_ID : String", "- db : SQLCipherDatabase"],
        [
            "+ insertMemory(text, prov, ns) : int",
            "+ insertVector(id, vec384) : void",
            "+ searchKeyword(q, limit, ns) : Row[]",
            "+ searchVector(vec, k, ns) : Row[]",
            "+ getMemoriesAsOf(ts, ns) : Record[]",
            "+ logContradiction(old, new, r) : void",
            "+ purgeWorkspaceData(opts) : Report",
        ],
        hdr_bg=GREEN_LIGHT, stroke=GREEN
    )
    h_rec = class_box(
        812, 540, 304, "MemoryRecord",
        [
            "+ id : int",
            "+ workspace_id : String",
            "+ content : String",
            "+ valid_from : long",
            "+ valid_until : long?",
            "+ assertion_time : long",
            "+ namespace : String",
        ],
        [
            "+ isCurrentlyValid() : boolean",
            "+ isValidAt(ts : long) : boolean",
        ],
        hdr_bg=BLUE_LIGHT, stroke=NAVY
    )

    # --- Crisp Orthogonal Relationships (ZERO overlaps!) ---
    # 1. McpStdioServer ◆──1───1──> ToolRouter (composition)
    c.line(334, 134, 400, 134, stroke=NAVY, sw=1.7, m_start="comp-navy", m_end="open-navy")
    c.pill_label(368, 120, "owns", size=9.8, fill=NAVY, pad_x=3, pad_y=1)
    c.text(344, 147, "1", size=9.5, fill=MUTED)
    c.text(390, 147, "1", size=9.5, fill=MUTED)

    # 2. ToolRouter ──> SecretScanner (orthogonal elbow down-left)
    c.polyline([(470, 66 + h_rtr), (470, 244), (179, 244), (179, 294)], stroke=NAVY, sw=1.5, m_end="open-navy")
    c.pill_label(318, 244, "sanitizes via", size=9.6, fill=TEAL, pad_x=4, pad_y=1)

    # 3. ToolRouter ──> ContradictionDetector (straight down)
    c.line(578, 66 + h_rtr, 578, 294, stroke=NAVY, sw=1.5, m_end="open-navy")
    c.pill_label(578, 248, "invokes", size=9.6, fill=AMBER, pad_x=4, pad_y=1)

    # 4. ToolRouter ──> HybridSearchEngine (elbow right-down)
    c.polyline([(692, 66 + h_rtr), (692, 244), (918, 244), (918, 294)], stroke=NAVY, sw=1.5, m_end="open-navy")
    c.pill_label(780, 244, "delegates", size=9.6, fill=TEAL, pad_x=4, pad_y=1)

    # 5. ToolRouter ──> AttestationLedger (horizontal top-right)
    c.line(754, 134, 810, 134, stroke=AMBER, sw=1.5, m_end="open-amber")
    c.pill_label(782, 120, "verifies", size=9.5, fill=AMBER, pad_x=3, pad_y=1)

    # 6. HybridSearchEngine ──> AttestationLedger (straight up!)
    c.line(964, 296, 964, 72 + h_att + 2, stroke=AMBER, sw=1.6, m_end="open-amber")
    c.pill_label(1018, 250, "signs hits", size=9.6, fill=AMBER, pad_x=4, pad_y=1)

    # 7. ToolRouter / ContradictionDetector -> MemoryRepository (vertical channel at x=578)
    c.line(578, 296 + h_con, 578, 512, stroke=GREEN, sw=1.6, m_end="open-green")
    c.pill_label(578, 466, "reads / supersedes", size=9.6, fill=GREEN, pad_x=4, pad_y=1)

    # 8. HybridSearchEngine ──> EmbeddingEngine (clean channel y=482 across!)
    c.polyline([(870, 296 + h_hyb), (870, 484), (179, 484), (179, 538)], stroke=TEAL, sw=1.5, m_end="open-teal")
    c.pill_label(280, 484, "embeds query", size=9.6, fill=TEAL, pad_x=4, pad_y=1)

    # 9. HybridSearchEngine ──> MemoryRepository (clean channel y=458 -> x=700!)
    c.polyline([(928, 296 + h_hyb), (928, 460), (700, 460), (700, 512)], stroke=GREEN, sw=1.6, m_end="open-green")
    c.pill_label(818, 460, "BM25 + KNN", size=9.6, fill=GREEN, pad_x=4, pad_y=1)

    # 10. ToolRouter ──> EmbeddingEngine (clean left bus x=368 from ToolRouter down to EmbeddingEngine)
    c.polyline([(334, 594), (400, 594)], stroke=TEAL, sw=1.5, m_end="open-teal")
    c.pill_label(367, 578, "vec384", size=9.5, fill=TEAL, pad_x=3, pad_y=1)

    # 11. MemoryRepository ◆──1───0..*──> MemoryRecord (composition)
    c.line(754, 628, 810, 628, stroke=NAVY, sw=1.8, m_start="comp-navy", m_end="open-navy")
    c.pill_label(782, 612, "manages", size=9.6, fill=NAVY, pad_x=3, pad_y=1)
    c.text(764, 642, "1", size=9.5, fill=MUTED)
    c.text(798, 642, "0..*", size=9.5, fill=MUTED)

    # 12. AttestationLedger -> MemoryRepository (right margin bus x=1128? Better: note on MemoryRepository bottom or clean line via x=780)
    c.uml_note(
        24, 718, 310, 74,
        [
            "Architecture Rule:",
            "All SQL & encryption lives strictly inside",
            "MemoryRepository; upper domain classes",
            "never bypass SecretScanner or WORKSPACE_ID.",
        ],
        size=9.8, lh=14.5
    )

    c.render("class")


# ===========================================================================
# 7. RELATIONAL DATA MODEL DIAGRAM — CROW'S FOOT ERD (data-model-relational)
# ===========================================================================
def build_erd():
    c = SvgCanvas(1120, 840)
    c.title_banner(
        "Relational Data Model Diagram (Crow's Foot ERD) — Encrypted SQLite Schema",
        "Single-file SQLCipher (AES-256, WAL) database uniting bi-temporal core rows, FTS5/sqlite-vec virtual indexes, and Ed25519 audit ledger"
    )

    # Grouping Zones (like Last Signal Figure 3.8!)
    c.rect(22, 66, 362, 748, fill="#F8FAFC", stroke=BLUE_BORDER, sw=1.4, rx=8, dash="6,4")
    c.text(203, 84, "Core Bi-Temporal Storage", size=11.5, fill=NAVY, weight="700")

    c.rect(454, 66, 644, 244, fill="#F4FBF9", stroke=TEAL_BORDER, sw=1.4, rx=8, dash="6,4")
    c.text(776, 84, "Hybrid Search Virtual Indexes (Synchronized 1-to-0..1)", size=11.5, fill=TEAL, weight="700")

    c.rect(454, 330, 644, 240, fill="#FFFDF7", stroke=AMBER_BORDER, sw=1.4, rx=8, dash="6,4")
    c.text(776, 348, "Temporal Supersession & Provenance Lineage", size=11.5, fill=AMBER, weight="700")

    c.rect(454, 590, 644, 224, fill="#F8FAFC", stroke=NAVY, sw=1.4, rx=8, dash="6,4")
    c.text(776, 608, "Cryptographic Audit Ledger (Hash-Chained Ed25519)", size=11.5, fill=NAVY, weight="700")

    def table_box(x, y, w, title, rows, hdr_bg=NAVY, stroke=NAVY):
        hh = 28
        rh = 20
        th = hh + len(rows) * rh + 6
        c.rect(x, y, w, th, fill="#FFFFFF", stroke=stroke, sw=1.7, rx=5, shadow=True)
        c.rect(x, y, w, hh, fill=hdr_bg, stroke=stroke, sw=1.4, rx=5)
        c.rect(x, y + hh - 6, w, 6, fill=hdr_bg, stroke="none")
        c.text(x + w / 2, y + hh / 2, title, size=11.5, fill="#FFFFFF", weight="700")
        for i, (badge, col, typ) in enumerate(rows):
            ry = y + hh + 12 + i * rh
            if i % 2 == 1:
                c.rect(x + 1, ry - 9, w - 2, rh, fill="#F8FAFC", stroke="none")
            if badge:
                bc = AMBER if "PK" in badge else BLUE
                bg = AMBER_LIGHT if "PK" in badge else BLUE_LIGHT
                bw = 38 if "," in badge else 24
                c.rect(x + 7, ry - 7, bw, 14, fill=bg, stroke=bc, sw=0.9, rx=3)
                c.text(x + 7 + bw / 2, ry, badge, size=8.5, fill=bc, weight="700")
                cx_col = x + 13 + bw
            else:
                cx_col = x + 12
            c.text(cx_col, ry, col, size=10.3, fill=INK, weight="600" if badge else "500",
                   font=FONT_MONO, anchor="start")
            c.text(x + w - 10, ry, typ, size=9.6, fill=MUTED, font=FONT_MONO, anchor="end")
        return th

    # Table 1: memories (Left column)
    t_mem_y = 148
    h_mem = table_box(
        42, t_mem_y, 322, "memories",
        [
            ("PK", "id", "INTEGER"),
            ("FK", "parent_id", "INTEGER NULL"),
            ("",   "workspace_id", "TEXT NOT NULL"),
            ("",   "namespace", "TEXT DEFAULT 'shared'"),
            ("",   "content", "TEXT NOT NULL"),
            ("",   "summary", "TEXT"),
            ("",   "importance_score", "REAL DEFAULT 1.0"),
            ("",   "valid_from", "INTEGER NOT NULL"),
            ("",   "valid_until", "INTEGER NULL"),
            ("",   "assertion_time", "INTEGER NOT NULL"),
            ("",   "created_at", "INTEGER NOT NULL"),
            ("",   "last_accessed", "INTEGER NOT NULL"),
            ("",   "access_count", "INTEGER DEFAULT 0"),
        ],
        hdr_bg=NAVY, stroke=NAVY
    )

    # Self-ref loop on memories (parent_id) cleanly above memories!
    c.path("M 140 148 L 140 118 L 266 118 L 266 148", stroke=NAVY, sw=1.5)
    # Crow's foot on right leg (0..*) & zero-or-one on left leg (0..1)
    c.circle(140, 138, 4, fill="#FFFFFF", stroke=NAVY, sw=1.3)
    c.line(134, 143, 146, 143, stroke=NAVY, sw=1.3)
    c.circle(266, 134, 4, fill="#FFFFFF", stroke=NAVY, sw=1.3)
    c.line(266, 138, 259, 148, stroke=NAVY, sw=1.3)
    c.line(266, 138, 273, 148, stroke=NAVY, sw=1.3)
    c.pill_label(203, 108, "parent_id (0..1 \u2192 0..*)", size=9.5, fill=NAVY, bg="#F8FAFC", pad_x=4, pad_y=1)

    # Key note below memories
    c.uml_note(
        42, 488, 322, 118,
        [
            "Bi-Temporal Semantics:",
            "\u2022 Active row: valid_until IS NULL",
            "\u2022 Superseded: valid_until = t_close",
            "\u2022 As-Of T: valid_from \u2264 T < valid_until",
            "    AND assertion_time \u2264 T",
            "\u2022 Isolated by canonical workspace_id",
        ],
        size=10.2, lh=16
    )

    # Crow's Foot Legend Box bottom-left
    c.rect(42, 634, 322, 152, fill="#FFFFFF", stroke=SLATE_BORDER, sw=1.3, rx=6)
    c.text(56, 654, "Crow's Foot Cardinality Legend", size=11, fill=NAVY, weight="700", anchor="start")
    leg_items = [
        ("||",  "Exactly one (mandatory parent)", 684),
        ("|o",  "Zero or one (optional virtual sync)", 712),
        ("o<",  "Zero or many (audit / lineage)", 740),
        ("- -", "Logical JSON ID reference", 768),
    ]
    for sym, desc, ly in leg_items:
        c.text(72, ly, sym, size=11, fill=NAVY, weight="700", font=FONT_MONO)
        c.text(104, ly, desc, size=10.3, fill=MUTED, anchor="start")

    # Table 2 & 3: Virtual Indexes (Top-Right)
    table_box(
        476, 104, 600, "memories_fts  (SQLite FTS5 Virtual Table)",
        [
            ("PK,FK", "rowid", "INTEGER  (FK \u2192 memories.id)"),
            ("",      "content", "TEXT  (porter unicode61 tokenizer)"),
        ],
        hdr_bg=TEAL, stroke=TEAL
    )
    table_box(
        476, 206, 600, "memories_vec  (sqlite-vec Virtual Table)",
        [
            ("PK,FK", "rowid", "INTEGER  (FK \u2192 memories.id)"),
            ("",      "embedding", "FLOAT[384]  (L2-normalized MiniLM)"),
        ],
        hdr_bg=TEAL, stroke=TEAL
    )

    # Table 4 & 5: Contradictions & Provenance (Middle-Right, side by side!)
    table_box(
        476, 368, 304, "contradictions",
        [
            ("PK", "id", "INTEGER"),
            ("FK", "old_memory_id", "INTEGER NOT NULL"),
            ("FK", "new_memory_id", "INTEGER NOT NULL"),
            ("",   "workspace_id", "TEXT NOT NULL"),
            ("",   "reason", "TEXT"),
            ("",   "detected_at", "INTEGER NOT NULL"),
        ],
        hdr_bg=AMBER, stroke=AMBER
    )
    table_box(
        798, 368, 280, "provenance",
        [
            ("PK", "id", "INTEGER"),
            ("FK", "memory_id", "INTEGER NOT NULL"),
            ("",   "workspace_id", "TEXT NOT NULL"),
            ("",   "source_type", "TEXT NOT NULL"),
            ("",   "source_id", "TEXT NULL"),
            ("",   "confidence", "REAL DEFAULT 1.0"),
            ("",   "created_at", "INTEGER NOT NULL"),
        ],
        hdr_bg=GREEN, stroke=GREEN
    )

    # Table 6: Attestations (Bottom-Right)
    table_box(
        476, 628, 600, "attestations  (Hash-Chained Ed25519 Retrieval Proof)",
        [
            ("PK", "attestation_id", "TEXT  (UUID v4)"),
            ("",   "workspace_id", "TEXT NOT NULL"),
            ("",   "query", "TEXT  (SHA-256 hash / redacted)"),
            ("",   "memories_retrieved", "TEXT  (JSON [{id, hash, score}])"),
            ("",   "previous_hash", "TEXT NULL  (SHA-256 chain link)"),
            ("",   "signature", "TEXT NOT NULL  (RFC 8032 Ed25519)"),
            ("",   "hash", "TEXT NOT NULL  (SHA-256 digest)"),
        ],
        hdr_bg=NAVY, stroke=NAVY
    )

    def draw_one_bar(x, y, horiz=True):
        if horiz:
            c.line(x, y - 6, x, y + 6, stroke=NAVY, sw=1.5)
            c.line(x + 5, y - 6, x + 5, y + 6, stroke=NAVY, sw=1.5)
        else:
            c.line(x - 6, y, x + 6, y, stroke=NAVY, sw=1.5)
            c.line(x - 6, y + 5, x + 6, y + 5, stroke=NAVY, sw=1.5)

    def draw_zero_or_one_right(x, y):
        c.circle(x - 13, y, 4.2, fill="#FFFFFF", stroke=NAVY, sw=1.4)
        c.line(x - 5, y - 6, x - 5, y + 6, stroke=NAVY, sw=1.5)

    def draw_zero_or_many_right(x, y):
        c.circle(x - 15, y, 4.2, fill="#FFFFFF", stroke=NAVY, sw=1.4)
        c.line(x - 11, y, x, y - 7, stroke=NAVY, sw=1.5)
        c.line(x - 11, y, x, y + 7, stroke=NAVY, sw=1.5)
        c.line(x - 11, y, x, y, stroke=NAVY, sw=1.5)

    def draw_zero_or_many_bottom(x, y):
        c.circle(x, y + 15, 4.2, fill="#FFFFFF", stroke=NAVY, sw=1.4)
        c.line(x, y + 11, x - 7, y, stroke=NAVY, sw=1.5)
        c.line(x, y + 11, x + 7, y, stroke=NAVY, sw=1.5)
        c.line(x, y + 11, x, y, stroke=NAVY, sw=1.5)

    # --- 100% Orthogonal Crow's Foot Connectors ---
    # 1. memories -> memories_fts (1 : 0..1)
    c.polyline([(364, 180), (412, 180), (412, 146), (476, 146)], stroke=NAVY, sw=1.6)
    draw_one_bar(370, 180)
    draw_zero_or_one_right(476, 146)
    c.pill_label(418, 128, "1 : 0..1", size=9.2, fill=TEAL, bg="#FFFFFF", pad_x=3, pad_y=1)

    # 2. memories -> memories_vec (1 : 0..1)
    c.polyline([(364, 248), (476, 248)], stroke=NAVY, sw=1.6)
    draw_one_bar(370, 248)
    draw_zero_or_one_right(476, 248)
    c.pill_label(420, 234, "1 : 0..1", size=9.2, fill=TEAL, bg="#FFFFFF", pad_x=3, pad_y=1)

    # 3. memories -> contradictions (1 : 0..*)
    c.polyline([(364, 384), (426, 384), (426, 434), (476, 434)], stroke=NAVY, sw=1.6)
    draw_one_bar(370, 384)
    draw_zero_or_many_right(476, 434)
    c.pill_label(446, 412, "1 : 0..*", size=9.2, fill=AMBER, bg="#FFFFFF", pad_x=3, pad_y=1)

    # 4. memories -> provenance (1 : 0..* via clean channel at y=556 under contradictions!)
    c.polyline([(364, 414), (408, 414), (408, 558), (938, 558), (938, 540)], stroke=NAVY, sw=1.6)
    draw_one_bar(370, 414)
    draw_zero_or_many_bottom(938, 540)
    c.pill_label(660, 558, "1 : 0..* attributed by", size=9.2, fill=GREEN, bg="#FFFDF7", pad_x=4, pad_y=1)

    # 5. memories -> attestations (dashed logical JSON reference via x=394)
    c.polyline([(364, 438), (396, 438), (396, 706), (476, 706)], stroke=BLUE, sw=1.5, dash="5,4", m_end="open-blue")
    c.pill_label(418, 690, "JSON refs", size=9.2, fill=BLUE, bg="#FFFFFF", pad_x=3, pad_y=1)

    c.render("data-model-relational")


# ===========================================================================
# 8. UML 2.5 COMPONENT DIAGRAM (component) — Clean 3-Tier Orthogonal Architecture
# ===========================================================================
def build_component():
    c = SvgCanvas(1100, 780)
    c.title_banner(
        "UML Component Diagram — Runtime Interfaces & Dependencies",
        "Local-first MCP stdio process boundaries, provided/required interfaces, and zero-egress encrypted persistence"
    )

    def comp_box(x, y, w, h, title, sub_lines, fill="#FFFFFF", stroke=NAVY):
        c.rect(x, y, w, h, fill=fill, stroke=stroke, sw=1.7, rx=6, shadow=True)
        c.uml_component_icon(x + w - 24, y + 8, stroke=stroke)
        c.text(x + (w - 22) / 2, y + 15, "\u00abcomponent\u00bb", size=9.5, fill=MUTED, style="italic")
        c.text(x + (w - 18) / 2, y + 32, title, size=11.5, fill=INK, weight="700")
        if sub_lines:
            c.multiline(x + w / 2, y + 38 + (h - 42) / 2, sub_lines, size=10, lh=13.5, fill=MUTED, weight="500")

    # Tier 1: External MCP Clients Container
    c.rect(28, 66, 1044, 114, fill="#F8FAFC", stroke=BLUE_BORDER, sw=1.5, rx=8, dash="6,4")
    c.text(550, 84, "External MCP Host Clients & Local CLI (Host Processes)", size=12, fill=NAVY, weight="700")

    comp_box(54,  98, 290, 68, "Claude Desktop App", ["Anthropic MCP Host (stdio)"], BLUE_LIGHT, NAVY)
    comp_box(405, 98, 290, 68, "AI Coding IDEs", ["Cursor  \u2022  VS Code  \u2022  Antigravity"], BLUE_LIGHT, NAVY)
    comp_box(756, 98, 290, 68, "CLI Setup & Eval Runner", ["bin/init.js  \u2022  doctor  \u2022  benchmark"], BLUE_LIGHT, NAVY)

    # Tier 2: Persyst Local MCP Server Container (drawn BEFORE incoming arrows so arrows land visibly on Router!)
    c.rect(28, 236, 1044, 412, fill="#FAFBFD", stroke=NAVY, sw=2.0, rx=10, shadow=True)
    c.text(46, 254, "Persyst Local MCP Server Process (Node.js v20+ ESM  \u2022  Zero Cloud Egress)", size=12, fill=NAVY, weight="700", anchor="start")

    # Router (Top-Center inside server)
    comp_box(372, 270, 356, 68, "MCP Stdio & Tool Router", ["src/server.js  \u2022  src/tools.js  \u2022  Zod schemas"], TEAL_LIGHT, TEAL)

    # UML Provided Interface Lollipop (IMcpStdio) & CLI direct config/eval arrow ON TOP!
    c.polyline([(199, 166), (199, 206), (536, 206)], stroke=NAVY, sw=1.6, dash="5,4")
    c.line(550, 166, 550, 198, stroke=NAVY, sw=1.6, dash="5,4")
    c.circle(550, 206, 8, fill=TEAL, stroke=NAVY, sw=1.6)
    c.line(550, 214, 550, 268, stroke=TEAL, sw=1.8, m_end="arr-teal")
    c.pill_label(374, 206, "JSON-RPC 2.0 (stdio pipe)", size=9.8, fill=NAVY, bg="#FFFFFF", pad_x=5, pad_y=1)
    c.pill_label(614, 206, "IMcpStdio", size=10.2, fill=TEAL, bg="#FFFFFF", weight="700", pad_x=5, pad_y=1)

    c.polyline([(901, 166), (901, 304), (732, 304)], stroke=BLUE, sw=1.5, dash="5,4", m_end="open-blue")
    c.pill_label(848, 206, "CLI / eval API", size=9.6, fill=BLUE, bg="#FFFFFF", pad_x=5, pad_y=1)

    # Middle 3 Pipeline Components (cleanly spaced across width!)
    comp_box(54,  396, 300, 84, "Write & Governance Pipeline", ["SecretScanner (18 patterns)", "ContradictionDetector (Stage 1 & 2)"], AMBER_LIGHT, AMBER)
    comp_box(400, 396, 300, 84, "Hybrid RRF Read Pipeline", ["FTS5 BM25 + sqlite-vec KNN", "RRF (k=60) + Bi-Temporal Filter"], TEAL_LIGHT, TEAL)
    comp_box(746, 396, 300, 84, "Cryptographic Audit Engine", ["Ed25519 Digital Signatures", "SHA-256 Hash-Chained Ledger"], AMBER_LIGHT, AMBER)

    # Router -> 3 Pipelines (100% orthogonal bus at y=364!)
    c.line(550, 338, 550, 394, stroke=NAVY, sw=1.7, m_end="arr-navy")
    c.polyline([(550, 362), (204, 362), (204, 394)], stroke=NAVY, sw=1.7, m_end="arr-navy")
    c.polyline([(550, 362), (896, 362), (896, 394)], stroke=NAVY, sw=1.7, m_end="arr-navy")
    c.pill_label(330, 362, "add_memory / insights", size=9.6, fill=AMBER, bg="#FAFBFD", pad_x=5, pad_y=1)
    c.pill_label(550, 376, "search / as_of", size=9.6, fill=TEAL, bg="#FAFBFD", pad_x=4, pad_y=1)
    c.pill_label(748, 362, "verify_attestation", size=9.6, fill=AMBER, bg="#FAFBFD", pad_x=5, pad_y=1)

    # Hybrid Read -> Audit Engine (horizontal sign call!)
    c.line(700, 438, 744, 438, stroke=AMBER, sw=1.6, m_end="arr-amber")
    c.pill_label(722, 422, "sign", size=9.4, fill=AMBER, bg="#FAFBFD", pad_x=3, pad_y=1)

    # Lower 2 Engine Components inside Server
    comp_box(114, 542, 344, 82, "Local Embedding Engine", ["all-MiniLM-L6-v2 (ONNX CPU, 384-d)", "Offline deterministic hash fallback"], GREEN_LIGHT, GREEN)
    comp_box(556, 542, 432, 82, "Bi-Temporal Storage Engine", ["better-sqlite3-multiple-ciphers (AES-256 WAL)", "FTS5 Porter Index + sqlite-vec KNN"], GREEN_LIGHT, GREEN)

    # Clean orthogonal connectors from Middle -> Lower Engines
    # Write -> Embedding
    c.line(204, 480, 204, 540, stroke=GREEN, sw=1.6, m_end="arr-green")
    c.pill_label(144, 510, "embed(384-d)", size=9.5, fill=GREEN, bg="#FAFBFD", pad_x=4, pad_y=1)
    # Hybrid Read -> Embedding (elbow at y=506)
    c.polyline([(486, 480), (486, 510), (356, 510), (356, 540)], stroke=TEAL, sw=1.6, m_end="arr-teal")
    c.pill_label(422, 510, "embed(query)", size=9.5, fill=TEAL, bg="#FAFBFD", pad_x=4, pad_y=1)
    # Write -> Storage (elbow at y=524)
    c.polyline([(280, 480), (280, 526), (620, 526), (620, 540)], stroke=AMBER, sw=1.6, m_end="arr-amber")
    c.pill_label(522, 526, "ACID write + supersede", size=9.4, fill=AMBER, bg="#FAFBFD", pad_x=4, pad_y=1)
    # Hybrid Read -> Storage (straight down at x=646)
    c.polyline([(624, 480), (624, 504), (746, 504), (746, 540)], stroke=TEAL, sw=1.6, m_end="arr-teal")
    c.pill_label(696, 504, "BM25 + KNN", size=9.4, fill=TEAL, bg="#FAFBFD", pad_x=4, pad_y=1)
    # Audit -> Storage (straight down at x=896)
    c.line(896, 480, 896, 540, stroke=AMBER, sw=1.6, m_end="arr-amber")
    c.pill_label(954, 510, "append chain", size=9.5, fill=AMBER, bg="#FAFBFD", pad_x=4, pad_y=1)

    # Tier 3: Persistent Encrypted SQLite Cylinder & Keystore
    c.line(772, 624, 772, 676, stroke=NAVY, sw=1.8, m_end="arr-navy")
    c.pill_label(854, 658, "AES-256 WAL I/O", size=9.8, fill=NAVY, bg="#FFFFFF", pad_x=4, pad_y=1)

    # Database cylinder (Bottom-Right)
    dbx, dby, dbw, dbh = 548, 682, 448, 74
    c.rect(dbx, dby + 10, dbw, dbh - 20, fill=GREEN_LIGHT, stroke=GREEN, sw=1.7)
    c.ellipse(dbx + dbw / 2, dby + dbh - 10, dbw / 2, 10, fill=GREEN_LIGHT, stroke=GREEN, sw=1.7)
    c.rect(dbx + 1, dby + 10, dbw - 2, dbh - 22, fill=GREEN_LIGHT, stroke="none")
    c.ellipse(dbx + dbw / 2, dby + 10, dbw / 2, 10, fill="#DCFCE7", stroke=GREEN, sw=1.7)
    c.text(dbx + dbw / 2, dby + 36, "Encrypted Workspace SQLite Database", size=11.5, fill=NAVY, weight="700")
    c.text(dbx + dbw / 2, dby + 54, "~/.scopekeep/workspaces/<sha256>/scopekeep.db", size=10, fill=MUTED, font=FONT_MONO)

    # Keystore box (Bottom-Left)
    c.rect(114, 684, 344, 68, fill=AMBER_LIGHT, stroke=AMBER, sw=1.6, rx=6, shadow=True)
    c.uml_artifact_icon(434, 694, stroke=AMBER)
    c.text(276, 708, "Workspace Keystore & Ed25519 Keys", size=11.2, fill=NAVY, weight="700")
    c.text(276, 728, "POSIX 0600 permissions  \u2022  Local-only", size=10, fill=MUTED, font=FONT_MONO)
    c.polyline([(548, 718), (458, 718)], stroke=AMBER, sw=1.5, dash="5,4", m_end="open-amber")
    c.pill_label(503, 704, "0600 key", size=9.2, fill=AMBER, bg="#FFFFFF", pad_x=3, pad_y=1)

    c.render("component")


# ===========================================================================
# 9. UML 2.5 PACKAGE DIAGRAM (package) — Clean Acyclic Layered Layout (Last Signal Style!)
# ===========================================================================
def build_package():
    c = SvgCanvas(1040, 620)
    c.title_banner(
        "UML Package Diagram — Acyclic Modular Repository Structure",
        "Upper interface and evaluation packages depend strictly downward with zero circular module imports"
    )

    def pkg_box(x, y, w, h, tab_txt, title, files_lines, fill="#FFFFFF", stroke=NAVY, tab_bg=NAVY_SOFT):
        tw = max(112, len(tab_txt) * 7.2 + 24)
        th = 22
        c.rect(x, y, tw, th, fill=tab_bg, stroke=stroke, sw=1.6, rx=3)
        c.text(x + tw / 2, y + th / 2, tab_txt, size=10, fill=stroke, weight="700")
        c.rect(x, y + th - 1, w, h - th, fill=fill, stroke=stroke, sw=1.7, rx=4, shadow=True)
        c.text(x + w / 2, y + th + 18, title, size=12, fill=INK, weight="700")
        c.multiline(x + w / 2, y + th + 32 + (h - th - 36) / 2, files_lines, size=10, lh=14.5,
                    fill=MUTED, font=FONT_MONO)

    # Row 1: Entry points (CLI & Evaluation)
    pkg_box(50,  78, 410, 108, "cli & bootstrap", "bin/ + index.js",
            ["index.js, bin/init.js, bin/diagnostics.js", "bin/privacy.js, bin/export.js, bin/import.js"],
            BLUE_LIGHT, NAVY, NAVY_SOFT)
    pkg_box(580, 78, 410, 108, "evaluation-suite", "test/ & benchmark",
            ["test/test_fyp_mvp.js (33+ automated tests)", "Express.js 400-commit 3-mode runner"],
            PURPLE_LIGHT, PURPLE, "#EDE9FE")

    # Row 2: MCP Protocol Interface
    pkg_box(270, 232, 500, 96, "mcp-interface", "MCP Protocol & Tool Dispatch",
            ["src/server.js, src/server-instructions.js", "src/tools.js, src/sdk.js (JSON-RPC 2.0 stdio)"],
            TEAL_LIGHT, TEAL, "#CCFBF1")

    # Row 3: Retrieval & Temporal Governance (Side by Side)
    pkg_box(50,  378, 440, 102, "hybrid-retrieval", "Hybrid Lexical-Semantic Pipeline",
            ["src/search.js (BM25 + RRF k=60 + as_of)", "src/embeddings.js (MiniLM 384-d), src/cache.js"],
            TEAL_LIGHT, TEAL, "#CCFBF1")
    pkg_box(550, 378, 440, 102, "temporal-governance", "Security, Supersession & Audit",
            ["src/contradiction-detector.js (Stage 1 & 2)", "src/secret-scanner.js, src/attestation.js"],
            AMBER_LIGHT, AMBER, "#FEF3C7")

    # Row 4: Foundational Persistence Layer
    pkg_box(160, 514, 520, 86, "bitemporal-storage", "Embedded Encrypted SQLite Core",
            ["src/database.js (SQLCipher AES-256 + WAL + FTS5 + sqlite-vec)", "src/paths.js (Canonical SHA-256 Workspace Isolation)"],
            GREEN_LIGHT, GREEN, "#DCFCE7")

    # UML Note bottom-right
    c.uml_note(
        710, 516, 280, 84,
        [
            "Dependency Invariant:",
            "No cyclic dependencies exist.",
            "All upper packages import downward",
            "into bitemporal-storage only.",
        ],
        size=10, lh=14.5
    )

    # Clean 100% Orthogonal Dashed <<import>> / <<evaluate>> Arrows
    # cli -> mcp-interface (touches top of mcp-interface tab!)
    c.polyline([(340, 186), (340, 230)], stroke=NAVY, sw=1.5, dash="5,4", m_end="open-navy")
    c.pill_label(392, 208, "\u00abimport\u00bb", size=9.4, fill=NAVY, pad_x=4, pad_y=1)

    # cli -> bitemporal-storage (left rail x=22)
    c.polyline([(50, 146), (22, 146), (22, 566), (158, 566)], stroke=NAVY, sw=1.4, dash="5,4", m_end="open-navy")
    c.pill_label(88, 552, "\u00abimport\u00bb", size=9.2, fill=NAVY, pad_x=3, pad_y=1)

    # eval -> mcp-interface (extends right onto top border of mcp-interface body y=252!)
    c.polyline([(676, 186), (676, 250)], stroke=PURPLE, sw=1.5, dash="5,4", m_end="open-navy")
    c.pill_label(732, 214, "\u00abevaluate\u00bb", size=9.4, fill=PURPLE, pad_x=4, pad_y=1)

    # eval -> temporal-governance (right rail x=1018)
    c.polyline([(990, 146), (1018, 146), (1018, 436), (992, 436)], stroke=PURPLE, sw=1.4, dash="5,4", m_end="open-navy")
    c.pill_label(970, 290, "\u00abevaluate\u00bb", size=9.2, fill=PURPLE, pad_x=3, pad_y=1)

    # mcp-interface -> hybrid-retrieval & temporal-governance (cleanly touches package bodies!)
    c.polyline([(400, 328), (400, 396)], stroke=TEAL, sw=1.5, dash="5,4", m_end="open-teal")
    c.pill_label(346, 360, "\u00abimport\u00bb", size=9.4, fill=TEAL, pad_x=4, pad_y=1)
    c.polyline([(640, 328), (640, 376)], stroke=AMBER, sw=1.5, dash="5,4", m_end="open-amber")
    c.pill_label(696, 352, "\u00abimport\u00bb", size=9.4, fill=AMBER, pad_x=4, pad_y=1)

    # hybrid-retrieval -> temporal-governance (attestation)
    c.line(490, 434, 548, 434, stroke=AMBER, sw=1.5, dash="5,4", m_end="open-amber")
    c.pill_label(519, 419, "\u00absign\u00bb", size=9.2, fill=AMBER, pad_x=3, pad_y=1)

    # hybrid-retrieval & temporal-governance -> bitemporal-storage (cleanly touches top border!)
    c.line(320, 480, 320, 532, stroke=GREEN, sw=1.6, dash="5,4", m_end="open-green")
    c.pill_label(268, 502, "\u00abimport\u00bb", size=9.4, fill=GREEN, pad_x=4, pad_y=1)
    c.line(600, 480, 600, 532, stroke=GREEN, sw=1.6, dash="5,4", m_end="open-green")
    c.pill_label(650, 502, "\u00abimport\u00bb", size=9.4, fill=GREEN, pad_x=4, pad_y=1)

    c.render("package")


# ===========================================================================
# 10. UML 2.5 3D DEPLOYMENT DIAGRAM (deployment) — Authentic 3D Device Cubes
# ===========================================================================
def build_deployment():
    c = SvgCanvas(1080, 740)
    c.title_banner(
        "UML Deployment Diagram — Local-First Developer Workstation Topology",
        "Single-machine offline execution with zero open network ports and encrypted workspace storage"
    )

    # Outer 3D Device Cube: Developer Workstation
    c.uml_3d_cube(
        30, 82, 1006, 636,
        "device", "Developer Workstation  (Linux / macOS / Windows  \u2022  Commodity CPU  \u2022  Zero Cloud Egress)",
        depth=16, fill="#FAFBFD", top_fill="#DCE6F5", side_fill="#C4D4EC", stroke=NAVY
    )

    def artifact_card(x, y, w, h, stereo, title, detail, fill="#FFFFFF", stroke=NAVY):
        c.rect(x, y, w, h, fill=fill, stroke=stroke, sw=1.4, rx=5)
        c.uml_artifact_icon(x + w - 20, y + 7, stroke=stroke)
        c.text(x + (w - 16) / 2, y + 14, f"\u00ab{stereo}\u00bb", size=9.2, fill=MUTED, style="italic")
        c.text(x + (w - 14) / 2, y + 30, title, size=10.8, fill=INK, weight="700")
        c.text(x + w / 2, y + 47, detail, size=9.6, fill=MUTED, font=FONT_MONO)

    # Top Row: 3 Client Execution Nodes
    c.uml_3d_cube(62,  144, 284, 118, "client application", "Claude Desktop App",
                  depth=10, fill=BLUE_LIGHT, top_fill="#DBEAFE", side_fill="#BFDBFE", stroke=NAVY)
    artifact_card(80, 186, 248, 62, "artifact", "MCP Host Config", "claude_desktop_config.json", "#FFFFFF", BLUE_BORDER)

    c.uml_3d_cube(388, 144, 284, 118, "client application", "AI Coding IDEs",
                  depth=10, fill=BLUE_LIGHT, top_fill="#DBEAFE", side_fill="#BFDBFE", stroke=NAVY)
    artifact_card(406, 186, 248, 62, "artifact", "IDE MCP Integrations", "Cursor / VS Code / Antigravity", "#FFFFFF", BLUE_BORDER)

    c.uml_3d_cube(714, 144, 284, 118, "client tool", "Developer CLI & Tests",
                  depth=10, fill=BLUE_LIGHT, top_fill="#DBEAFE", side_fill="#BFDBFE", stroke=NAVY)
    artifact_card(732, 186, 248, 62, "artifact", "CLI & Evaluation Suite", "bin/init.js, doctor, npm test", "#FFFFFF", BLUE_BORDER)

    # Middle Execution Environment 3D Cube: Node.js Process
    c.uml_3d_cube(116, 336, 830, 174, "execution environment", "Node.js v20.19+ ESM Process  (Persyst Engine)",
                  depth=12, fill=TEAL_LIGHT, top_fill="#CCFBF1", side_fill="#99F6E4", stroke=TEAL, title_color=TEAL)

    artifact_card(142, 384, 372, 108, "artifact", "MCP Server & Governance Modules",
                  "index.js  \u2022  src/server.js  \u2022  src/tools.js", "#FFFFFF", TEAL)
    c.text(328, 452, "src/contradiction-detector.js  \u2022  src/attestation.js", size=9.4, fill=MUTED, font=FONT_MONO)
    c.text(328, 472, "Zero runtime outbound sockets (offline-first)", size=9.4, fill=TEAL, weight="600")

    artifact_card(544, 384, 376, 108, "artifact", "Local ONNX & Native SQLite Bindings",
                  "all-MiniLM-L6-v2 (384-d CPU ONNX)", "#FFFFFF", TEAL)
    c.text(732, 452, "better-sqlite3-multiple-ciphers + sqlite-vec", size=9.4, fill=MUTED, font=FONT_MONO)
    c.text(732, 472, "Peak RAM \u2264 300 MB  \u2022  No discrete GPU required", size=9.4, fill=TEAL, weight="600")

    # Communication Paths Top -> Middle
    c.line(204, 262, 204, 324, stroke=NAVY, sw=1.7, m_start="arr-navy", m_end="arr-navy")
    c.pill_label(204, 294, "JSON-RPC 2.0 (stdio)", size=9.5, fill=NAVY, bg="#FAFBFD", pad_x=5, pad_y=1)

    c.line(530, 262, 530, 324, stroke=NAVY, sw=1.7, m_start="arr-navy", m_end="arr-navy")
    c.pill_label(530, 294, "JSON-RPC 2.0 (stdio)", size=9.5, fill=NAVY, bg="#FAFBFD", pad_x=5, pad_y=1)

    c.line(856, 262, 856, 324, stroke=BLUE, sw=1.7, m_start="arr-blue", m_end="arr-blue")
    c.pill_label(856, 294, "Local IPC / node:test", size=9.5, fill=BLUE, bg="#FAFBFD", pad_x=5, pad_y=1)

    # Bottom Storage Nodes (2 3D Cubes)
    c.uml_3d_cube(62,  576, 448, 120, "storage node", "Encrypted Local Storage (~/.scopekeep/)",
                  depth=10, fill=GREEN_LIGHT, top_fill="#DCFCE7", side_fill="#BBF7D0", stroke=GREEN, title_color=GREEN)
    artifact_card(82, 620, 408, 62, "database", "AES-256 SQLite WAL + FTS5 + sqlite-vec",
                  "workspaces/<sha256>/scopekeep.db  |  keys (0600)", "#FFFFFF", GREEN)

    c.uml_3d_cube(562, 576, 436, 120, "storage node", "Local Git Repository & Benchmark Corpus",
                  depth=10, fill=AMBER_LIGHT, top_fill="#FEF3C7", side_fill="#FDE68A", stroke=AMBER, title_color=AMBER)
    artifact_card(582, 620, 396, 62, "artifact", "Version History & Evaluation Split",
                  ".git/ (Active Repo / Express.js 400-Commit Corpus)", "#FFFFFF", AMBER)

    # Middle -> Storage paths
    c.line(316, 510, 316, 564, stroke=GREEN, sw=1.8, m_start="arr-green", m_end="arr-green")
    c.pill_label(316, 538, "In-process C FFI (SQLCipher + WAL)", size=9.6, fill=GREEN, bg="#FAFBFD", pad_x=5, pad_y=1)

    c.line(744, 510, 744, 564, stroke=AMBER, sw=1.7, m_end="arr-amber")
    c.pill_label(744, 538, "Read-only git log pipe", size=9.6, fill=AMBER, bg="#FAFBFD", pad_x=5, pad_y=1)

    c.render("deployment")


# ===========================================================================
# 11. CONCEPTUAL SYSTEM ARCHITECTURE (arch-conceptual) — ZERO OVERFLOW!
# ===========================================================================
def build_arch_conceptual():
    c = SvgCanvas(1080, 720)
    c.title_banner(
        "Conceptual System Architecture — Persyst Local-First Memory Engine",
        "End-to-end write governance, hybrid lexical-semantic retrieval, cryptographic audit, and encrypted storage"
    )

    # Tier 1: Host Clients
    c.rect(140, 68, 800, 92, fill=BLUE_LIGHT, stroke=NAVY, sw=2.0, rx=10, shadow=True)
    c.text(540, 92, "AI Coding Agents & MCP Host Clients", size=13.5, fill=NAVY, weight="700")
    chips = ["Claude Desktop App", "Cursor IDE", "VS Code", "Claude Code", "Antigravity IDE"]
    cx = 178
    for ch in chips:
        cw = 136
        c.rect(cx, 110, cw, 34, fill="#FFFFFF", stroke=BLUE_BORDER, sw=1.3, rx=6)
        c.text(cx + cw / 2, 127, ch, size=10.5, fill=INK, weight="600")
        cx += cw + 11

    # Bidirectional MCP Bus
    c.line(540, 160, 540, 212, stroke=NAVY, sw=2.4, m_start="arr-navy", m_end="arr-navy")
    c.pill_label(704, 186, "MCP over stdio (JSON-RPC 2.0  \u2022  Zero Cloud Egress)", size=10.8,
                 fill=TEAL, bg=TEAL_LIGHT, border=TEAL_BORDER, weight="700", pad_x=10, pad_y=4)

    # Tier 2: Persyst Server Container
    c.rect(36, 214, 1008, 294, fill="#FAFBFD", stroke=NAVY, sw=2.2, rx=12, shadow=True)
    c.rect(36, 214, 1008, 38, fill=NAVY, stroke=NAVY, sw=1, rx=10)
    c.rect(36, 238, 1008, 14, fill=NAVY, stroke="none")
    c.text(540, 233, "Persyst Local MCP Server  (Node.js v20+ ESM  \u2022  Canonical Workspace Isolation)", size=13, fill="#FFFFFF", weight="700")

    def pipeline_card(x, y, w, h, title, badge, steps, fill, stroke, hdr_bg):
        c.rect(x, y, w, h, fill=fill, stroke=stroke, sw=1.8, rx=8, shadow=True)
        c.rect(x, y, w, 34, fill=hdr_bg, stroke=stroke, sw=1.2, rx=8)
        c.rect(x, y + 24, w, 10, fill=hdr_bg, stroke="none")
        c.text(x + 14, y + 17, title, size=12, fill="#FFFFFF", weight="700", anchor="start")
        c.pill_label(x + w - 42, y + 17, badge, size=9.2, fill=hdr_bg, bg="#FFFFFF", weight="700", pad_x=5, pad_y=2)
        sy = y + 54
        for idx, (head, desc) in enumerate(steps, start=1):
            c.circle(x + 22, sy + 6, 10, fill=hdr_bg, stroke=hdr_bg, sw=1)
            c.text(x + 22, sy + 6, str(idx), size=9.8, fill="#FFFFFF", weight="700")
            c.text(x + 40, sy, head, size=11, fill=INK, weight="700", anchor="start")
            c.text(x + 40, sy + 15, desc, size=9.8, fill=MUTED, anchor="start")
            sy += 44

    pipeline_card(
        60, 268, 304, 222, "WRITE PATH", "M1 + M3",
        [
            ("Secret & PII Scanner", "Redacts 18 credential patterns pre-write"),
            ("MiniLM 384-d Embedding", "Local ONNX CPU vectorization"),
            ("Stage-1 Neighbourhood", "Top-20 active vectors (cosSim > 0.70)"),
            ("Stage-2 Supersession", "Polarity/antonym/slot closes valid_until"),
        ],
        AMBER_LIGHT, AMBER, AMBER
    )
    pipeline_card(
        388, 268, 304, 222, "READ PATH", "M2",
        [
            ("FTS5 Porter BM25", "Exact code ID & keyword ranking"),
            ("sqlite-vec KNN Search", "Dense semantic paraphrase recall"),
            ("Reciprocal Rank Fusion", "Score = \u03a3 1/(60 + rank) merge"),
            ("Bi-Temporal Filter", "valid_until IS NULL or point-in-time T"),
        ],
        TEAL_LIGHT, TEAL, TEAL
    )
    pipeline_card(
        716, 268, 304, 222, "AUDIT & EVAL", "M1 + M4",
        [
            ("Canonical Query Hash", "SHA-256 privacy-preserving digest"),
            ("Ed25519 Signature", "RFC 8032 cryptographic signing"),
            ("SHA-256 Hash Chain", "Genesis-to-head tamper detection"),
            ("3-Mode Benchmark", "Express.js 400-commit ablation suite"),
        ],
        BLUE_LIGHT, NAVY, NAVY
    )

    # Connectors Tier 2 -> Tier 3
    for px in (212, 540, 868):
        c.line(px, 490, px, 560, stroke=GREEN, sw=2.1, m_start="arr-green", m_end="arr-green")

    # Tier 3: Encrypted Single-File SQLite Store (WITH CLEAN CONTAINED TABLE PILLS — ZERO OVERFLOW!)
    c.rect(36, 562, 1008, 134, fill=GREEN_LIGHT, stroke=GREEN, sw=2.2, rx=10, shadow=True)
    c.text(540, 588, "ENCRYPTED SINGLE-FILE SQLITE STORE  (AES-256 SQLCipher at Rest  \u2022  WAL ACID Mode)",
           size=12.8, fill=GREEN, weight="700")
    c.text(540, 608, "~/.scopekeep/workspaces/<canonical-repo-sha256>/scopekeep.db   (Key file mode 0600)",
           size=10.2, fill=MUTED, font=FONT_MONO)

    tables = [
        ("memories", "bi-temporal core"),
        ("memories_fts", "Porter BM25"),
        ("memories_vec", "384-d sqlite-vec"),
        ("contradictions", "supersession log"),
        ("provenance", "source tracking"),
        ("attestations", "Ed25519 chain"),
    ]
    tx = 56
    for tname, tsub in tables:
        tw = 152
        c.rect(tx, 628, tw, 50, fill="#FFFFFF", stroke=GREEN_BORDER, sw=1.4, rx=6)
        c.text(tx + tw / 2, 644, tname, size=10.8, fill=NAVY, weight="700", font=FONT_MONO)
        c.text(tx + tw / 2, 663, tsub, size=9.4, fill=MUTED)
        tx += tw + 11

    c.render("arch-conceptual")


# ===========================================================================
# 12. INTERNAL 4-TIER LAYERED ARCHITECTURE (arch-layered)
# ===========================================================================
def build_arch_layered():
    c = SvgCanvas(1060, 680)
    c.title_banner(
        "Internal 4-Tier Layered Architecture with Pipes-and-Filters Pattern",
        "Strict downward call hierarchy enforcing pre-write security and canonical workspace isolation across every layer"
    )

    # Vertical Cross-Cutting Security Sidebar (Right)
    c.rect(918, 76, 114, 578, fill=NAVY, stroke=NAVY_DARK, sw=1.8, rx=8, shadow=True)
    c.multiline(
        975, 365,
        [
            "CROSS-CUTTING",
            "SECURITY",
            "",
            "Canonical",
            "SHA-256",
            "Workspace",
            "Isolation",
            "",
            "Zero Cloud",
            "Egress",
            "",
            "POSIX 0600",
            "Key Guard",
        ],
        size=10.5, lh=17, fill="#FFFFFF", weight="700"
    )

    layers = [
        (
            "Layer 1: Protocol & Client Interface Layer",
            NAVY_SOFT, NAVY, NAVY,
            ["MCP Stdio (JSON-RPC 2.0)", "Zod Input Schemas", "CLI (init / doctor / status)", "Optional Loopback HTTP"],
            "validated tool requests"
        ),
        (
            "Layer 2: Memory Governance & Security Layer",
            AMBER_LIGHT, AMBER, AMBER,
            ["Secret & PII Redactor (18)", "Stage-1/2 Contradiction", "Elaboration Subset Guard", "Ed25519 Attestation Signer"],
            "sanitized text & supersession rules"
        ),
        (
            "Layer 3: Hybrid Retrieval & Temporal Reasoning Layer",
            TEAL_LIGHT, TEAL, TEAL,
            ["FTS5 Porter BM25 Ranker", "MiniLM 384-d ONNX CPU", "Reciprocal Rank Fusion k=60", "Bi-Temporal as_of Filter"],
            "ACID SQL & vector KNN queries"
        ),
        (
            "Layer 4: Embedded Encrypted Persistence Layer",
            GREEN_LIGHT, GREEN, GREEN,
            ["SQLCipher AES-256 WAL", "memories + provenance", "memories_fts + memories_vec", "contradictions + attestations"],
            None
        ),
    ]

    ly = 76
    lh_box = 114
    gap = 40
    for idx, (title, fill, stroke, hdr, chips, arrow_lbl) in enumerate(layers):
        c.rect(32, ly, 862, lh_box, fill=fill, stroke=stroke, sw=1.9, rx=8, shadow=True)
        c.rect(32, ly, 862, 34, fill=hdr, stroke=stroke, sw=1.2, rx=8)
        c.rect(32, ly + 24, 862, 10, fill=hdr, stroke="none")
        c.text(50, ly + 17, title, size=12.5, fill="#FFFFFF", weight="700", anchor="start")
        cx = 48
        cw = 198
        for ch in chips:
            c.rect(cx, ly + 48, cw, 48, fill="#FFFFFF", stroke=stroke, sw=1.3, rx=6)
            c.text(cx + cw / 2, ly + 72, ch, size=10.4, fill=INK, weight="600")
            cx += cw + 12
        # Sidebar link tick
        c.line(894, ly + lh_box / 2, 918, ly + lh_box / 2, stroke=NAVY, sw=1.6, dash="4,3")
        if arrow_lbl:
            mid_x = 463
            c.line(mid_x, ly + lh_box, mid_x, ly + lh_box + gap - 2, stroke=NAVY, sw=2.0, m_end="arr-navy")
            c.pill_label(mid_x + 132, ly + lh_box + gap / 2, arrow_lbl, size=10.2, fill=NAVY,
                         bg="#FFFFFF", border=SLATE_BORDER, weight="600", pad_x=8, pad_y=2)
        ly += lh_box + gap

    c.render("arch-layered")


# ===========================================================================
# 13. TWO-SEMESTER FYP GANTT SCHEDULE (gantt) — ZERO LABEL COLLISIONS!
# ===========================================================================
def build_gantt():
    c = SvgCanvas(1240, 580)
    c.title_banner(
        "Persyst Two-Semester FYP Schedule & Milestone Roadmap (10% \u2192 30% \u2192 60% \u2192 100%)",
        "October 2026 to May 2027 project milestones and deliverable schedule"
    )

    # Legend top-right
    leg = [
        ("10% Proposal Done", GREEN, 738),
        ("30% Defense Done", TEAL, 866),
        ("60% Next Milestone", AMBER, 994),
        ("100% Final Defense", NAVY, 1118),
    ]
    for lbl, col, lx in leg:
        c.rect(lx, 56, 12, 12, fill=col, stroke="none", rx=2)
        c.text(lx + 17, 62, lbl, size=9.8, fill=INK, weight="600", anchor="start")

    # Grid geometry
    gx = 382
    gw = 822
    gy = 104
    row_h = 40
    n_rows = 10
    total_weeks = 32.0  # Oct 2026 .. end May 2027 (8 months * 4 wks)

    def wx(wk):
        return gx + (wk / total_weeks) * gw

    # Month columns (8 months)
    months = [
        ("Oct 2026", 0), ("Nov 2026", 4), ("Dec 2026", 8), ("Jan 2027", 12),
        ("Feb 2027", 16), ("Mar 2027", 20), ("Apr 2027", 24), ("May 2027", 28),
    ]
    c.rect(gx, gy, gw, n_rows * row_h, fill="#FFFFFF", stroke=SLATE_BORDER, sw=1.2)
    for idx in range(n_rows):
        if idx % 2 == 1:
            c.rect(gx + 1, gy + idx * row_h, gw - 2, row_h, fill=SLATE_BG, stroke="none")
    for m_name, wk in months:
        x = wx(wk)
        c.line(x, gy, x, gy + n_rows * row_h, stroke="#E2E8F0", sw=1.1)
        c.text(x + gw / 16, gy + n_rows * row_h + 18, m_name, size=10.8, fill=NAVY, weight="700")

    # Milestone vertical gates (drawn cleanly BEFORE bars so bar pills sit on top!)
    milestones = [
        (4.5,  "10% Proposal", GREEN),
        (11.2, "30% Defense",  TEAL),
        (23.5, "60% Defense",  AMBER),
        (31.2, "100% Final",   RED),
    ]
    for wk, m_lbl, m_col in milestones:
        mx = wx(wk)
        c.line(mx, gy - 6, mx, gy + n_rows * row_h + 4, stroke=m_col, sw=1.5, dash="5,4", opacity=0.75)
        c.pill_label(mx, gy - 16, m_lbl, size=9.4, fill="#FFFFFF", bg=m_col, weight="700", pad_x=6, pad_y=2)

    tasks = [
        ("1. Proposal, Scope Calibration & Lit. Review",           0.0,  4.5, GREEN, "10% Done"),
        ("2. SRS, SDD, UML Models & Overleaf Ch. 1\u20133",        3.8,  7.2, TEAL,  "30% Done"),
        ("3. Core MCP MVP: Claude Desktop + RRF",                  4.8,  6.4, TEAL,  "30% Done"),
        ("4. Express.js 400-Commit Extraction Script",             9.6,  6.4, AMBER, "60% Next"),
        ("5. Human Labeling: 50 Queries & Pairs",                 12.6,  6.2, AMBER, "60% Next"),
        ("6. 3-System Benchmark Runner & CIs",                    12.0,  7.2, AMBER, "60% Next"),
        ("7. Contradiction Dev-Split Tuning & Error Analysis",    15.2,  6.4, AMBER, "60% Next"),
        ("8. Full Temporal & Latency Eval + 60% Defense",         18.8,  4.7, NAVY,  "60% Gate"),
        ("9. 3-Task IDE Refactoring Demo & Packaging",            23.0,  5.0, NAVY,  "100% Final"),
        ("10. Final Thesis Ch. 4\u20138, Turnitin & Viva",        26.2,  5.0, NAVY,  "100% Final"),
    ]

    for idx, (label, start, dur, col, tag) in enumerate(tasks):
        cy = gy + idx * row_h + row_h / 2
        c.text(gx - 12, cy, label, size=10.8, fill=INK, weight="600", anchor="end")
        bx = wx(start)
        bw = (dur / total_weeks) * gw
        c.rect(bx, cy - 11, bw, 22, fill=col, stroke=NAVY_DARK, sw=0.8, rx=4, shadow=True)
        # Put status tag cleanly INSIDE the bar in crisp white bold text -> ZERO collision with vertical milestone lines!
        c.text(bx + bw / 2, cy, tag, size=9.6, fill="#FFFFFF", weight="700")

    # Axis border lines
    c.line(gx, gy, gx, gy + n_rows * row_h, stroke=NAVY, sw=1.6)
    c.line(gx, gy + n_rows * row_h, gx + gw, gy + n_rows * row_h, stroke=NAVY, sw=1.6)

    c.render("gantt")


# ===========================================================================
# 14–16. HIGH-CRAFT VECTOR DARK UI MOCK-UPS (mockup-m1, mockup-m2, mockup-m3)
# ===========================================================================
def mockup_window_frame(c: SvgCanvas, title: str, badge_txt: str):
    c.rect(14, 14, c.w - 28, c.h - 28, fill="#0D1320", stroke="#334155", sw=2.0, rx=14, shadow=True)
    # Titlebar
    c.rect(14, 14, c.w - 28, 44, fill="#162033", stroke="#334155", sw=1.4, rx=14)
    c.rect(14, 44, c.w - 28, 14, fill="#162033", stroke="none")
    c.line(14, 58, c.w - 14, 58, stroke="#293548", sw=1.2)
    # Traffic lights
    c.circle(40, 36, 6.5, fill="#FF5F56", stroke="none")
    c.circle(60, 36, 6.5, fill="#FFBD2E", stroke="none")
    c.circle(80, 36, 6.5, fill="#27C93F", stroke="none")
    c.text(c.w / 2, 36, title, size=13, fill="#F1F5F9", weight="700")
    c.pill_label(c.w - 76, 36, badge_txt, size=10.5, fill="#5EEAD4", bg="#11323A", border="#1F8A7D", weight="700", pad_x=10, pad_y=4)


def marker_badge(c: SvgCanvas, cx, cy, num: int):
    c.circle(cx, cy, 14, fill=RED, stroke="#FFFFFF", sw=2.2)
    c.text(cx, cy, str(num), size=12, fill="#FFFFFF", weight="700")


def build_mockups():
    # --- Mockup M1: Claude Desktop MCP Integration ---
    c1 = SvgCanvas(1060, 680, bg="#FFFFFF")
    mockup_window_frame(c1, "Claude Desktop \u2014 Connected to Persyst Local MCP Server (stdio)", "Mock-up M1")

    # Left Sidebar
    c1.rect(32, 76, 232, 568, fill="#111928", stroke="#263348", sw=1.4, rx=10)
    c1.text(50, 102, "MCP SERVERS (1 ACTIVE)", size=10.5, fill="#94A3B8", weight="700", anchor="start")
    c1.rect(46, 120, 204, 62, fill="#0D2926", stroke="#1F8A7D", sw=1.5, rx=8)
    c1.circle(62, 142, 4.5, fill="#34D399", stroke="none")
    c1.text(74, 142, "persyst (stdio \u2022 local)", size=11.5, fill="#A7F3D0", weight="700", anchor="start", font=FONT_MONO)
    c1.text(74, 162, "21 MCP tools ready", size=10.2, fill="#6EE7B7", anchor="start", font=FONT_MONO)
    marker_badge(c1, 246, 124, 1)

    c1.text(50, 218, "RECENT SESSIONS", size=10.5, fill="#94A3B8", weight="700", anchor="start")
    for idx, sess in enumerate(["\u25b8 Sprint 1: Auth & Vue UI", "\u25b8 Sprint 2: React 19 Migration", "\u25b8 Rate-Limit Refactoring"]):
        c1.rect(46, 236 + idx * 36, 204, 28, fill="#182336" if idx == 1 else "none", stroke="none", rx=6)
        c1.text(56, 250 + idx * 36, sess, size=10.8, fill="#E2E8F0" if idx == 1 else "#94A3B8", weight="600" if idx == 1 else "400", anchor="start")

    c1.rect(46, 562, 204, 64, fill="#151F30", stroke="#293548", sw=1.2, rx=8)
    c1.text(58, 582, "SECURITY STATUS", size=9.5, fill="#94A3B8", weight="700", anchor="start")
    c1.text(58, 602, "\u2713 AES-256  \u2022  0 Cloud Egress", size=10, fill="#34D399", weight="600", anchor="start", font=FONT_MONO)

    # Panel 2: Session 1 (Write & Supersede)
    c1.rect(284, 76, 742, 138, fill="#162133", stroke="#334155", sw=1.5, rx=10)
    c1.text(306, 102, "Session 1 \u2014 Developer Prompt", size=12, fill="#93C5FD", weight="700", anchor="start")
    c1.text(306, 132, "\"We migrated the dashboard from Vue 3 to React 19 and set getUserById rate limit to 60 req/min.\"",
            size=11.5, fill="#F1F5F9", anchor="start")
    c1.rect(306, 156, 696, 40, fill="#0D2926", stroke="#1F8A7D", sw=1.2, rx=6)
    c1.text(320, 176, "MCP Auto-Save: save_conversation_insights() \u2192 Stored #204, Superseded #101 (Vue 3)",
            size=10.8, fill="#6EE7B7", weight="600", anchor="start", font=FONT_MONO)
    marker_badge(c1, 1018, 86, 2)

    # Panel 3: Session 2 (Hybrid RRF Recall)
    c1.rect(284, 232, 742, 202, fill="#13203A", stroke="#3B82F6", sw=1.6, rx=10)
    c1.text(306, 258, "Session 2 (New Chat) \u2014 Developer Prompt", size=12, fill="#93C5FD", weight="700", anchor="start")
    c1.text(306, 286, "\"Add a profile card component and verify our getUserById rate limit.\"",
            size=11.5, fill="#F1F5F9", anchor="start")
    c1.text(306, 316, "MCP Auto-Recall: search_memories(query=\"dashboard framework getUserById\", mode=\"rrf\")",
            size=10.6, fill="#FBBF24", weight="700", anchor="start", font=FONT_MONO)
    c1.rect(306, 334, 696, 84, fill="#0D1729", stroke="#1E3A5F", sw=1.2, rx=6)
    c1.text(320, 354, "\u21b3 [#204] Decision: Frontend migrated to React 19  (RRF=0.0325, valid_until=NULL)",
            size=10.3, fill="#A7F3D0", anchor="start", font=FONT_MONO)
    c1.text(320, 376, "\u21b3 [#205] Config: getUserById enforces 60 req/min  (BM25 #1 + Vec #2, Signed \u2713)",
            size=10.3, fill="#A7F3D0", anchor="start", font=FONT_MONO)
    c1.text(320, 398, "\u2717 Excluded stale [#101] \"Vue 3\"  (closed valid_until = 2026-12-02T09:14Z)",
            size=10.3, fill="#FCA5A5", anchor="start", font=FONT_MONO)
    marker_badge(c1, 1018, 242, 3)

    # Panel 4: Grounded Claude Response
    c1.rect(284, 452, 742, 192, fill="#0F261F", stroke="#2E8540", sw=1.6, rx=10)
    c1.text(306, 478, "Claude Response (Grounded in Persyst Local Memory)", size=12, fill="#6EE7B7", weight="700", anchor="start")
    c1.multiline(
        306, 528,
        [
            "\"Using your active React 19 setup (superseding the retired Vue 3 decision) and",
            "respecting the 60 req/min rate limit on getUserById, here is ProfileCard.tsx...\"",
        ],
        size=11.5, lh=20, fill="#ECFDF5", anchor="start"
    )
    c1.rect(306, 580, 696, 44, fill="#091B16", stroke="#1F8A7D", sw=1.2, rx=6)
    c1.text(322, 602, "Local SQLite AES-256 Encrypted  \u2022  Zero Cloud Egress  \u2022  Ed25519 Attestation #a9f3e2fa Verified",
            size=10.4, fill="#5EEAD4", weight="600", anchor="start", font=FONT_MONO)
    marker_badge(c1, 1018, 462, 4)

    c1.render("mockup-m1")

    # --- Mockup M2: Bi-Temporal Lineage & Cryptographic Audit Inspector ---
    c2 = SvgCanvas(1060, 680, bg="#FFFFFF")
    mockup_window_frame(c2, "Persyst CLI & MCP Inspector \u2014 Bi-Temporal Time-Travel & Audit Verification", "Mock-up M2")

    blocks2 = [
        (78, 108, 1, [
            ("$ node index.js status", "#60A5FA", "700"),
            ("Persyst / ScopeKeep 3.0  |  Workspace: ws_e2c760b2deaedbf0eb51  |  AES-256: ENABLED", "#E2E8F0", "500"),
            ("Memories: 31 active, 4 superseded (archived)  |  Capture: off  |  Claude Desktop MCP: ready", "#6EE7B7", "500"),
        ]),
        (204, 178, 2, [
            ("> MCP Tool: get_memory_history({ query: \"dashboard framework\" })", "#FBBF24", "700"),
            ("  Version 1 [#101]: \"Decision: Frontend uses Vue 3 for dashboard components.\"", "#FCA5A5", "600"),
            ("    valid_from: 2026-10-15T09:00:00Z  |  valid_until: 2026-12-02T09:14:22Z  [SUPERSEDED by #204]", "#F87171", "500"),
            ("  Version 2 [#204]: \"Decision: Frontend migrated to React 19 for dashboard components.\"", "#6EE7B7", "600"),
            ("    valid_from: 2026-12-02T09:14:22Z  |  valid_until: NULL  [ACTIVE CURRENT STATE]", "#34D399", "500"),
        ]),
        (400, 106, 3, [
            ("> MCP Tool: get_memories_as_of({ as_of: \"2026-11-01T00:00:00Z\" })", "#FBBF24", "700"),
            ("  \u2713 Reconstructed point-in-time state @ 2026-11-01: Returns [#101] \"Frontend uses Vue 3\"", "#93C5FD", "600"),
            ("  \u2713 Excluded [#204] (valid_from > 2026-11-01) \u2014 strict temporal accuracy verified", "#94A3B8", "500"),
        ]),
        (524, 114, 4, [
            ("> MCP Tool: verify_attestation({ attestation_id: \"2c87606f-3259-413c-84ff-003664c6e7eb\" })", "#FBBF24", "700"),
            ("  \u2713 Ed25519 Signature: VALID  |  SHA-256 Previous-Hash Link: VERIFIED (Genesis \u2192 Head)", "#6EE7B7", "700"),
            ("  \u2713 Zero tampered records detected across 14 chained retrieval attestations", "#5EEAD4", "500"),
        ]),
    ]
    for by, bh, num, lines in blocks2:
        c2.rect(36, by, 988, bh, fill="#121B2B", stroke="#293548", sw=1.4, rx=10)
        ly = by + 26
        for txt, col, wt in lines:
            c2.text(56, ly, txt, size=11, fill=col, weight=wt, anchor="start", font=FONT_MONO)
            ly += 27
        marker_badge(c2, 1006, by + 22, num)

    c2.render("mockup-m2")

    # --- Mockup M3: Diagnostics & 3-Mode Evaluation Runner ---
    c3 = SvgCanvas(1060, 680, bg="#FFFFFF")
    mockup_window_frame(c3, "Persyst Evaluation Runner \u2014 BM25 vs. Vector vs. Hybrid RRF (k = 60)", "Mock-up M3")

    # Block 1: Diagnostics
    c3.rect(36, 78, 988, 124, fill="#121B2B", stroke="#293548", sw=1.4, rx=10)
    c3.text(56, 106, "$ npm run test:smoke && node index.js doctor", size=11.5, fill="#60A5FA", weight="700", anchor="start", font=FONT_MONO)
    c3.text(56, 138, "PASS  Node.js v20.19+ Runtime   |  PASS  SQLite WAL & Quick-Check  |  PASS  AES-256 Encryption",
            size=10.8, fill="#6EE7B7", weight="600", anchor="start", font=FONT_MONO)
    c3.text(56, 168, "PASS  Canonical Workspace Hash  |  PASS  Secret Redactor (18/18)   |  PASS  RRF Retrieval Pipeline",
            size=10.8, fill="#6EE7B7", weight="600", anchor="start", font=FONT_MONO)
    marker_badge(c3, 1006, 100, 1)

    # Block 2: Benchmark Corpus Header
    c3.rect(36, 222, 988, 96, fill="#121B2B", stroke="#293548", sw=1.4, rx=10)
    c3.text(56, 252, "=== PERSYST RETRIEVAL & TEMPORAL EVALUATION HARNESS (RRF k = 60) ===",
            size=11.5, fill="#FBBF24", weight="700", anchor="start", font=FONT_MONO)
    c3.text(56, 286, "Corpus: expressjs/express Git History (400 commits, 25 Lexical + 25 Semantic Queries, 30/70 Split)",
            size=10.8, fill="#E2E8F0", weight="500", anchor="start", font=FONT_MONO)
    marker_badge(c3, 1006, 244, 2)

    # Block 3: Crisp Aligned Comparison Table
    c3.rect(36, 338, 988, 302, fill="#121B2B", stroke="#293548", sw=1.4, rx=10)
    # Table Header bar
    c3.rect(56, 358, 914, 38, fill="#1E293B", stroke="#334155", sw=1.1, rx=6)
    cols3 = [(74, "System Mode"), (292, "Lexical Recall@5"), (466, "Semantic Recall@5"), (644, "Overall MRR@5"), (774, "Stale Leakage"), (892, "p50 Latency")]
    for cx, cname in cols3:
        c3.text(cx, 377, cname, size=10.5, fill="#93C5FD", weight="700", anchor="start", font=FONT_MONO)

    rows3 = [
        ("1. FTS5 BM25-Only",     "Exact ID Strong",  "Paraphrase Weak",   "Baseline 1", "Filtered (0%)", "< 2.0 ms",  "#E2E8F0", "none"),
        ("2. sqlite-vec Only",    "Blurs Exact IDs",  "Paraphrase Strong", "Baseline 2", "Filtered (0%)", "< 8.5 ms",  "#E2E8F0", "#162033"),
        ("3. Persyst Hybrid RRF", "Combines Both",    "Combines Both",     "Fused RRF",  "Filtered (0%)", "< 11.0 ms", "#6EE7B7", "#0D2926"),
    ]
    ry = 418
    for r in rows3:
        if r[7] != "none":
            c3.rect(56, ry - 18, 914, 42, fill=r[7], stroke="#1F8A7D" if r[7] == "#0D2926" else "none", sw=1.2, rx=6)
        vals = r[:6]
        for (cx, _), val in zip(cols3, vals):
            c3.text(cx, ry + 3, val, size=10.6, fill=r[6], weight="700" if r[7] == "#0D2926" else "500",
                    anchor="start", font=FONT_MONO)
        ry += 50

    c3.rect(56, 578, 914, 40, fill="#162033", stroke="#334155", sw=1.1, rx=6)
    c3.text(74, 598, "[30% Status] Core RRF + M3 Supersession + MCP Harness READY   |   [60% Next] Full 400-Commit Labeled Run",
            size=10.4, fill="#5EEAD4", weight="600", anchor="start", font=FONT_MONO)
    marker_badge(c3, 1006, 470, 3)

    c3.render("mockup-m3")


def main():
    from concurrent.futures import ThreadPoolExecutor
    builders = [
        build_usecase, build_ssd, build_sequence, build_activity,
        build_state, build_class, build_erd, build_component,
        build_package, build_deployment, build_arch_conceptual,
        build_arch_layered, build_gantt, build_mockups,
    ]
    with ThreadPoolExecutor(max_workers=6) as ex:
        futs = [ex.submit(fn) for fn in builders]
        for f in futs:
            f.result()
    print(f"\n[DONE] All 16 best-in-class diagrams saved to {OUT_DIR}")


if __name__ == "__main__":
    main()
