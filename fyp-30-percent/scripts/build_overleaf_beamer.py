#!/usr/bin/env python3
"""
Builds an exact COMSATS 30% Evaluation LaTeX Beamer 16:9 Presentation + Overleaf ZIP
matching FYP_30_Presentation_Template.pptx and FYP_30_Presentation_Sample.pptx 1-to-1:
  - Exact COMSATS PPTX theme palette: Navy #1F3864, Crimson #C00000, Steel #2E5597, Card #F2F2F2
  - Exact 7-section Agenda & full-bleed Section 01..07 dividers
  - Exact 3-box Introduction, 2-box In/Out Scope, module-by-module FR slides (1/4..4/4),
    category-by-category NFR slides (1/4..4/4), full-slide Behavioral & Structural UML
    diagrams, Mock-Ups M1..M3, 2-slide 60% Defense Roadmap, Gantt Chart, System Architecture,
    and Thank You slide.
"""

import os
import re
import shutil
import zipfile

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
FIG_DIR = os.path.join(BASE_DIR, 'figures')
BEAMER_DIR = os.path.join(BASE_DIR, 'overleaf-presentation')
TEMPLATE_ZIP = '/home/zayn/.gemini/antigravity/brain/dbd06830-29cb-4201-bca5-5a59519f185e/.user_uploaded/media_1796202041329_17a74fed.zip'

