#!/usr/bin/env python3
"""
Builds an exact COMSATS 30% Evaluation LaTeX Beamer 16:9 Presentation + Overleaf ZIP
matching COMSATS_Persyst_30Percent_Presentation.pptx 1-to-1:
  - Exact COMSATS PPTX theme palette: Navy #1F3864, Crimson #C00000, Card #F2F2F2
  - Fixed Slide 1 layout (zero title/badge/rule collision), fixed Section Divider
    wrapping (zero awkward hyphenation), fixed Mock-Up title clearance
  - Two-column executive diagram & mockup slides (best-in-class vector PDF diagram
    left + COMSATS explanation card right)
  - 1-to-1 aligned FR-01..FR-12, NFR-01..NFR-10, UC-01..UC-08, and Dr. Farman Ullah metadata.
"""

import os
import re
import shutil
import zipfile

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
FIG_DIR = os.path.join(BASE_DIR, 'figures')
BEAMER_DIR = os.path.join(BASE_DIR, 'overleaf-presentation')
LOGO_SRC = os.path.join(BASE_DIR, 'overleaf-report', 'styles', 'comsats-logo.jpg')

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
\definecolor{cuiNavy}{RGB}{31,56,100}     % #1F3864
\definecolor{cuiRed}{RGB}{192,0,0}        % #C00000
\definecolor{cuiBlue}{RGB}{46,85,151}     % #2E5597
\definecolor{cuiCard}{RGB}{242,242,242}   % #F2F2F2
\definecolor{cuiBorder}{RGB}{217,217,217} % #D9D9D9
\definecolor{cuiMuted}{RGB}{89,89,89}     % #595959
\definecolor{cuiText}{RGB}{35,35,35}      % #232323

\setbeamercolor{normal text}{fg=cuiText,bg=white}
\setbeamercolor{structure}{fg=cuiNavy}
\setbeamercolor{itemize item}{fg=cuiRed}
\setbeamercolor{itemize subitem}{fg=cuiNavy}
\setbeamertemplate{navigation symbols}{}
\setbeamersize{text margin left=0.55cm,text margin right=0.55cm}

% Clean COMSATS slide header with non-colliding title + right-aligned subtitle
\setbeamertemplate{frametitle}{%
  \vspace*{0.18cm}%
  \begin{minipage}[b]{\textwidth}%
    \begin{tabular*}{\textwidth}{@{}l@{\extracolsep{\fill}}r@{}}
      {\fontsize{15}{17}\selectfont\bfseries\color{cuiNavy}\insertframetitle} &
      {\footnotesize\bfseries\color{cuiMuted}\insertframesubtitle}
    \end{tabular*}\\[3pt]%
    {\color{cuiRed}\rule{1.6cm}{2pt}}{\color{cuiBorder}\rule{\dimexpr\textwidth-1.6cm\relax}{0.6pt}}%
  \end{minipage}%
  \vspace*{0.08cm}%
}

% Subtle footer with project short title and slide number
\setbeamertemplate{footline}{%
  \leavevmode%
  \hbox{%
    \begin{beamercolorbox}[wd=\paperwidth,ht=0.48cm,dp=0.16cm,leftskip=0.55cm,rightskip=0.55cm]{normal text}%
      {\scriptsize\color{cuiMuted} Persyst -- 30\% FYP Evaluation \hfill COMSATS University Islamabad, Abbottabad Campus \quad|\quad \textbf{\color{cuiNavy}\insertframenumber}}%
    \end{beamercolorbox}%
  }%
}