BEAMER_TEX = r"""\documentclass[aspectratio=169,10pt]{beamer}

\usetheme{default}
\usefonttheme{professionalfonts}

\usepackage[T1]{fontenc}
\usepackage{helvet}
\renewcommand{\familydefault}{\sfdefault}
\usepackage{graphicx}
\usepackage{amsmath,amssymb}
\usepackage{array}
\usepackage{colortbl}
\usepackage{tikz}
\usepackage{xcolor}

% Exact official COMSATS FYP_30_Presentation_Template.pptx theme colors
\definecolor{cuiNavy}{RGB}{31,56,100}     % #1F3864 (dk2 / accent1)
\definecolor{cuiRed}{RGB}{192,0,0}        % #C00000 (accent2)
\definecolor{cuiBlue}{RGB}{46,85,151}     % #2E5597 (accent6)
\definecolor{cuiCard}{RGB}{242,242,242}   % #F2F2F2 (lt2)
\definecolor{cuiBorder}{RGB}{217,217,217} % #D9D9D9 (accent4)
\definecolor{cuiMuted}{RGB}{89,89,89}     % #595959 (accent3)
\definecolor{cuiText}{RGB}{45,45,45}      % #2D2D2D

\setbeamercolor{normal text}{fg=cuiText,bg=white}
\setbeamercolor{structure}{fg=cuiNavy}
\setbeamercolor{itemize item}{fg=cuiRed}
\setbeamercolor{itemize subitem}{fg=cuiNavy}
\setbeamertemplate{navigation symbols}{}
\setbeamersize{text margin left=0.65cm,text margin right=0.65cm}

% Clean COMSATS slide header matching PPTX template (Navy title + Crimson accent bar + optional subtitle)
\setbeamertemplate{frametitle}{%
  \vspace*{0.22cm}%
  \begin{minipage}[b]{\textwidth}%
    {\fontsize{16}{18}\selectfont\bfseries\color{cuiNavy}\insertframetitle}%
    \ifx\insertframesubtitle\@empty\else%
      \hfill{\footnotesize\bfseries\color{cuiMuted}\insertframesubtitle}%
    \fi%
    \\[3pt]%
    {\color{cuiRed}\rule{1.6cm}{2pt}}{\color{cuiBorder}\rule{\dimexpr\textwidth-1.6cm\relax}{0.6pt}}%
  \end{minipage}%
  \vspace*{0.12cm}%
}

% Subtle footer with project short title and slide number
\setbeamertemplate{footline}{%
  \leavevmode%
  \hbox{%
    \begin{beamercolorbox}[wd=\paperwidth,ht=0.52cm,dp=0.18cm,leftskip=0.65cm,rightskip=0.65cm]{normal text}%
      {\scriptsize\color{cuiMuted} Persyst -- 30\% FYP Evaluation \hfill COMSATS University Islamabad, Abbottabad Campus \quad|\quad \textbf{\color{cuiNavy}\insertframenumber}}%
    \end{beamercolorbox}%
  }%
}

\graphicspath{{figures/}}
\newcolumntype{L}[1]{>{\raggedright\arraybackslash}p{#1}}
\renewcommand{\arraystretch}{1.28}

% Helper macro: Exact COMSATS Section Divider slide (Navy left block + Red accent + White right items)
\newcommand{\sectiondivider}[3]{%
  \begin{frame}[plain]
    \begin{tikzpicture}[remember picture,overlay]
      \fill[cuiNavy] (current page.south west) rectangle ([xshift=6.4cm]current page.north west);
      \fill[cuiRed] ([xshift=6.4cm]current page.south west) rectangle ([xshift=6.55cm]current page.north west);
      \node[anchor=west,align=left,text width=5.4cm] at ([xshift=0.7cm,yshift=0.6cm]current page.west) {%
        {\fontsize{11}{13}\selectfont\bfseries\color{cuiBorder} SECTION #1}\\[6pt]
        {\color{cuiRed}\rule{1.4cm}{2.5pt}}\\[10pt]
        {\fontsize{22}{26}\selectfont\bfseries\color{white} #2}%
      };
      \node[anchor=west,align=left,text width=8.2cm] at ([xshift=7.3cm]current page.west) {%
        {\normalsize\color{cuiText} #3}%
      };
    \end{tikzpicture}
  \end{frame}
}

% Helper macro: Titled card box matching PPTX template boxes
\newcommand{\cuicard}[3]{%
  \begin{tikzpicture}
    \node[draw=cuiBorder,fill=cuiCard,rounded corners=2pt,inner sep=8pt,text width=#1,align=left] (box) {%
      {\small\bfseries\color{cuiNavy}#2}\\[4pt]
      {\footnotesize\color{cuiText}#3}%
    };
    \fill[cuiNavy] (box.north west) rectangle ([yshift=-2.6pt]box.north east);
  \end{tikzpicture}%
}

\newcommand{\cuiredcard}[3]{%
  \begin{tikzpicture}
    \node[draw=cuiBorder,fill=cuiCard,rounded corners=2pt,inner sep=8pt,text width=#1,align=left] (box) {%
      {\small\bfseries\color{cuiRed}#2}\\[4pt]
      {\footnotesize\color{cuiText}#3}%
    };
    \fill[cuiRed] (box.north west) rectangle ([yshift=-2.6pt]box.north east);
  \end{tikzpicture}%
}

\begin{document}

% ==============================================================================
% SLIDE 1: TITLE SLIDE (Matches Template Slide 1)
% ==============================================================================
\begin{frame}[plain]
  \begin{tikzpicture}[remember picture,overlay]
    % Left vertical Navy + Crimson accent stripe
    \fill[cuiNavy] (current page.south west) rectangle ([xshift=0.55cm]current page.north west);
    \fill[cuiRed] ([xshift=0.55cm]current page.south west) rectangle ([xshift=0.68cm]current page.north west);
    % Top right COMSATS logo
    \node[anchor=north east] at ([xshift=-0.7cm,yshift=-0.55cm]current page.north east) {%
      \includegraphics[width=1.8cm]{comsats-logo.jpg}%
    };
    % Top left University header
    \node[anchor=north west,align=left] at ([xshift=1.25cm,yshift=-0.65cm]current page.north west) {%
      {\fontsize{11}{13}\selectfont\bfseries\color{cuiNavy} COMSATS University Islamabad, Abbottabad Campus}\\[2pt]
      {\footnotesize\color{cuiMuted} Department of Computer Science -- BS (CS) Session 2023--2027}%
    };
    % 30% PRESENTATION Red Pill Badge
    \node[anchor=west,fill=cuiRed,rounded corners=2pt,inner xsep=10pt,inner ysep=4pt]
      at ([xshift=1.25cm,yshift=1.85cm]current page.west) {%
      {\footnotesize\bfseries\color{white} 30\% PRESENTATION}%
    };
    % Project Title
    \node[anchor=west,align=left,text width=13.2cm] at ([xshift=1.25cm,yshift=0.45cm]current page.west) {%
      {\fontsize{18}{23}\selectfont\bfseries\color{cuiNavy} Persyst: A Local-First Bi-Temporal\\ Memory Engine with Hybrid Lexical-Semantic\\ Retrieval for Autonomous AI Agents}%
    };
    % Divider rule
    \draw[cuiBorder,line width=0.8pt] ([xshift=1.25cm,yshift=-0.75cm]current page.west) -- ([xshift=-0.8cm,yshift=-0.75cm]current page.east);
    % Students & Supervisor block
    \node[anchor=north west,align=left] at ([xshift=1.25cm,yshift=-1.0cm]current page.west) {%
      {\small\bfseries\color{cuiText} M.~Zain-ul-Abideen Asghar} {\footnotesize\color{cuiMuted}(CIIT/FA23-BCS-092/ATD)}\\[3pt]
      {\small\bfseries\color{cuiText} Muhammad Rayan} {\footnotesize\color{cuiMuted}(CIIT/FA23-BCS-078/ATD)}\\[3pt]
      {\small\bfseries\color{cuiText} Rehmatullah} {\footnotesize\color{cuiMuted}(CIIT/FA23-BCS-101/ATD)}%
    };
    \node[anchor=north east,align=right] at ([xshift=-0.8cm,yshift=-1.0cm]current page.west -| current page.east) {%
      {\footnotesize\color{cuiMuted} Supervisor}\\[2pt]
      {\small\bfseries\color{cuiNavy} Mr.~Farman Ullah}\\[6pt]
      {\footnotesize\color{cuiMuted} Co-Supervisor: None}%
    };
  \end{tikzpicture}
\end{frame}

% ==============================================================================
% SLIDE 2: AGENDA (Exact 7 Sections of Template Slide 2)
% ==============================================================================
\begin{frame}{Agenda}{30\% Evaluation Defense}
  \vspace{0.05cm}
  \begin{columns}[T]
    \begin{column}{0.48\textwidth}
      \begin{tikzpicture}
        \node[fill=cuiNavy,text=white,font=\small\bfseries,minimum width=0.85cm,minimum height=0.85cm,rounded corners=2pt] (n1) at (0,0) {01};
        \node[anchor=west,align=left] at (0.65,0) {{\small\bfseries\color{cuiNavy} Overview}\\{\scriptsize\color{cuiMuted} Introduction \textbullet{} Scope}};
        \node[fill=cuiNavy,text=white,font=\small\bfseries,minimum width=0.85cm,minimum height=0.85cm,rounded corners=2pt] (n2) at (0,-1.35) {02};
        \node[anchor=west,align=left] at (0.65,-1.35) {{\small\bfseries\color{cuiNavy} Requirements}\\{\scriptsize\color{cuiMuted} Functional (M1--M4) \textbullet{} Non-Functional}};
        \node[fill=cuiNavy,text=white,font=\small\bfseries,minimum width=0.85cm,minimum height=0.85cm,rounded corners=2pt] (n3) at (0,-2.70) {03};
        \node[anchor=west,align=left] at (0.65,-2.70) {{\small\bfseries\color{cuiNavy} Core Behavioral Diagrams}\\{\scriptsize\color{cuiMuted} Use Case \textbullet{} Sequence \textbullet{} Activity \textbullet{} State}};
        \node[fill=cuiNavy,text=white,font=\small\bfseries,minimum width=0.85cm,minimum height=0.85cm,rounded corners=2pt] (n4) at (0,-4.05) {04};
        \node[anchor=west,align=left] at (0.65,-4.05) {{\small\bfseries\color{cuiNavy} Core Structural Diagrams}\\{\scriptsize\color{cuiMuted} Class \textbullet{} Data Model (Relational) \textbullet{} Component}};
      \end{tikzpicture}
    \end{column}
    \begin{column}{0.48\textwidth}
      \begin{tikzpicture}
        \node[fill=cuiRed,text=white,font=\small\bfseries,minimum width=0.85cm,minimum height=0.85cm,rounded corners=2pt] (n5) at (0,0) {05};
        \node[anchor=west,align=left] at (0.65,0) {{\small\bfseries\color{cuiNavy} Mock-Ups}\\{\scriptsize\color{cuiMuted} Mock-Up 1 (M1) \textbullet{} Mock-Up 2 (M2) \textbullet{} Mock-Up 3 (M3)}};
        \node[fill=cuiRed,text=white,font=\small\bfseries,minimum width=0.85cm,minimum height=0.85cm,rounded corners=2pt] (n6) at (0,-1.35) {06};
        \node[anchor=west,align=left] at (0.65,-1.35) {{\small\bfseries\color{cuiNavy} Next Milestone}\\{\scriptsize\color{cuiMuted} 60\% FYP Defense Roadmap \& Deliverables}};
        \node[fill=cuiRed,text=white,font=\small\bfseries,minimum width=0.85cm,minimum height=0.85cm,rounded corners=2pt] (n7) at (0,-2.70) {07};
        \node[anchor=west,align=left] at (0.65,-2.70) {{\small\bfseries\color{cuiNavy} Appendices}\\{\scriptsize\color{cuiMuted} Gantt Chart \textbullet{} System Architecture Diagram}};
      \end{tikzpicture}
    \end{column}
  \end{columns}
\end{frame}

% ==============================================================================
% SECTION 01: OVERVIEW (Slides 3--5)
% ==============================================================================
\sectiondivider{01}{Overview}{%
  \begin{itemize}
    \setlength\itemsep{10pt}
    \item \textbf{Introduction} -- Current Challenges, Proposed Solution \& Core Goal
    \item \textbf{Scope} -- In-Scope Modules (M1--M4) \& Explicit Exclusions
  \end{itemize}
}

% Slide 4: Introduction (Exact 3 side-by-side boxes)
\begin{frame}{Introduction}{Overview}
  \vspace{0.15cm}
  \begin{columns}[T]
    \begin{column}{0.32\textwidth}
      \cuiredcard{3.98cm}{Current Challenges}{%
        \begin{itemize}
          \setlength\itemsep{5pt}
          \item Stateless AI chats lose decisions across sessions, wasting tokens
          \item Append-only stores leak stale facts (e.g., Vue~3 vs.\ React~19)
          \item Pure vectors blur exact code IDs (\texttt{getUserById})
          \item Cloud memory leaks private code \& secrets
        \end{itemize}
      }
    \end{column}
    \begin{column}{0.32\textwidth}
      \cuicard{3.98cm}{Proposed Solution}{%
        \begin{itemize}
          \setlength\itemsep{5pt}
          \item Local-first Node.js MCP \texttt{stdio} server for Claude Desktop \& IDEs
          \item Single AES-256 encrypted SQLite WAL file per workspace
          \item FTS5 BM25 + 384-d MiniLM fused via RRF ($k=60$)
          \item Rule-based bi-temporal supersession + Ed25519 audit
        \end{itemize}
      }
    \end{column}
    \begin{column}{0.32\textwidth}
      \cuicard{3.98cm}{Core Goal}{%
        \begin{itemize}
          \setlength\itemsep{5pt}
          \item Persist conversation insights locally with zero cloud egress
          \item Automatically retire stale facts without deleting history
          \item Feed accurate, signed context back into fresh chats
          \item Benchmark on 400 Express.js commits
        \end{itemize}
      }
    \end{column}
  \end{columns}
\end{frame}

% Slide 5: Scope (Exact 2 side-by-side boxes)
\begin{frame}{Scope}{Overview}
  \vspace{0.02cm}
  \begin{columns}[T]
    \begin{column}{0.48\textwidth}
      \cuicard{6.25cm}{In Scope (what we will do)}{%
        \begin{itemize}
          \setlength\itemsep{2.5pt}
          \item \textbf{M1:} Workspace-isolated AES-256 SQLite WAL, bi-temporal schema, 18-pattern secret redaction \& Ed25519 hash-chained audit
          \item \textbf{M2:} FTS5 Porter BM25 + 384-d \texttt{all-MiniLM-L6-v2} (\texttt{sqlite-vec}) fused by RRF ($k=60$) + \texttt{as\_of} time travel
          \item \textbf{M3:} Two-stage deterministic contradiction supersession with elaboration guard \& lineage diffs
          \item \textbf{M4:} MCP \texttt{stdio} server for Claude Desktop / IDEs + reproducible 400-commit Express.js 3-mode benchmark
        \end{itemize}
      }
    \end{column}
    \begin{column}{0.48\textwidth}
      \cuiredcard{6.25cm}{Out of Scope (what we will not do)}{%
        \begin{itemize}
          \setlength\itemsep{3pt}
          \item Cloud hosting or multi-tenant SaaS synchronisation
          \item Training or fine-tuning LLMs or embedding models
          \item Multi-hop knowledge-graph traversal \& agent reputation scoring (deferred to future work)
          \item Standalone graphical web dashboard (CLI + MCP native)
          \item Formal compliance certifications (SOC~2 / EU AI Act)
          \item Employee productivity monitoring
        \end{itemize}
      }
    \end{column}
  \end{columns}
\end{frame}

% ==============================================================================
% SECTION 02: REQUIREMENTS (Slides 6--14: Divider + 4 FR + 4 NFR)
% ==============================================================================
\sectiondivider{02}{Requirements}{%
  \begin{itemize}
    \setlength\itemsep{10pt}
    \item \textbf{Functional Requirements} -- Grouped by Module (M1--M4, 4 slides)
    \item \textbf{Non-Functional Requirements} -- Grouped by Quality Category (4 slides)
  \end{itemize}
}

% Slide 7: FR (1/4) Module 1
\begin{frame}{Functional Requirements}{Module 1: Bi-Temporal Storage \& Audit (1/4)}
  \vspace{0.1cm}
  \scriptsize
  \begin{tabular}{|L{1.1cm}|L{5.2cm}|L{2.5cm}|L{4.0cm}|}
    \hline
    \rowcolor{cuiNavy}\color{white}\textbf{ID} & \color{white}\textbf{Functional requirement} & \color{white}\textbf{Mockup / use case} & \color{white}\textbf{Business rule} \\ \hline
    \textbf{FR-01} & The system shall persist memory text, namespace, provenance, 384-d embedding, and bi-temporal timestamps in encrypted SQLite. & M1 / Store Memory (UC-01) & Content length 1--10,000 chars; new rows set \texttt{valid\_until = NULL}. \\ \hline
    \rowcolor{cuiCard}\textbf{FR-02} & The system shall scan incoming memory text and redact API keys, tokens, JWTs, DB URLs, and PEM keys before persistence. & M1 / Redact Secrets (UC-01) & Raw secret substrings shall never enter \texttt{memories} or \texttt{memories\_fts}. \\ \hline
    \textbf{FR-03} & The system shall extract and store durable decisions, rules, and preferences from chats via \texttt{save\_conversation\_insights}. & M1 / Save Insights (UC-02) & Exact duplicate in same namespace boosts importance instead of duplicating. \\ \hline
    \rowcolor{cuiCard}\textbf{FR-04} & The system shall sign every retrieval result set with Ed25519 linked to the previous SHA-256 hash and detect tampering. & M2 / Verify Audit (UC-05) & Query strings are SHA-256 hashed by default unless plain logging is enabled. \\ \hline
  \end{tabular}
\end{frame}

% Slide 8: FR (2/4) Module 2
\begin{frame}{Functional Requirements}{Module 2: Hybrid Lexical-Semantic Retrieval (2/4)}
  \vspace{0.1cm}
  \scriptsize
  \begin{tabular}{|L{1.1cm}|L{5.2cm}|L{2.5cm}|L{4.0cm}|}
    \hline
    \rowcolor{cuiNavy}\color{white}\textbf{ID} & \color{white}\textbf{Functional requirement} & \color{white}\textbf{Mockup / use case} & \color{white}\textbf{Business rule} \\ \hline
    \textbf{FR-05} & The system shall index memory text in SQLite FTS5 with the Porter stemmer and rank exact code identifiers via BM25. & M3 / Search RRF (UC-03) & Special SQL/FTS5 punctuation in queries shall be sanitized without error. \\ \hline
    \rowcolor{cuiCard}\textbf{FR-06} & The system shall embed queries locally into 384-d \texttt{all-MiniLM-L6-v2} vectors and retrieve top-$k$ neighbours via \texttt{sqlite-vec}. & M3 / Search RRF (UC-03) & Deterministic hash fallback maintains operation if ONNX weights are offline. \\ \hline
    \textbf{FR-07} & The system shall fuse independent BM25 and vector ranked lists using Reciprocal Rank Fusion ($k = 60$) before temporal filtering. & M1, M3 / Search RRF (UC-03) & Both rankers execute over the active workspace corpus prior to fusion. \\ \hline
    \rowcolor{cuiCard}\textbf{FR-08} & The system shall return only active records (\texttt{valid\_until IS NULL}) by default and reconstruct state at time $T$ via \texttt{as\_of}. & M1, M2 / Time-Travel (UC-04) & Valid at $T$ iff \texttt{valid\_from} $\le T <$ \texttt{valid\_until} and \texttt{assertion\_time} $\le T$. \\ \hline
  \end{tabular}
\end{frame}

% Slide 9: FR (3/4) Module 3
\begin{frame}{Functional Requirements}{Module 3: Contradiction Detection \& Supersession (3/4)}
  \vspace{0.25cm}
  \scriptsize
  \begin{tabular}{|L{1.1cm}|L{5.2cm}|L{2.5cm}|L{4.0cm}|}
    \hline
    \rowcolor{cuiNavy}\color{white}\textbf{ID} & \color{white}\textbf{Functional requirement} & \color{white}\textbf{Mockup / use case} & \color{white}\textbf{Business rule} \\ \hline
    \textbf{FR-09} & The system shall inspect top-20 vector neighbours and close \texttt{valid\_until} on superseded facts when Stage-2 conflict rules match. & M1, M2 / Supersede (UC-01 ext.) & Elaborations (high token subset without polarity/slot conflict) stay active. \\ \hline
    \rowcolor{cuiCard}\textbf{FR-10} & The system shall expose complete supersession and update version lineages with token-level diffs via \texttt{get\_memory\_history}. & M2 / Inspect Lineage (UC-04) & Superseded rows are never deleted; \texttt{contradictions} logs old/new IDs and rule. \\ \hline
  \end{tabular}
\end{frame}

% Slide 10: FR (4/4) Module 4
\begin{frame}{Functional Requirements}{Module 4: MCP Interface \& Evaluation Suite (4/4)}
  \vspace{0.25cm}
  \scriptsize
  \begin{tabular}{|L{1.1cm}|L{5.2cm}|L{2.5cm}|L{4.0cm}|}
    \hline
    \rowcolor{cuiNavy}\color{white}\textbf{ID} & \color{white}\textbf{Functional requirement} & \color{white}\textbf{Mockup / use case} & \color{white}\textbf{Business rule} \\ \hline
    \textbf{FR-11} & The system shall auto-configure MCP entries for Claude Desktop, VS Code, Cursor, and Antigravity via \texttt{init} and check health via \texttt{doctor}. & M1, M2, M3 / Setup CLI & Workspace boundaries isolated by SHA-256 hash of canonical repo root. \\ \hline
    \rowcolor{cuiCard}\textbf{FR-12} & The system shall ingest pinned Git commits and benchmark BM25-only, vector-only, and hybrid RRF on Recall@$k$, MRR@$k$, leakage, and latency. & M3 / Benchmark (UC-06) & Detector threshold tuning restricted to 30\% dev split; 70\% test stays frozen. \\ \hline
  \end{tabular}
\end{frame}

% Slide 11: NFR (1/4) Performance
\begin{frame}{Non-Functional Requirements}{Performance \& Resource Footprint (1/4)}
  \vspace{0.25cm}
  \footnotesize
  \begin{tabular}{|L{1.4cm}|L{2.8cm}|L{8.9cm}|}
    \hline
    \rowcolor{cuiNavy}\color{white}\textbf{ID} & \color{white}\textbf{Category} & \color{white}\textbf{Measurable requirement} \\ \hline
    \textbf{NFR-01} & Performance & Median end-to-end hybrid RRF query latency (excluding one-time cold ONNX model load) shall target $\le 15$~ms on commodity laptop CPU for workspaces up to 1,000 memories. \\ \hline
    \rowcolor{cuiCard}\textbf{NFR-02} & Efficiency & Peak resident memory (RAM) usage of the Node.js MCP server process shall remain $\le 300$~MB during normal interactive Claude Desktop or IDE operation without a GPU. \\ \hline
  \end{tabular}
\end{frame}

% Slide 12: NFR (2/4) Security
\begin{frame}{Non-Functional Requirements}{Security \& Data Privacy (2/4)}
  \vspace{0.15cm}
  \footnotesize
  \begin{tabular}{|L{1.4cm}|L{2.8cm}|L{8.9cm}|}
    \hline
    \rowcolor{cuiNavy}\color{white}\textbf{ID} & \color{white}\textbf{Category} & \color{white}\textbf{Measurable requirement} \\ \hline
    \textbf{NFR-03} & Security & Workspace SQLite files shall be encrypted at rest using AES-256 (SQLCipher) by default with key file permissions restricted to \texttt{0600} on POSIX systems. \\ \hline
    \rowcolor{cuiCard}\textbf{NFR-04} & Privacy & The server shall perform zero network egress during runtime memory storage and retrieval unless explicitly overridden. \\ \hline
    \textbf{NFR-05} & Security & The credential scanner shall achieve 100\% redaction across all 18 seeded secret patterns (OpenAI, GitHub PAT, AWS, JWT, PEM, DB URLs) prior to write. \\ \hline
    \rowcolor{cuiCard}\textbf{NFR-06} & Integrity & Any single-byte modification to a stored memory hash or attestation row shall be detected with 100\% accuracy by \texttt{verify\_attestation}. \\ \hline
  \end{tabular}
\end{frame}

% Slide 13: NFR (3/4) Reliability
\begin{frame}{Non-Functional Requirements}{Reliability \& Fault Tolerance (3/4)}
  \vspace{0.25cm}
  \footnotesize
  \begin{tabular}{|L{1.4cm}|L{2.8cm}|L{8.9cm}|}
    \hline
    \rowcolor{cuiNavy}\color{white}\textbf{ID} & \color{white}\textbf{Category} & \color{white}\textbf{Measurable requirement} \\ \hline
    \textbf{NFR-07} & Reliability & All multi-table writes (\texttt{memories}, \texttt{memories\_fts}, \texttt{memories\_vec}, \texttt{contradictions}) shall preserve ACID consistency under SQLite WAL mode with zero row corruption on shutdown. \\ \hline
    \rowcolor{cuiCard}\textbf{NFR-08} & Resilience & If local ONNX weights are unavailable offline, deterministic 384-d hash fallback embeddings shall keep 100\% of MCP write and search calls operational without crashing. \\ \hline
  \end{tabular}
\end{frame}

% Slide 14: NFR (4/4) Usability & Maintainability
\begin{frame}{Non-Functional Requirements}{Usability, Maintainability \& Reproducibility (4/4)}
  \vspace{0.2cm}
  \footnotesize
  \begin{tabular}{|L{1.4cm}|L{2.8cm}|L{8.9cm}|}
    \hline
    \rowcolor{cuiNavy}\color{white}\textbf{ID} & \color{white}\textbf{Category} & \color{white}\textbf{Measurable requirement} \\ \hline
    \textbf{NFR-09} & Usability & A developer outside the core team shall configure Persyst in Claude Desktop or VS Code in $\le 2$ CLI commands (\texttt{init} and \texttt{doctor}) within 5 minutes. \\ \hline
    \rowcolor{cuiCard}\textbf{NFR-10} & Maintainability & Automated sequential tests (\texttt{npm test}, 33+ verified tests) and the Express.js benchmark shall execute deterministically in one command from a pinned commit hash and fixed seed. \\ \hline
  \end{tabular}
\end{frame}

% ==============================================================================
% SECTION 03: CORE BEHAVIORAL DIAGRAMS (Slides 15--19)
% ==============================================================================
\sectiondivider{03}{Core Behavioral Diagrams}{%
  \begin{itemize}
    \setlength\itemsep{10pt}
    \item \textbf{Use Case Diagram} -- Scenario-based model
    \item \textbf{Sequence Diagram} -- Behavioural model (Write \& Supersession)
    \item \textbf{Activity Diagram} -- Functional model (Hybrid RRF Search)
    \item \textbf{State Machine Diagram} -- Behavioural model (MemoryRecord Lifecycle)
  \end{itemize}
}

% Slide 16: Use Case Diagram
\begin{frame}{Use Case Diagram}{Scenario-based model}
  \centering
  \includegraphics[width=0.95\textwidth,height=0.70\textheight,keepaspectratio]{usecase.pdf}\\[2pt]
  {\scriptsize\color{cuiMuted} Primary actors (AI Coding Agent, Developer / Evaluator) on the left; secondary system actor (Git Repository) on the right.}
\end{frame}

% Slide 17: Sequence Diagram
\begin{frame}{Sequence Diagram}{Behavioural model}
  \centering
  \includegraphics[width=0.96\textwidth,height=0.72\textheight,keepaspectratio]{sequence.pdf}
\end{frame}

% Slide 18: Activity Diagram
\begin{frame}{Activity Diagram}{Functional model}
  \centering
  \includegraphics[width=0.95\textwidth,height=0.72\textheight,keepaspectratio]{activity.pdf}
\end{frame}

% Slide 19: State Machine Diagram
\begin{frame}{State Machine Diagram}{Behavioural model}
  \centering
  \includegraphics[width=0.92\textwidth,height=0.72\textheight,keepaspectratio]{state.pdf}
\end{frame}

% ==============================================================================
% SECTION 04: CORE STRUCTURAL DIAGRAMS (Slides 20--23)
% ==============================================================================
\sectiondivider{04}{Core Structural Diagrams}{%
  \begin{itemize}
    \setlength\itemsep{10pt}
    \item \textbf{Class Diagram} -- Class-based domain model
    \item \textbf{Data Model Diagram (for Relational)} -- Crow's Foot SQLite ERD\\
          {\scriptsize\color{cuiMuted}(Relational SQLite + FTS5 + sqlite-vec used; Document NoSQL N/A)}
    \item \textbf{Component Diagram} -- Runtime interfaces \& dependencies
  \end{itemize}
}

% Slide 21: Class Diagram
\begin{frame}{Class Diagram}{Class-based model}
  \centering
  \includegraphics[width=0.96\textwidth,height=0.72\textheight,keepaspectratio]{class.pdf}
\end{frame}

% Slide 22: Data Model Diagram (Relational)
\begin{frame}{Data Model Diagram (for Relational)}{Class-based model}
  \centering
  \includegraphics[width=0.96\textwidth,height=0.72\textheight,keepaspectratio]{data-model-relational.pdf}
\end{frame}

% Slide 23: Component Diagram
\begin{frame}{Component Diagram}{Architecture model}
  \centering
  \includegraphics[width=0.95\textwidth,height=0.72\textheight,keepaspectratio]{component.pdf}
\end{frame}

% ==============================================================================
% SECTION 05: MOCK-UPS (Slides 24--27)
% ==============================================================================
\sectiondivider{05}{Mock-Ups}{%
  \begin{itemize}
    \setlength\itemsep{10pt}
    \item \textbf{Mock-Up 1:} Claude Desktop MCP Integration (M1)
    \item \textbf{Mock-Up 2:} Bi-Temporal Lineage \& Audit Inspector (M2)
    \item \textbf{Mock-Up 3:} Diagnostics \& 3-Mode Evaluation Runner (M3)
  \end{itemize}
}

% Slide 25: Mock-Up 1
\begin{frame}{Mock-Up 1: Claude Desktop MCP Integration}{Mock-up M1}
  \centering
  \includegraphics[width=0.92\textwidth,height=0.72\textheight,keepaspectratio]{mockup-m1.pdf}
\end{frame}

% Slide 26: Mock-Up 2
\begin{frame}{Mock-Up 2: Bi-Temporal Lineage \& Audit Inspector}{Mock-up M2}
  \centering
  \includegraphics[width=0.92\textwidth,height=0.72\textheight,keepaspectratio]{mockup-m2.pdf}
\end{frame}

% Slide 27: Mock-Up 3
\begin{frame}{Mock-Up 3: Diagnostics \& 3-Mode Evaluation Runner}{Mock-up M3}
  \centering
  \includegraphics[width=0.92\textwidth,height=0.72\textheight,keepaspectratio]{mockup-m3.pdf}
\end{frame}

% ==============================================================================
% SECTION 06: NEXT MILESTONE -- 60% ROADMAP (Slides 28--30)
% ==============================================================================
\sectiondivider{06}{Next Milestone}{%
  \begin{itemize}
    \setlength\itemsep{10pt}
    \item \textbf{60\% FYP Defense Roadmap} -- Corpus Construction, Ablation Runner \& Deliverables
  \end{itemize}
}

% Slide 29: 60% Roadmap (1/2)
\begin{frame}{60\% FYP Defense Roadmap}{Next Milestone (1/2)}
  \vspace{0.15cm}
  \begin{columns}[T]
    \begin{column}{0.48\textwidth}
      \cuicard{6.4cm}{Express.js 400-Commit Corpus \& Ground Truth}{%
        \begin{itemize}
          \setlength\itemsep{6pt}
          \item Deterministically extract 400 non-merge commits from pinned \texttt{expressjs/express} history
          \item Double-verify 50 benchmark queries (25 exact lexical identifier + 25 semantic paraphrase)
          \item Annotate verified supersession vs.\ elaboration memory pairs with 30\% dev / 70\% frozen test split
          \item \textbf{Related FRs:} FR-05, FR-06, FR-08, FR-12
        \end{itemize}
      }
    \end{column}
    \begin{column}{0.48\textwidth}
      \cuicard{6.4cm}{3-Mode Retrieval Ablation \& Detector Tuning}{%
        \begin{itemize}
          \setlength\itemsep{6pt}
          \item Run single-command ablation: BM25-only vs.\ Vector-only vs.\ Persyst Hybrid RRF ($k=60$)
          \item Compute Recall@$k$, MRR@$k$ ($k \in \{1,3,5\}$) with 95\% bootstrap confidence intervals
          \item Calibrate Stage-1/Stage-2 supersession thresholds strictly on 30\% dev split; measure stale leakage \%
          \item \textbf{Related FRs:} FR-07, FR-09, FR-10, FR-12
        \end{itemize}
      }
    \end{column}
  \end{columns}
\end{frame}

% Slide 30: 60% Roadmap (2/2)
\begin{frame}{60\% FYP Defense Roadmap}{Next Milestone (2/2)}
  \vspace{0.15cm}
  \begin{columns}[T]
    \begin{column}{0.48\textwidth}
      \cuicard{6.4cm}{Integration \& Performance Profiling}{%
        \begin{itemize}
          \setlength\itemsep{6pt}
          \item Profile warm/cold CPU query latency (p50/p95 ms) and peak RAM footprint on laptop CPU
          \item Validate multi-client MCP integration across Claude Desktop, VS Code, Cursor \& Antigravity
          \item Conduct quantitative error analysis on missed pragmatic contradictions
          \item \textbf{Related FR / NFRs:} FR-04, FR-11, NFR-01--NFR-10
        \end{itemize}
      }
    \end{column}
    \begin{column}{0.48\textwidth}
      \cuiredcard{6.4cm}{60\% Defense Deliverables}{%
        \begin{itemize}
          \setlength\itemsep{6pt}
          \item Working demo ($\sim$60\% functionality): live MCP assistant + single-command 3-mode benchmark suite
          \item Reproducible Express.js dataset, ground-truth labels, and metric tables
          \item Updated report adding Chapter~4 (Implementation) and Chapter~5 (Testing \& Empirical Evaluation)
        \end{itemize}
      }
    \end{column}
  \end{columns}
\end{frame}

% ==============================================================================
% SECTION 07: APPENDICES (Slides 31--33)
% ==============================================================================
\sectiondivider{07}{Appendices}{%
  \begin{itemize}
    \setlength\itemsep{10pt}
    \item \textbf{Gantt Chart} -- Two-Semester Schedule (30\% / 60\% / 100\% Milestones)
    \item \textbf{System Architecture Diagram} -- Conceptual Architecture Overview
  \end{itemize}
}

% Slide 32: Gantt Chart
\begin{frame}{Gantt Chart}{Appendices}
  \centering
  \includegraphics[width=0.95\textwidth,height=0.66\textheight,keepaspectratio]{gantt.pdf}
\end{frame}

% Slide 33: System Architecture Diagram
\begin{frame}{System Architecture Diagram}{Architecture}
  \centering
  \includegraphics[width=0.95\textwidth,height=0.66\textheight,keepaspectratio]{arch-conceptual.pdf}
\end{frame}

% ==============================================================================
% SLIDE 34: THANK YOU (Matches Template Final Slide)
% ==============================================================================
\begin{frame}[plain]
  \begin{tikzpicture}[remember picture,overlay]
    \fill[cuiNavy] (current page.south west) rectangle (current page.north east);
    \fill[cuiRed] (current page.south west) rectangle ([yshift=0.22cm]current page.south east);
    \node[anchor=center,fill=white,rounded corners=6pt,inner sep=4pt] at ([yshift=2.25cm]current page.center) {%
      \includegraphics[width=1.85cm]{comsats-logo.jpg}%
    };
    \node[anchor=center] at ([yshift=0.35cm]current page.center) {%
      {\fontsize{34}{38}\selectfont\bfseries\color{white} Thank You}%
    };
    \node[anchor=center] at ([yshift=-0.55cm]current page.center) {%
      {\fontsize{15}{18}\selectfont\color{cuiBorder} Questions? \quad|\quad Ready for Live Claude Desktop 30\% MVP Demo}%
    };
    \node[anchor=center,align=center] at ([yshift=-2.05cm]current page.center) {%
      {\footnotesize\color{cuiBorder} M.~Zain-ul-Abideen Asghar (\texttt{FA23-BCS-092}) \quad\textbullet\quad Muhammad Rayan (\texttt{FA23-BCS-078}) \quad\textbullet\quad Rehmatullah (\texttt{FA23-BCS-101})}\\[4pt]
      {\scriptsize\color{cuiBorder} Supervisor: Mr.~Farman Ullah \quad|\quad Department of Computer Science, CUI Abbottabad}%
    };
  \end{tikzpicture}
\end{frame}

\end{document}
"""


def build_beamer():
    if os.path.exists(BEAMER_DIR):
        shutil.rmtree(BEAMER_DIR)
    os.makedirs(os.path.join(BEAMER_DIR, 'figures'), exist_ok=True)

    # Extract official COMSATS logo
    with zipfile.ZipFile(TEMPLATE_ZIP, 'r') as zf:
        logo_bytes = zf.read('styles/comsats-logo.jpg')
    with open(os.path.join(BEAMER_DIR, 'figures', 'comsats-logo.jpg'), 'wb') as f:
        f.write(logo_bytes)

    # Copy all 16 vector PDF diagrams
    for fname in sorted(os.listdir(FIG_DIR)):
        if fname.endswith('.pdf'):
            shutil.copy2(os.path.join(FIG_DIR, fname), os.path.join(BEAMER_DIR, 'figures', fname))

    # Static ASCII + image verification
    for lineno, line in enumerate(BEAMER_TEX.splitlines(), 1):
        for ch in line:
            assert ord(ch) <= 127, f'Non-ASCII in Beamer line {lineno}: {repr(ch)}'
    for m in re.finditer(r'\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}', BEAMER_TEX):
        img = m.group(1)
        assert os.path.exists(os.path.join(BEAMER_DIR, 'figures', img)), f'Missing Beamer image: {img}'

    with open(os.path.join(BEAMER_DIR, 'main.tex'), 'w', encoding='utf-8') as f:
        f.write(BEAMER_TEX.lstrip('\n'))

    zip_path = os.path.join(BASE_DIR, 'COMSATS_Persyst_30Percent_Presentation_Overleaf.zip')
    with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED) as zf:
        for root, _, files in os.walk(BEAMER_DIR):
            for file in sorted(files):
                full = os.path.join(root, file)
                arc = os.path.relpath(full, BEAMER_DIR)
                zf.write(full, arc)

    print(f'[OK] Built template-exact COMSATS 30% Beamer presentation & ZIP: {zip_path}')


if __name__ == '__main__':
    build_beamer()