\graphicspath{{figures/}}
\newcolumntype{L}[1]{>{\raggedright\arraybackslash}p{#1}}
\renewcommand{\arraystretch}{1.26}

% Helper macro: Exact COMSATS Section Divider slide (zero awkward hyphenation!)
\newcommand{\sectiondivider}[3]{%
  \begin{frame}[plain]
    \begin{tikzpicture}[remember picture,overlay]
      \fill[cuiNavy] (current page.south west) rectangle ([xshift=6.5cm]current page.north west);
      \fill[cuiRed] ([xshift=6.5cm]current page.south west) rectangle ([xshift=6.66cm]current page.north west);
      \node[anchor=west,align=left,text width=5.5cm] at ([xshift=0.65cm,yshift=0.45cm]current page.west) {%
        \raggedright
        {\fontsize{11}{13}\selectfont\bfseries\color{cuiBorder} SECTION #1}\\[6pt]
        {\color{cuiRed}\rule{1.4cm}{2.5pt}}\\[10pt]
        {\fontsize{20}{25}\selectfont\bfseries\color{white} #2}%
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
    \node[draw=cuiBorder,fill=cuiCard,rounded corners=2pt,inner sep=7pt,text width=#1,align=left] (box) {%
      {\small\bfseries\color{cuiNavy}#2}\\[4pt]
      {\scriptsize\color{cuiText}#3}%
    };
    \fill[cuiNavy] (box.north west) rectangle ([yshift=-2.6pt]box.north east);
  \end{tikzpicture}%
}

\newcommand{\cuiredcard}[3]{%
  \begin{tikzpicture}
    \node[draw=cuiBorder,fill=cuiCard,rounded corners=2pt,inner sep=7pt,text width=#1,align=left] (box) {%
      {\small\bfseries\color{cuiRed}#2}\\[4pt]
      {\scriptsize\color{cuiText}#3}%
    };
    \fill[cuiRed] (box.north west) rectangle ([yshift=-2.6pt]box.north east);
  \end{tikzpicture}%
}

% Helper macro: Two-column executive diagram slide (crisp vector PDF left + explanation card right)
\newcommand{\diagramslide}[5]{%
  \begin{frame}{#1}{#2}
    \vspace{0.05cm}
    \begin{columns}[c,totalwidth=\textwidth]
      \begin{column}{0.64\textwidth}
        \centering
        \includegraphics[width=\linewidth,height=0.73\textheight,keepaspectratio]{#3}
      \end{column}
      \begin{column}{0.34\textwidth}
        \cuicard{4.65cm}{#4}{%
          \begin{itemize}
            \setlength\itemsep{5pt}
            #5
          \end{itemize}
        }
      \end{column}
    \end{columns}
  \end{frame}
}

\begin{document}

% ==============================================================================
% SLIDE 1: TITLE SLIDE (Zero overlaps, crisp visual hierarchy)
% ==============================================================================
\begin{frame}[plain]
  \begin{tikzpicture}[remember picture,overlay]
    \fill[cuiNavy] (current page.south west) rectangle ([xshift=0.55cm]current page.north west);
    \fill[cuiRed] ([xshift=0.55cm]current page.south west) rectangle ([xshift=0.68cm]current page.north west);
    \node[anchor=north east] at ([xshift=-0.7cm,yshift=-0.50cm]current page.north east) {%
      \includegraphics[width=1.75cm]{comsats-logo.jpg}%
    };
    \node[anchor=north west,align=left] at ([xshift=1.25cm,yshift=-0.60cm]current page.north west) {%
      {\fontsize{11}{13}\selectfont\bfseries\color{cuiNavy} COMSATS University Islamabad, Abbottabad Campus}\\[2pt]
      {\footnotesize\color{cuiMuted} Department of Computer Science -- BS (CS) Session 2023--2027}%
    };
    % 30% PRESENTATION Red Pill Badge (cleanly above title!)
    \node[anchor=west,fill=cuiRed,rounded corners=2pt,inner xsep=10pt,inner ysep=4pt]
      at ([xshift=1.25cm,yshift=2.05cm]current page.west) {%
      {\footnotesize\bfseries\color{white} 30\% PRESENTATION}%
    };
    % Project Title (clean 2 lines, generous clearance above rule!)
    \node[anchor=west,align=left,text width=13.4cm] at ([xshift=1.25cm,yshift=0.68cm]current page.west) {%
      \raggedright
      {\fontsize{18}{23}\selectfont\bfseries\color{cuiNavy} Persyst: Local-First Bi-Temporal Memory Engine\\for Autonomous AI Coding Agents}%
    };
    % Divider rule
    \draw[cuiBorder,line width=0.8pt] ([xshift=1.25cm,yshift=-0.42cm]current page.west) -- ([xshift=-0.8cm,yshift=-0.42cm]current page.east);
    % Students & Supervisor block
    \node[anchor=north west,align=left] at ([xshift=1.25cm,yshift=-0.72cm]current page.west) {%
      {\small\bfseries\color{cuiText} M.~Zain-ul-Abideen Asghar} {\footnotesize\color{cuiMuted}(CIIT/FA23-BCS-092/ATD)}\\[4pt]
      {\small\bfseries\color{cuiText} Muhammad Rayan} {\footnotesize\color{cuiMuted}(CIIT/FA23-BCS-078/ATD)}\\[4pt]
      {\small\bfseries\color{cuiText} Rehmatullah} {\footnotesize\color{cuiMuted}(CIIT/FA23-BCS-101/ATD)}%
    };
    \node[anchor=north east,align=right] at ([xshift=-0.8cm,yshift=-0.72cm]current page.west -| current page.east) {%
      {\footnotesize\color{cuiMuted} Supervisor}\\[3pt]
      {\small\bfseries\color{cuiNavy} Dr.~Farman Ullah}\\[6pt]
      {\footnotesize\color{cuiMuted} Co-Supervisor: None}%
    };
  \end{tikzpicture}
\end{frame}

% ==============================================================================
% SLIDE 2: AGENDA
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

% Slide 4: Introduction
\begin{frame}{Introduction}{Overview}
  \vspace{0.15cm}
  \begin{columns}[T]
    \begin{column}{0.32\textwidth}
      \cuiredcard{4.10cm}{Current Challenges}{%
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
      \cuicard{4.10cm}{Proposed Solution}{%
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
      \cuicard{4.10cm}{Core Goal}{%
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

% Slide 5: Scope
\begin{frame}{Scope}{Overview}
  \vspace{0.05cm}
  \begin{columns}[T]
    \begin{column}{0.48\textwidth}
      \cuicard{6.45cm}{In Scope (what we will do)}{%
        \begin{itemize}
          \setlength\itemsep{4pt}
          \item \textbf{M1:} Workspace-isolated AES-256 SQLite WAL, bi-temporal schema, 18-pattern secret redaction \& Ed25519 hash-chained audit
          \item \textbf{M2:} FTS5 Porter BM25 + 384-d \texttt{all-MiniLM-L6-v2} (\texttt{sqlite-vec}) fused by RRF ($k=60$) + \texttt{as\_of} time travel
          \item \textbf{M3:} Two-stage deterministic contradiction supersession with elaboration guard \& lineage diffs
          \item \textbf{M4:} MCP \texttt{stdio} server for Claude Desktop / IDEs + reproducible 400-commit Express.js 3-mode benchmark
        \end{itemize}
      }
    \end{column}
    \begin{column}{0.48\textwidth}
      \cuiredcard{6.45cm}{Out of Scope (what we will not do)}{%
        \begin{itemize}
          \setlength\itemsep{4pt}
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
  \begin{tabular}{|L{1.1cm}|L{5.3cm}|L{2.6cm}|L{4.1cm}|}
    \hline
    \rowcolor{cuiNavy}\color{white}\textbf{ID} & \color{white}\textbf{Functional requirement} & \color{white}\textbf{Mockup / use case} & \color{white}\textbf{Business rule} \\ \hline
    \textbf{FR-01} & The system shall persist memory text, namespace, provenance, 384-d embedding, and bi-temporal timestamps in encrypted SQLite. & M1 / Store Memory (UC-01) & Content length 1--10,000 chars; new rows set \texttt{valid\_until = NULL}. \\ \hline
    \rowcolor{cuiCard}\textbf{FR-02} & The system shall scan incoming memory text and redact API keys, tokens, JWTs, DB URLs, and PEM keys before persistence. & M1 / Redact Secrets (UC-01) & Raw secret substrings shall never enter \texttt{memories} or \texttt{memories\_fts}. \\ \hline
    \textbf{FR-03} & The system shall extract and store durable decisions, rules, and preferences from chats via \texttt{save\_conversation\_insights}. & M1 / Save Insights (UC-02) & Exact duplicate in same namespace boosts importance instead of duplicating. \\ \hline
    \rowcolor{cuiCard}\textbf{FR-04} & The system shall sign every retrieval result set with Ed25519 linked to the previous SHA-256 hash and detect tampering. & M2 / Verify Audit (UC-06) & Query strings are SHA-256 hashed by default unless plain logging is enabled. \\ \hline
  \end{tabular}
\end{frame}

% Slide 8: FR (2/4) Module 2
\begin{frame}{Functional Requirements}{Module 2: Hybrid Lexical-Semantic Retrieval (2/4)}
  \vspace{0.1cm}
  \scriptsize
  \begin{tabular}{|L{1.1cm}|L{5.3cm}|L{2.6cm}|L{4.1cm}|}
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
  \begin{tabular}{|L{1.1cm}|L{5.3cm}|L{2.6cm}|L{4.1cm}|}
    \hline
    \rowcolor{cuiNavy}\color{white}\textbf{ID} & \color{white}\textbf{Functional requirement} & \color{white}\textbf{Mockup / use case} & \color{white}\textbf{Business rule} \\ \hline
    \textbf{FR-09} & The system shall inspect top-20 vector neighbours and close \texttt{valid\_until} on superseded facts when Stage-2 conflict rules match. & M1, M2 / Supersede (UC-01 ext.) & Elaborations (high token subset without polarity/slot conflict) stay active. \\ \hline
    \rowcolor{cuiCard}\textbf{FR-10} & The system shall expose complete supersession and update version lineages with token-level diffs via \texttt{get\_memory\_history}. & M2 / Inspect Lineage (UC-05) & Superseded rows are never deleted; \texttt{contradictions} logs old/new IDs and rule. \\ \hline
  \end{tabular}
\end{frame}

% Slide 10: FR (4/4) Module 4
\begin{frame}{Functional Requirements}{Module 4: MCP Interface \& Evaluation Suite (4/4)}
  \vspace{0.25cm}
  \scriptsize
  \begin{tabular}{|L{1.1cm}|L{5.3cm}|L{2.6cm}|L{4.1cm}|}
    \hline
    \rowcolor{cuiNavy}\color{white}\textbf{ID} & \color{white}\textbf{Functional requirement} & \color{white}\textbf{Mockup / use case} & \color{white}\textbf{Business rule} \\ \hline
    \textbf{FR-11} & The system shall auto-configure MCP entries for Claude Desktop, VS Code, Cursor, and Antigravity via \texttt{init} and check health via \texttt{doctor}. & M1, M2, M3 / Setup CLI & Workspace boundaries isolated by SHA-256 hash of canonical repo root. \\ \hline
    \rowcolor{cuiCard}\textbf{FR-12} & The system shall ingest pinned Git commits and benchmark BM25-only, vector-only, and hybrid RRF on Recall@$k$, MRR@$k$, leakage, and latency. & M3 / Benchmark (UC-07, UC-08) & Detector threshold tuning restricted to 30\% dev split; 70\% test stays frozen. \\ \hline
  \end{tabular}
\end{frame}

% Slide 11: NFR (1/4) Performance
\begin{frame}{Non-Functional Requirements}{Performance \& Resource Usage (1/4)}
  \vspace{0.25cm}
  \footnotesize
  \begin{tabular}{|L{1.4cm}|L{2.9cm}|L{9.1cm}|}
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
  \begin{tabular}{|L{1.4cm}|L{2.9cm}|L{9.1cm}|}
    \hline
    \rowcolor{cuiNavy}\color{white}\textbf{ID} & \color{white}\textbf{Category} & \color{white}\textbf{Measurable requirement} \\ \hline
    \textbf{NFR-03} & Security & Workspace SQLite files shall be encrypted at rest using AES-256 (SQLCipher) by default with key file permissions restricted to \texttt{0600} on POSIX systems. \\ \hline
    \rowcolor{cuiCard}\textbf{NFR-04} & Privacy & The server shall perform zero network egress during runtime memory storage and retrieval unless explicitly overridden. \\ \hline
    \textbf{NFR-05} & Security & The credential scanner shall achieve 100\% redaction across all 18 seeded secret patterns (OpenAI, GitHub PAT, AWS, JWT, PEM, DB URLs) prior to write. \\ \hline
    \rowcolor{cuiCard}\textbf{NFR-06} & Integrity & Any single-byte modification to a stored memory hash or attestation row shall be detected with 100\% accuracy by \texttt{verify\_attestation}. \\ \hline
  \end{tabular}
\end{frame}

% Slide 13: NFR (3/4) Reliability & Usability (Aligned 1-to-1 with Report!)
\begin{frame}{Non-Functional Requirements}{Reliability \& Usability (3/4)}
  \vspace{0.25cm}
  \footnotesize
  \begin{tabular}{|L{1.4cm}|L{2.9cm}|L{9.1cm}|}
    \hline
    \rowcolor{cuiNavy}\color{white}\textbf{ID} & \color{white}\textbf{Category} & \color{white}\textbf{Measurable requirement} \\ \hline
    \textbf{NFR-07} & Reliability & All multi-table SQLite WAL writes (\texttt{memories}, \texttt{memories\_fts}, \texttt{memories\_vec}, \texttt{contradictions}) shall preserve ACID consistency with zero corruption and deterministic offline hash fallback. \\ \hline
    \rowcolor{cuiCard}\textbf{NFR-08} & Usability & A developer unfamiliar with the codebase shall configure Persyst in Claude Desktop or VS Code in $\le 2$ CLI commands (\texttt{init} and \texttt{doctor}) within 5 minutes. \\ \hline
  \end{tabular}
\end{frame}

% Slide 14: NFR (4/4) Maintainability & Reproducibility (Aligned 1-to-1 with Report!)
\begin{frame}{Non-Functional Requirements}{Maintainability \& Reproducibility (4/4)}
  \vspace{0.25cm}
  \footnotesize
  \begin{tabular}{|L{1.4cm}|L{2.9cm}|L{9.1cm}|}
    \hline
    \rowcolor{cuiNavy}\color{white}\textbf{ID} & \color{white}\textbf{Category} & \color{white}\textbf{Measurable requirement} \\ \hline
    \textbf{NFR-09} & Maintainability & Automated sequential regression tests (\texttt{npm test}, 33+ verified tests) shall execute deterministically in one command across Linux, macOS, and Windows. \\ \hline
    \rowcolor{cuiCard}\textbf{NFR-10} & Reproducibility & The 400-commit Express.js benchmark shall reproduce identical dev/test splits and metric tables from a pinned commit hash and fixed random seed in one command. \\ \hline
  \end{tabular}
\end{frame}

% ==============================================================================
% SECTION 03: CORE BEHAVIORAL DIAGRAMS (Slides 15--19)
% ==============================================================================
\sectiondivider{03}{Core Behavioral\\Diagrams}{%
  \begin{itemize}
    \setlength\itemsep{10pt}
    \item \textbf{Use Case Diagram} -- Scenario-based model
    \item \textbf{Sequence Diagram} -- Behavioural model (Write \& Supersession)
    \item \textbf{Activity Diagram} -- Functional model (Hybrid RRF Search)
    \item \textbf{State Machine Diagram} -- Behavioural model (MemoryRecord Lifecycle)
  \end{itemize}
}

% Slide 16: Use Case Diagram
\diagramslide{Use Case Diagram}{Scenario-based model}{usecase.pdf}{Reading the Diagram}{%
  \item \textbf{Primary actors:} AI Coding Agent (MCP \texttt{stdio}) and Developer / Evaluator (CLI) on the left.
  \item \textbf{Secondary actor:} Local Git / Express.js repository supplies commit history on the right.
  \item \textbf{Mandatory \guillemotleft include\guillemotright:} Storing memories runs 18-rule secret redaction and MiniLM embedding; search signs Ed25519 attestations.
  \item \textbf{Conditional \guillemotleft extend\guillemotright:} Stage-1/2 conflict detection closes superseded \texttt{valid\_until} intervals.
}

% Slide 17: Sequence Diagram
\diagramslide{Sequence Diagram}{Behavioural model}{sequence.pdf}{Write \& Supersession Flow}{%
  \item \textbf{Pre-write guard:} \texttt{ToolRouter} scrubs secrets via \texttt{SecretScanner} and embeds 384-d MiniLM vectors locally.
  \item \textbf{Persistence:} \texttt{MemoryRepository} inserts the active row (\texttt{valid\_until = NULL}) and fetches top-20 neighbours.
  \item \textbf{Stage-1/2 loop:} Pairs with $\text{cosSim} > 0.70$ are checked by \texttt{ContradictionDetector}.
  \item \textbf{Non-destructive alt:} Conflicts close \texttt{valid\_until = t2}; complementary elaborations remain active.
}

% Slide 18: Activity Diagram
\diagramslide{Activity Diagram}{Functional model}{activity.pdf}{Hybrid RRF Search Flow}{%
  \item \textbf{Three swimlanes:} Separate MCP client, retrieval pipeline, and embedded SQLite/ONNX engine.
  \item \textbf{Parallel fork / join:} FTS5 Porter BM25 and \texttt{sqlite-vec} KNN execute independently before merging.
  \item \textbf{RRF fusion ($k=60$):} Combines exact identifier ranks and semantic meaning without score calibration.
  \item \textbf{Temporal branch \& audit:} Filters active or \texttt{as\_of} time $T$, signs Ed25519 attestation, and returns ranked context.
}

% Slide 19: State Machine Diagram
\diagramslide{State Machine Diagram}{Behavioural model}{state.pdf}{MemoryRecord Lifecycle}{%
  \item \textbf{Validation gate:} Checks 1--10,000 chars and 18 secret patterns; invalid payloads transition to \emph{Rejected}.
  \item \textbf{Active state:} Persisted rows start with \texttt{valid\_until = NULL} and boost access counts on search hits.
  \item \textbf{Superseded (Archived):} Conflicting facts close \texttt{valid\_until = t2}; excluded from default search yet queryable via \texttt{as\_of(T)}.
  \item \textbf{Purged:} Only explicit delete or confirmed workspace purge removes rows and vacuums WAL.
}

% ==============================================================================
% SECTION 04: CORE STRUCTURAL DIAGRAMS (Slides 20--23)
% ==============================================================================
\sectiondivider{04}{Core Structural\\Diagrams}{%
  \begin{itemize}
    \setlength\itemsep{10pt}
    \item \textbf{Class Diagram} -- Class-based domain model
    \item \textbf{Data Model Diagram (for Relational)} -- Crow's Foot SQLite ERD\\
          {\scriptsize\color{cuiMuted}(Relational SQLite + FTS5 + sqlite-vec used; Document NoSQL N/A)}
    \item \textbf{Component Diagram} -- Runtime interfaces \& dependencies
  \end{itemize}
}

% Slide 21: Class Diagram
\diagramslide{Class Diagram}{Class-based model}{class.pdf}{Core Domain Structure}{%
  \item \textbf{Protocol layer:} \texttt{McpStdioServer} owns \texttt{ToolRouter} (1-to-1 composition) for JSON-RPC tool dispatch.
  \item \textbf{Governance \& search:} \texttt{ToolRouter} coordinates \texttt{SecretScanner}, \texttt{ContradictionDetector}, and \texttt{HybridSearchEngine}.
  \item \textbf{Embeddings \& audit:} \texttt{HybridSearchEngine} embeds queries via \texttt{EmbeddingEngine} and signs hits in \texttt{AttestationLedger}.
  \item \textbf{Persistence boundary:} \texttt{MemoryRepository} encapsulates encrypted SQL and manages \texttt{0..*} \texttt{MemoryRecord} objects.
}

% Slide 22: Data Model Diagram (Relational)
\diagramslide{Data Model Diagram (for Relational)}{Class-based model}{data-model-relational.pdf}{SQLite Bi-Temporal Schema}{%
  \item \textbf{Core table:} \texttt{memories} stores sanitized text, \texttt{workspace\_id}, \texttt{valid\_from}, \texttt{valid\_until}, and \texttt{assertion\_time}.
  \item \textbf{Virtual indexes (1 : 0..1):} \texttt{memories\_fts} (Porter BM25) and \texttt{memories\_vec} (384-d float) sync by \texttt{rowid}.
  \item \textbf{Lineage (1 : 0..*):} \texttt{contradictions} logs superseded IDs and rule reasons; \texttt{provenance} tracks source origin.
  \item \textbf{Audit ledger:} \texttt{attestations} chains SHA-256 hashes and RFC~8032 Ed25519 signatures for every retrieval.
}

% Slide 23: Component Diagram
\diagramslide{Component Diagram}{Architecture model}{component.pdf}{Runtime Architecture}{%
  \item \textbf{Host clients:} Claude Desktop, Cursor, VS Code, Antigravity, and CLI connect locally via \texttt{IMcpStdio}.
  \item \textbf{Write \& read engines:} Governance pipeline sanitizes and supersedes; hybrid read pipeline fuses BM25 + KNN.
  \item \textbf{Local intelligence:} On-device \texttt{all-MiniLM-L6-v2} ONNX runs on CPU with deterministic offline fallback.
  \item \textbf{Encrypted persistence:} Single AES-256 SQLite WAL database per workspace protected by \texttt{0600} local keys.
}

% ==============================================================================
% SECTION 05: MOCK-UPS (Slides 24--27)
% ==============================================================================
\sectiondivider{05}{Mock-Ups}{%
  \begin{itemize}
    \setlength\itemsep{10pt}
    \item \textbf{Mock-Up 1:} Claude Desktop MCP View (M1)
    \item \textbf{Mock-Up 2:} Lineage \& Audit Inspector (M2)
    \item \textbf{Mock-Up 3:} Diagnostics \& Evaluation CLI (M3)
  \end{itemize}
}

% Slide 25: Mock-Up 1
\diagramslide{Mock-Up 1: Claude Desktop MCP View}{Mock-up M1}{mockup-m1.pdf}{Key Elements (M1)}{%
  \item \textbf{Marker (1):} Active \texttt{persyst} local \texttt{stdio} MCP badge exposing 21 tools with zero cloud egress.
  \item \textbf{Marker (2):} Auto-save persists React~19 migration and supersedes stale Vue~3 memory (\texttt{\#101}).
  \item \textbf{Marker (3):} Fresh chat auto-recall ranks active facts via RRF and excludes closed rows.
  \item \textbf{Marker (4):} Grounded reply backed by AES-256 encryption and verified Ed25519 attestation (FR-01--FR-09).
}

% Slide 26: Mock-Up 2
\diagramslide{Mock-Up 2: Lineage \& Audit Inspector}{Mock-up M2}{mockup-m2.pdf}{Key Elements (M2)}{%
  \item \textbf{Marker (1):} \texttt{status} displays SHA-256 workspace ID, AES-256 state, and active vs.\ archived counts.
  \item \textbf{Marker (2):} \texttt{get\_memory\_history} traces full supersession chains (\texttt{\#101} closed by \texttt{\#204}).
  \item \textbf{Marker (3):} \texttt{get\_memories\_as\_of} rebuilds exact historical state as of \texttt{2026-11-01}.
  \item \textbf{Marker (4):} \texttt{verify\_attestation} confirms Ed25519 signature and SHA-256 chain (FR-04, FR-08, FR-10).
}

% Slide 27: Mock-Up 3
\diagramslide{Mock-Up 3: Diagnostics \& Evaluation CLI}{Mock-up M3}{mockup-m3.pdf}{Key Elements (M3)}{%
  \item \textbf{Marker (1):} \texttt{doctor} \& smoke tests verify Node runtime, SQLite WAL, AES-256, and 18/18 secret redaction.
  \item \textbf{Marker (2):} Evaluation harness pins 400 Express.js commits with 50 queries and a 30/70 dev/test split.
  \item \textbf{Marker (3):} Compares BM25-only, \texttt{sqlite-vec} only, and Hybrid RRF across Recall@5, MRR@5, leakage, and latency.
  \item \textbf{Related FRs:} FR-05, FR-06, FR-07, FR-11, FR-12.
}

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
      \cuicard{6.45cm}{Express.js 400-Commit Corpus \& Ground Truth}{%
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
      \cuicard{6.45cm}{3-Mode Retrieval Ablation \& Detector Tuning}{%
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
      \cuicard{6.45cm}{Integration \& Performance Profiling}{%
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
      \cuiredcard{6.45cm}{60\% Defense Deliverables}{%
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

% Slide 32: Gantt Chart (Full-Width)
\begin{frame}{Gantt Chart}{Appendices}
  \centering
  \includegraphics[width=0.98\textwidth,height=0.73\textheight,keepaspectratio]{gantt.pdf}
\end{frame}

% Slide 33: System Architecture Diagram
\diagramslide{System Architecture Diagram}{Architecture}{arch-conceptual.pdf}{Architecture Highlights}{%
  \item \textbf{Zero-egress boundary:} Runs locally as a Node.js MCP \texttt{stdio} server with no cloud dependencies.
  \item \textbf{Write governance (M1+M3):} Enforces 18-rule secret scrubbing, MiniLM vectors, and Stage-1/2 supersession.
  \item \textbf{Hybrid read (M2):} Fuses FTS5 Porter BM25 and \texttt{sqlite-vec} KNN via RRF ($k=60$) with bi-temporal filtering.
  \item \textbf{Single-file SQLCipher:} All 6 relational, virtual, and Ed25519 audit tables live inside one AES-256 WAL file.
}

% ==============================================================================
% SLIDE 34: THANK YOU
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
      {\scriptsize\color{cuiBorder} Supervisor: Dr.~Farman Ullah \quad|\quad Department of Computer Science, CUI Abbottabad}%
    };
  \end{tikzpicture}
\end{frame}

\end{document}
"""


def build_beamer():
    if os.path.exists(BEAMER_DIR):
        shutil.rmtree(BEAMER_DIR)
    os.makedirs(os.path.join(BEAMER_DIR, 'figures'), exist_ok=True)

    # Copy official COMSATS logo directly from workspace
    shutil.copy2(LOGO_SRC, os.path.join(BEAMER_DIR, 'figures', 'comsats-logo.jpg'))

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
        if img.startswith('#'):
            continue
        assert os.path.exists(os.path.join(BEAMER_DIR, 'figures', img)), f'Missing Beamer image: {img}'
    for m in re.finditer(r'\\diagramslide\{[^}]*\}\{[^}]*\}\{([^}]+)\}', BEAMER_TEX):
        img = m.group(1)
        assert os.path.exists(os.path.join(BEAMER_DIR, 'figures', img)), f'Missing Beamer diagram slide image: {img}'

    with open(os.path.join(BEAMER_DIR, 'main.tex'), 'w', encoding='utf-8') as f:
        f.write(BEAMER_TEX.lstrip('\n'))

    zip_path = os.path.join(BASE_DIR, 'COMSATS_Persyst_30Percent_Presentation_Overleaf.zip')
    with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED) as zf:
        for root, _, files in os.walk(BEAMER_DIR):
            for file in sorted(files):
                full = os.path.join(root, file)
                arc = os.path.relpath(full, BEAMER_DIR)
                zf.write(full, arc)

    print(f'[OK] Built best-in-class COMSATS 30% Beamer presentation & ZIP: {zip_path}')


if __name__ == '__main__':
    build_beamer()
