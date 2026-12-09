#!/usr/bin/env python3
"""
Builds the official COMSATS Overleaf LaTeX Project + ZIP for Persyst
strictly adhering to COMSATS_FYP_Report_Template.zip (styles/comsats-fyp.cls untouched)
and every rule in the 30-item Guidelines for Thesis Formatting checklist.
"""

import os
import shutil
import zipfile

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
FIG_DIR = os.path.join(BASE_DIR, 'figures')
OVERLEAF_DIR = os.path.join(BASE_DIR, 'overleaf-report')
TEMPLATE_ZIP = '/home/zayn/.gemini/antigravity/brain/dbd06830-29cb-4201-bca5-5a59519f185e/.user_uploaded/media_1796202041329_17a74fed.zip'

MAIN_30_TEX = r"""\documentclass{styles/comsats-fyp}
\input{styles/preamble}
\input{metadata/metadata}
\begin{document}

% ==========================================
% FRONT MATTER
% ==========================================
\input{sections/frontmatter}

% ==========================================
% MAIN CONTENT -- 30% EVALUATION (Chapters 1--3 + References)
% ==========================================
\mainmatter

\input{sections/chapter1}   % Chapter 1: Introduction and Problem Definition
\input{sections/chapter2}   % Chapter 2: Requirement Analysis (SRS)
\input{sections/chapter3}   % Chapter 3: Design and Architecture (SDD)

% Chapters 4--6 & 8 are reserved for 60% and 100% Defense milestones:
% \input{sections/chapter4}   % Implementation
% \input{sections/chapter5}   % Testing and Evaluation
% \input{sections/chapter6}   % Conclusion and Future Work

\input{sections/chapter7}   % References (IEEE BibTeX)
% \input{sections/chapter8}   % Plagiarism Report (attached at 100% submission)

% ==========================================
% FORMATTING CHECKLIST (must be the last page)
% ==========================================
\thesischecklist

\end{document}
"""

METADATA_TEX = r"""%% =====================================================================
%%  PROJECT & GROUP METADATA -- Persyst (COMSATS University Islamabad)
%% =====================================================================

\projecttitle{Persyst: A Local-First Bi-Temporal Memory Engine with Hybrid Lexical-Semantic Retrieval for Autonomous AI Agents}
\degree{Bachelor of Science in Computer Science}
\degreeshort{BS (CS)}
\session{2023--2027}

\addstudent{M. Zain-ul-Abideen Asghar}{CIIT/FA23-BCS-092/ATD}
\addstudent{Muhammad Rayan}{CIIT/FA23-BCS-078/ATD}
\addstudent{Rehmatullah}{CIIT/FA23-BCS-101/ATD}

\supervisor{Dr. Farman Ullah}
\cosupervisor{}
"""

PREAMBLE_TEX = r"""%% =====================================================================
%%  PREAMBLE -- extra packages
%%  The department formatting (fonts, spacing, headings, captions,
%%  page numbering, checklist) is in styles/comsats-fyp.cls -- do NOT edit it.
%% =====================================================================
%% The document class is loaded in main.tex.

%% Compatibility fix for TeX Live 2025/2026 tocloft + \underline headings
%% while preserving exact COMSATS 14pt bold underlined ALL CAPS titles [C27].
\renewcommand\cfttoctitlefont{\hfill\fontsize{14}{17}\selectfont\bfseries}
\renewcommand\cftloftitlefont{\hfill\fontsize{14}{17}\selectfont\bfseries}
\renewcommand\cftlottitlefont{\hfill\fontsize{14}{17}\selectfont\bfseries}
\renewcommand\contentsname{\underline{TABLE OF CONTENTS}}
\renewcommand\listfigurename{\underline{LIST OF FIGURES}}
\renewcommand\listtablename{\underline{LIST OF TABLES}}

%% Hide all grey departmental guideline boxes for clean submission output.
\hideguidelines
"""

FRONTMATTER_TEX = r"""%% =====================================================================
%%  FRONT MATTER -- title pages, declaration, approval, executive summary,
%%  abstract, acknowledgement, abbreviations, table of contents and lists.
%% =====================================================================
\maketitle
\frontmatter

%% ---------------- Declaration ----------------
\frontpage{Declaration}

We hereby declare that this software, neither whole nor as a part has been
copied out from any source. It is further declared that we have developed this
software and accompanied report entirely on the basis of our personal efforts.
If any part of this project is proved to be copied out from any source or found
to be reproduction of some other, we will stand by the consequences. No portion
of the work presented has been submitted of any application for any other
degree or qualification of this or any other university or institute of
learning.

\vspace{1cm}
\studentsignatures

%% ---------------- Certificate of Approval ----------------
\frontpage{Certificate of Approval}

It is to certify that the final year project of \thedegreeshort{}
``\theprojecttitle'' was developed by \studentnames{} under the supervision of
``\MakeUppercase{\thesupervisor}''%
\ifdefempty{\thecosupervisor}{}{ and co-supervisor ``\MakeUppercase{\thecosupervisor}''}
and that in their opinion; it is fully adequate, in scope and quality for the
degree of \thedegree.

\vspace{2cm}
\begin{center}
\rule{6cm}{0.4pt}\\ \textbf{Supervisor}\\[2.2cm]
\rule{6cm}{0.4pt}\\ \textbf{External Examiner}\\[2.2cm]
\rule{6cm}{0.4pt}\\ \textbf{Head of Department}\\ \textbf{(Department of Computer Science)}
\end{center}

%% ---------------- Executive Summary ----------------
\frontpage{Executive Summary}

Autonomous artificial intelligence coding assistants such as Claude Desktop, Claude Code, Cursor, Windsurf, and Antigravity have become integral to modern software engineering workflows, yet their underlying language-model sessions remain fundamentally stateless. Because project knowledge does not persist reliably across sessions, developers repeatedly supply architectural conventions, framework decisions, and repository constraints in every new prompt, incurring substantial token consumption, context drift, and wasted engineering time.

Existing memory extensions and static instruction files suffer from three recurring weaknesses. Manual rule files are editor-specific, unindexed, and injected verbatim without ranking, while external cloud memory services transmit confidential repository context to third-party servers and invoke additional language-model calls on the write path. Furthermore, purely dense vector stores blur exact software identifiers such as \texttt{getUserById} versus \texttt{getUserByEmail}, and naive append-only or overwrite-based databases either leak retired decisions alongside active ones or destroy historical audit trails.

This Final Year Project presents Persyst, a local-first, bi-temporal memory engine exposed to any compatible coding assistant through the open Model Context Protocol (MCP) over standard input/output (\texttt{stdio}). Persyst runs entirely on the developer's workstation with zero runtime cloud egress, persisting durable conversation insights, local embeddings, provenance metadata, contradiction lineages, and signed retrieval evidence inside a single AES-256 encrypted SQLite database operating in Write-Ahead Logging (WAL) mode.

The complete system architecture comprises four integrated modules: bi-temporal encrypted storage with credential redaction and Ed25519 hash-chained audit logging (Module~1), hybrid lexical-semantic retrieval combining SQLite FTS5 BM25 and 384-dimensional on-device \texttt{all-MiniLM-L6-v2} vectors via Reciprocal Rank Fusion with $k = 60$ (Module~2), deterministic two-stage rule-based contradiction detection that closes superseded \texttt{valid\_until} intervals non-destructively (Module~3), and an MCP \texttt{stdio} interface paired with a reproducible Express.js Git-history evaluation suite (Module~4).

By uniting exact lexical matching, semantic paraphrase recall, explicit temporal validity, and verifiable cryptographic provenance on commodity laptop CPU hardware, Persyst reduces redundant prompt overhead, prevents stale-fact code generation, preserves full point-in-time historical reconstructability, and keeps sensitive software engineering knowledge strictly private on the local machine.

%% ---------------- Abstract ----------------
\frontpage{Abstract}

Autonomous AI coding assistants require persistent, private, and temporally consistent project memory across multi-session software development workflows. Existing developer workflows rely either on unindexed static markdown instruction files tied to a single editor or on cloud-hosted agent-memory frameworks that invoke additional language-model calls on every write. Purely dense vector memory stores further degrade accuracy on exact code identifiers and version constants, while naive update strategies leak outdated architectural decisions or erase historical lineage. Consequently, developers lack an embedded, tool-agnostic memory engine capable of reconciling evolving repository facts without cloud exposure or non-deterministic write-path overhead. This project designs, implements, and evaluates Persyst, a local-first bi-temporal memory server accessible to Claude Desktop, Cursor, VS Code, Claude Code, and Antigravity over JSON-RPC \texttt{stdio} via the Model Context Protocol. First, Persyst encrypts workspace-isolated SQLite databases with AES-256, redacts credentials prior to persistence, and records Ed25519-signed, SHA-256 hash-chained retrieval attestations. Second, it fuses SQLite FTS5 Porter-stemmed BM25 ranking with local 384-dimensional \texttt{all-MiniLM-L6-v2} \texttt{sqlite-vec} search through Reciprocal Rank Fusion ($k = 60$) and bi-temporal validity filtering supporting both current-state and point-in-time (\texttt{as\_of}) reconstruction. Third, it applies a deterministic two-stage contradiction detector using cosine neighbourhood search and polarity, antonym, and slot-substitution rules to close superseded \texttt{valid\_until} intervals non-destructively, validated through automated functional tests, live Claude Desktop integration, and a reproducible 400-commit Express.js benchmark. Ultimately, Persyst equips engineering teams with auditable, offline, low-latency agent memory that eliminates repetitive context re-prompting and stale code synthesis.

%% ---------------- Acknowledgement ----------------
\frontpage{Acknowledgement}

All praise is to Almighty Allah who bestowed upon us a minute portion of His
boundless knowledge by virtue of which we were able to accomplish this
challenging task.

We are greatly indebted to our project supervisor ``\thesupervisor''%
\ifdefempty{\thecosupervisor}{}{ and our co-supervisor ``\thecosupervisor''}.
Without their personal supervision, advice and valuable guidance, completion of
this project would have been doubtful. We are deeply indebted to them for their
encouragement and continual help during this work.

We are also thankful to our parents and family who have been a constant source
of encouragement for us and brought us the values of honesty and hard work.

\vspace{1cm}
\studentsignatures

%% ---------------- Abbreviations ----------------
\frontpage{Abbreviations}

%% Entries listed in strict alphabetical order; only abbreviations used in this report.
\begin{center}
\begin{tabular}{|p{3cm}|p{10cm}|}
\hline
\textbf{ACID}     & Atomicity, Consistency, Isolation, Durability \\ \hline
\textbf{AES}      & Advanced Encryption Standard \\ \hline
\textbf{AI}       & Artificial Intelligence \\ \hline
\textbf{API}      & Application Programming Interface \\ \hline
\textbf{BM25}     & Best Matching 25 Probabilistic Ranking Function \\ \hline
\textbf{CLI}      & Command-Line Interface \\ \hline
\textbf{CPU}      & Central Processing Unit \\ \hline
\textbf{Ed25519}  & Edwards-Curve Digital Signature Algorithm (Curve25519) \\ \hline
\textbf{ERD}      & Entity--Relationship Diagram \\ \hline
\textbf{FR}       & Functional Requirement \\ \hline
\textbf{FTS5}     & SQLite Full-Text Search Version 5 \\ \hline
\textbf{FYP}      & Final Year Project \\ \hline
\textbf{IDE}      & Integrated Development Environment \\ \hline
\textbf{JSON-RPC} & JavaScript Object Notation Remote Procedure Call \\ \hline
\textbf{KNN}      & $k$-Nearest Neighbours \\ \hline
\textbf{LLM}      & Large Language Model \\ \hline
\textbf{MCP}      & Model Context Protocol \\ \hline
\textbf{MRR}      & Mean Reciprocal Rank \\ \hline
\textbf{MVP}      & Minimum Viable Product \\ \hline
\textbf{NFR}      & Non-Functional Requirement \\ \hline
\textbf{ONNX}     & Open Neural Network Exchange \\ \hline
\textbf{PII}      & Personally Identifiable Information \\ \hline
\textbf{RRF}      & Reciprocal Rank Fusion \\ \hline
\textbf{SDD}      & Software Design Description \\ \hline
\textbf{SDK}      & Software Development Kit \\ \hline
\textbf{SQL}      & Structured Query Language \\ \hline
\textbf{SRS}      & Software Requirements Specification \\ \hline
\textbf{SSD}      & System Sequence Diagram \\ \hline
\textbf{UML}      & Unified Modeling Language \\ \hline
\textbf{WAL}      & Write-Ahead Logging \\ \hline
\end{tabular}
\end{center}

%% ---------------- Table of contents and lists (automatic) ----------------
\clearpage
\tableofcontents
\clearpage
\listoffigures
\clearpage
\listoftables
"""

CHAPTER1_TEX = r"""\chapter{Introduction and Problem Definition}\label{ch:intro}

This chapter provides the overview of the Persyst Final Year Project and defines the domain background, precise problem statement, current system limitations, proposed solution, measurable objectives, project scope, modular decomposition, deliverables, literature review, technology selection, software lifecycle methodology, and relevance to computer science coursework.

\section{Overview of the Project}\label{sec:overview}

Persyst is a local-first, bi-temporal project memory engine and Model Context Protocol (MCP) server built for autonomous AI coding assistants and conversational engineering environments such as Claude Desktop, Claude Code, Cursor, VS Code, and Antigravity \cite{anthropic2025mcp}. Rather than operating as a hosted cloud portal or standalone graphical web application, Persyst runs directly on the developer's workstation as lightweight local infrastructure. Whenever a developer or AI assistant establishes an architectural decision, framework migration, API constraint, or coding rule during a session, Persyst scans the statement for credentials, generates a 384-dimensional neural embedding locally on CPU, evaluates whether the statement supersedes an earlier memory, and stores it inside an AES-256 encrypted SQLite database isolated to the active workspace. In future chat sessions, Persyst retrieves ranked, currently valid project memories and injects them back into the assistant's working context.

The 30\% evaluation report is organized into three core technical chapters followed by IEEE references, in accordance with departmental SRS/SDD milestone guidelines \cite{pressman2020,sommerville2016}. \chapref{ch:intro} establishes the problem definition, objectives, scope, modules, related work, technology stack, and project schedule. \chapref{ch:req} presents the Software Requirements Specification (SRS), including user classes, UML use cases, mockup-based requirement derivation, functional and non-functional requirements, detailed use cases, and analysis-level system sequence modelling. \chapref{ch:design} presents the Software Design Description (SDD), covering conceptual and layered architectures, package, component, and deployment diagrams, class design, relational data modelling, data dictionary, activity workflows, formal retrieval and temporal equations, design sequence interactions, and object state machines. Implementation, testing, conclusion, and plagiarism chapters will be appended at the 60\% and 100\% defense milestones.

\section{Vision Statement}

The long-term purpose and engineering value of Persyst are captured in the following product vision statement structured according to Wiegers and Beatty \cite{wiegers2013}.

\textbf{For} software developers and privacy-conscious engineering teams using AI coding assistants \textbf{who} lose prompt tokens, engineering time, and code accuracy re-explaining evolving project decisions across stateless sessions, \textbf{the} Persyst Engine \textbf{is} a local-first, MCP-compatible bi-temporal memory subsystem \textbf{that} persists conversation insights locally, fuses exact BM25 keyword matching with dense semantic vectors through Reciprocal Rank Fusion, and retires superseded facts non-destructively without losing history. \textbf{Unlike} cloud-hosted vector memory services or single-editor static markdown rule files, \textbf{our product} executes entirely offline inside an encrypted single-file SQLite database across any MCP host client while providing point-in-time historical queries and Ed25519-verifiable retrieval evidence.

\section{Project Background}

Large language models (LLMs) have transformed daily software development by assisting with feature implementation, refactoring, debugging, and documentation. To standardize how assistants invoke external tools without writing proprietary integrations for every editor, the ecosystem has adopted the Model Context Protocol (MCP) \cite{anthropic2025mcp}, an open JSON-RPC 2.0 specification communicating over standard input and output (\texttt{stdio}). Despite standardized tool invocation, individual LLM chat sessions remain inherently stateless: once a conversation closes or its context window fills, accumulated architectural reasoning disappears unless persisted externally.

Software repositories also change continuously over their lifecycle. Libraries are upgraded, API rate limits are tuned, and frontend frameworks migrate from one generation to the next. Managing evolving technical knowledge therefore requires principles from bi-temporal database theory \cite{snodgrass1999temporal}, in which \emph{valid time} (\texttt{valid\_from} and \texttt{valid\_until}, denoting when a fact was true in the project) is tracked separately from \emph{transaction time} (\texttt{assertion\_time}, denoting when the database recorded the fact). Separating these two temporal dimensions allows a memory engine to serve strictly current facts by default while preserving complete auditability for past dates.

\section{Problem Statement}

Autonomous AI coding agents currently lack a durable, lexically precise, temporally consistent, and privacy-preserving project memory across sessions. This deficiency creates four concrete engineering problems in real software teams. First, stateless sessions impose recurring prompt overhead: developers repeatedly copy conventions, endpoint constraints, and architecture summaries into every new conversation, wasting thousands of tokens and increasing latency. Second, naive memory storage causes temporal inconsistency and stale-fact leakage: append-only vector stores return obsolete facts alongside newer replacements (for example, returning both ``Frontend uses Vue 3'' and ``Frontend migrated to React 19''), whereas destructive overwrites erase historical auditability \cite{packer2023memgpt,chhikara2025mem0}. Third, purely dense semantic search exhibits lexical blindness on software artifacts because neural sentence embeddings \cite{reimers2019sbert} compress exact camelCase identifiers, error codes, and numeric thresholds into smooth vectors that often confuse distinct symbols such as \texttt{getUserById} and \texttt{getUserByEmail}. Fourth, hosted memory services transmit confidential source context to remote servers and risk persisting accidentally pasted credentials or API keys.

\section{Current System}

In current software development practice, teams rely primarily on two categories of memory workarounds. The first category consists of static editor instruction files such as \texttt{.cursorrules} or \texttt{CLAUDE.md} \cite{anthropic2026claudemem}. Although simple to author, these files are tied to specific vendors, are not ranked against the current query, grow unwieldy over time, and require manual pruning whenever a project decision changes. The second category consists of external agent-memory platforms such as MemGPT/Letta \cite{packer2023memgpt}, Mem0 \cite{chhikara2025mem0}, and Zep/Graphiti \cite{rasmussen2025zep}. While these platforms automate retrieval, they typically depend on extra LLM API calls during memory ingestion to summarize, merge, or overwrite facts, introducing runtime network egress, per-write API cost, non-deterministic mutation, or external graph-database server administration.

\section{Problem Solution}

Persyst solves all four problems through an embedded, zero-egress Node.js MCP server backed by a single AES-256 encrypted SQLite database per repository workspace. On the write path, insights captured from conversations (\texttt{save\_conversation\_insights} or \texttt{add\_memory}) or repository history (\texttt{ingest\_git\_commits}) pass through a deterministic credential redactor, are vectorized locally on CPU using \texttt{all-MiniLM-L6-v2} (384 dimensions) \cite{wang2020minilm}, and are compared against the top-20 nearest active memories by a two-stage deterministic contradiction detector. When a superseding decision is identified, Persyst closes the superseded memory's \texttt{valid\_until} timestamp and records the relationship in a \texttt{contradictions} table without deleting historical data. On the read path, Persyst executes SQLite FTS5 Porter-stemmed BM25 ranking \cite{robertson2009bm25,sqlitefts5} and \texttt{sqlite-vec} $k$-nearest-neighbour search \cite{garcia2024sqlitevec} independently, merges both lists via Reciprocal Rank Fusion ($k = 60$) \cite{cormack2009rrf}, filters records by current-state or point-in-time (\texttt{as\_of}) validity, and signs every retrieval with Ed25519 \cite{rfc8032} inside a SHA-256 hash chain.

\section{Objectives of the Proposed System}

The engineering and experimental objectives of Persyst are defined as four specific, measurable targets below.

\textbf{OB-1:} Implement a local, workspace-isolated, AES-256 encrypted SQLite memory store with a bi-temporal schema (\texttt{valid\_from}, \texttt{valid\_until}, \texttt{assertion\_time}), pre-write credential redaction achieving 100\% scrubbing across 18 secret patterns, and point-in-time (\texttt{get\_memories\_as\_of}) state reconstruction verified by automated tests.\\
\textbf{OB-2:} Implement a hybrid lexical-semantic retrieval pipeline combining SQLite FTS5 BM25 (Porter stemmer) and \texttt{sqlite-vec} 384-dimensional CPU embeddings fused via Reciprocal Rank Fusion ($k = 60$), evaluated via Recall@$k$ and MRR@$k$ ($k \in \{1, 3, 5\}$) against BM25-only and vector-only baselines.\\
\textbf{OB-3:} Implement a deterministic two-stage rule-based contradiction and supersession detector that closes outdated validity intervals non-destructively while leaving complementary elaborations active, evaluated via Precision, Recall, and F1-score on human-verified pairs.\\
\textbf{OB-4:} Expose the complete memory engine over MCP \texttt{stdio} with automated setup for Claude Desktop and IDE coding assistants, and construct a reproducible evaluation suite over 400 real Express.js commits and 50 human-verified queries \cite{expressjsrepo}.

\section{Scope}

The scope of Persyst encompasses the requirements specification, architectural design, local implementation, MCP client integration, and empirical evaluation of a local-first bi-temporal memory engine for AI coding assistants operating on Linux, macOS, and Windows laptop CPU hardware. In-scope functionality includes a JSON-RPC 2.0 MCP \texttt{stdio} server exposing memory creation, proactive conversational insight extraction, hybrid Reciprocal Rank Fusion search, point-in-time historical reconstruction, version lineage inspection, Git commit ingestion, and cryptographic attestation verification. The storage subsystem provides canonical repository-root SHA-256 workspace isolation, transparent AES-256 encryption at rest through SQLCipher, SQLite FTS5 Porter-stemmed lexical indexing, and \texttt{sqlite-vec} 384-dimensional vector indexing backed by local \texttt{all-MiniLM-L6-v2} ONNX inference with an offline deterministic fallback. Temporal governance covers pre-persistence credential redaction, two-stage deterministic supersession detection (cosine neighbourhood pre-filtering followed by polarity, antonym, and slot/version substitution rules), non-destructive interval closure, and an Ed25519-signed, SHA-256 hash-chained retrieval ledger. Client ergonomics include one-command CLI configuration for Claude Desktop, VS Code, Cursor, Claude Code, and Antigravity alongside workspace privacy export and confirmation-gated purge commands. Empirical evaluation is scoped to a reproducible extraction pipeline over the public \texttt{expressjs/express} Git repository targeting 400 non-merge commits, 50 double-verified queries split evenly between lexical identifier queries and semantic paraphrases, and verified supersession pairs evaluated across BM25-only, vector-only, and hybrid RRF modes. Explicitly excluded from project scope are cloud hosting or multi-tenant synchronisation servers, training or fine-tuning neural language or embedding models, multi-hop knowledge-graph entity traversal and multi-agent reputation scoring (deferred to post-FYP work), standalone graphical web dashboards, formal legal compliance certifications (such as SOC~2 or EU AI Act audits), and employee productivity monitoring.

\subsection{Limitations/Constraints}

The operational boundaries and technical constraints governing Persyst are documented below.

\textbf{LI-1:} All embedding inference, hybrid retrieval, and contradiction checks must run on commodity laptop CPU hardware without a discrete GPU and stay within a target resident memory footprint below 300~MB RAM.\\
\textbf{LI-2:} Deterministic rule-based contradiction detection targets structured technical statements containing polarity flips, antonym pairs, or mutually exclusive slot/version changes in English; subtle pragmatic contradictions lacking lexical cues may not trigger automatic supersession and will be quantified honestly in error analysis.\\
\textbf{LI-3:} Primary empirical benchmarking is constrained to 400 commits and 50 human-verified queries from a single open-source repository (\texttt{expressjs/express}) so that every ground-truth relevance and supersession label is double-checked manually by at least two team members within the two-semester FYP schedule.\\
\textbf{LI-4:} Live assistant integration requires an MCP-compatible host application supporting local \texttt{stdio} transport (such as Claude Desktop, Cursor, VS Code, Claude Code, or Antigravity).

\section{Modules}

Persyst is decomposed into four cohesive modules aligned with the approved project proposal and evaluated incrementally across the 30\%, 60\%, and 100\% milestones.

\textbf{Module 1: Bi-Temporal Encrypted Storage and Cryptographic Audit Layer}\\
FE-1.1: Canonical workspace-root SHA-256 hashing and AES-256 encrypted SQLite WAL database management.\\
FE-1.2: Bi-temporal table schema (\texttt{valid\_from}, \texttt{valid\_until}, \texttt{assertion\_time}) with \texttt{provenance} and \texttt{contradictions} lineage tables.\\
FE-1.3: Pre-write credential and PII redaction scanner covering 18 common secret patterns.\\
FE-1.4: Ed25519-signed, SHA-256 hash-chained retrieval attestation generation and chain integrity verification.\\[4pt]
\textbf{Module 2: Hybrid Lexical-Semantic Retrieval Pipeline}\\
FE-2.1: Sparse full-text indexing and probabilistic BM25 ranking via SQLite FTS5 with Porter stemming.\\
FE-2.2: On-device 384-dimensional \texttt{all-MiniLM-L6-v2} ONNX embedding generation and \texttt{sqlite-vec} KNN retrieval.\\
FE-2.3: Reciprocal Rank Fusion ($k = 60$) merging independent lexical and dense vector rankings.\\
FE-2.4: Post-fusion bi-temporal validity filtering for current-state (\texttt{valid\_until IS NULL}) and point-in-time (\texttt{as\_of}) queries.\\[4pt]
\textbf{Module 3: Two-Stage Rule-Based Contradiction Detection and Supersession}\\
FE-3.1: Stage-1 semantic neighbourhood candidate retrieval over active workspace memories.\\
FE-3.2: Stage-2 deterministic conflict evaluation (polarity flips, antonym pairs, mutually exclusive slot/version replacements, and an elaboration subset guard).\\
FE-3.3: Non-destructive validity interval closure (\texttt{valid\_until} hand-off) and lineage logging in \texttt{contradictions}.\\[4pt]
\textbf{Module 4: MCP Stdio Interface, Client Setup, and Reproducible Evaluation Suite}\\
FE-4.1: JSON-RPC 2.0 MCP \texttt{stdio} server with initialization instructions enabling proactive recall and conversation-insight capture.\\
FE-4.2: Automated CLI setup and diagnostics (\texttt{init}, \texttt{doctor}, \texttt{status}, \texttt{privacy-export}, \texttt{purge-workspace}) for Claude Desktop and MCP IDEs.\\
FE-4.3: Deterministic Express.js 400-commit dataset builder and single-command 3-mode ablation benchmark runner.

\section{Deliverables and Development Requirements}

The project delivers four verifiable engineering artifacts built on open-source local-first tooling. Deliverable~D1 is the installable Node.js MCP server package (\texttt{persyst}/\texttt{scopekeep}) with automated Claude Desktop and IDE configuration. Deliverable~D2 is the curated Express.js evaluation dataset comprising 400 non-merge commits, 50 double-verified lexical and semantic queries, verified supersession pairs, and annotation guidelines. Deliverable~D3 is the single-command benchmark harness outputting Recall@$k$, MRR@$k$, stale-fact leakage, contradiction detector Precision/Recall/F1, and CPU latency profiles. Deliverable~D4 is the complete SRS, SDD, UML diagram suite, live Claude Desktop demonstration, and final COMSATS thesis report.

Development and execution require Node.js v20.19 or newer, \texttt{better-sqlite3-multiple-ciphers} v12.11+ (SQLite 3 with SQLCipher and FTS5), \texttt{sqlite-vec} v0.1.9, \texttt{@huggingface/transformers} v4.2+ for local ONNX inference, Git CLI, and a standard desktop or laptop workstation with an Intel Core i5/i7 or equivalent x86\_64/ARM64 CPU, 8~GB RAM, and at least 1~GB of local disk space (no GPU required).

\section{Related System Analysis/Literature Review}

This section situates Persyst within current research on agent memory, hybrid information retrieval, and temporal databases, and compares existing tools against the proposed architecture.

\subsection{Literature Review}\label{sec:litreview}

Research on persistent memory for autonomous LLM agents has grown rapidly alongside multi-step coding workflows. Packer et al.~\cite{packer2023memgpt} introduced MemGPT (evolved into Letta), modelling agent memory after operating-system virtual memory paging where the LLM invokes tools to move records between active prompt context and archival storage; however, paging decisions consume additional LLM inference tokens and the store does not model explicit bi-temporal validity intervals. Chhikara et al.~\cite{chhikara2025mem0} presented Mem0, which relies on an LLM extractor to add, update, or delete candidate memories inside vector and graph stores; delegating mutation to an LLM on every write incurs API latency, cloud exposure, and destructive overwrites that erase earlier architectural states. Rasmussen et al.~\cite{rasmussen2025zep} advanced temporal agent memory in Zep (Graphiti) by introducing bi-temporal knowledge graphs, yet Zep relies on external graph-database servers and cloud LLM calls for entity and edge extraction, creating deployment and privacy barriers for local developer workstations.

In parallel, information retrieval research establishes why single-modality search underperforms on software artifacts. Robertson and Zaragoza~\cite{robertson2009bm25} formalized BM25 probabilistic lexical ranking, which excels on exact rare terms such as camelCase function names and port numbers, whereas Reimers and Gurevych~\cite{reimers2019sbert} and Wang et al.~\cite{wang2020minilm} showed that compact distilled sentence transformers such as \texttt{MiniLM} capture semantic paraphrases efficiently on CPU. Cormack et al.~\cite{cormack2009rrf} proved that Reciprocal Rank Fusion merges heterogeneous rankers robustly without score calibration. Uniting Snodgrass's bi-temporal relational semantics~\cite{snodgrass1999temporal}, RRF hybrid retrieval over embedded SQLite~\cite{sqlitefts5,garcia2024sqlitevec}, deterministic rule-based supersession, and RFC~8032 Ed25519 retrieval attestation~\cite{rfc8032} behind MCP \texttt{stdio}~\cite{anthropic2025mcp} directly closes the gap left by existing systems.

\subsection{Related System Analysis}

Four representative existing systems were analysed to establish concrete design gaps addressed by Persyst.

\textbf{MemGPT / Letta}~\cite{packer2023memgpt} manages long-running agent context by letting the language model page blocks between main context and archival storage. Although effective for conversational continuity, its write path consumes extra LLM calls and lacks explicit \texttt{valid\_from}/\texttt{valid\_until} interval columns for point-in-time queries.

\textbf{Zep / Graphiti}~\cite{rasmussen2025zep} models evolving facts with bi-temporal edges over a knowledge graph. However, it requires running a separate graph database server and invoking an LLM during ingestion to extract entities and resolve updates, preventing zero-egress single-file laptop operation.

\textbf{Mem0}~\cite{chhikara2025mem0} provides cloud and hybrid memory APIs that summarize conversations into compact facts. Because an LLM decides whether to overwrite or delete older records on each write, historical audit lineage can be lost and confidential repository statements leave the workstation.

\textbf{Editor Auto-Memory and Markdown Rules}~\cite{anthropic2026claudemem} store project conventions inside plain files such as \texttt{CLAUDE.md} or \texttt{.cursorrules}. These notes are tied to a single vendor client, lack hybrid BM25-plus-vector ranking, and do not automatically close superseded decisions or verify retrieval integrity.

\tabref{tab:related} summarizes these four systems alongside how Persyst resolves each limitation.

\begin{table}[H]
  \centering
  \caption{Related system analysis with proposed project solution}
  \label{tab:related}
  \begin{tabular}{|L{3.2cm}|L{5.2cm}|L{5.4cm}|}
    \hline
    \textbf{Application name} & \textbf{Weakness} & \textbf{Proposed project solution} \\ \hline
    MemGPT / Letta \cite{packer2023memgpt} & Consumes extra LLM calls to manage memory pages and lacks explicit bi-temporal intervals. & Deterministic zero-LLM write path with explicit \texttt{valid\_from} and \texttt{valid\_until} timestamps in SQLite. \\ \hline
    Zep / Graphiti \cite{rasmussen2025zep} & Requires external graph-database infrastructure and LLM extraction calls on every write. & Single-file embedded SQLite and \texttt{sqlite-vec} with local rule-based supersession detection. \\ \hline
    Mem0 \cite{chhikara2025mem0} & Model-driven updates can overwrite earlier facts and depend on external cloud APIs. & Non-destructive interval closure preserving full history with 100\% offline CPU execution. \\ \hline
    Editor Auto-Notes \cite{anthropic2026claudemem} & Locked to a single vendor tool; unranked flat files lack hybrid search and time travel. & Tool-agnostic MCP \texttt{stdio} server with BM25 + vector RRF search and \texttt{as\_of} queries. \\ \hline
  \end{tabular}
\end{table}

\section{Tools and Technologies}

Persyst relies on mature, local-first open-source libraries capable of running natively across operating systems without external database daemons or cloud APIs. \tabref{tab:tools-tech} lists each selected technology, its architectural purpose, and the rationale for choosing it.

\begin{table}[H]
  \centering
  \caption{Tools and technologies for proposed project}
  \label{tab:tools-tech}
  \small
  \begin{tabular}{|L{4.1cm}|L{3.7cm}|L{5.9cm}|}
    \hline
    \textbf{Tool/Technology} & \textbf{Purpose} & \textbf{Rationale} \\ \hline
    Node.js (v20.19+ ESM) & MCP server runtime and CLI tooling & Native \texttt{node:test} runner, fast startup over \texttt{stdio}, and cross-platform package distribution. \\ \hline
    \texttt{@modelcontext\allowbreak protocol/sdk} & JSON-RPC 2.0 MCP \texttt{stdio} transport & Official protocol SDK compatible with Claude Desktop, Cursor, VS Code, and Antigravity \cite{anthropic2025mcp}. \\ \hline
    \texttt{better-sqlite3-\allowbreak multiple-\allowbreak ciphers} & Embedded relational store, FTS5, and WAL & Synchronous ACID transactions and transparent AES-256 encryption at rest in one file \cite{sqlitefts5}. \\ \hline
    \texttt{sqlite-vec} (v0.1.9) & Embedded KNN vector search index & Zero-dependency C extension storing 384-dim embeddings inside the same SQLite database \cite{garcia2024sqlitevec}. \\ \hline
    \texttt{all-MiniLM-\allowbreak L6-v2} (ONNX) & Local 384-dim semantic embeddings & Compact ($\sim$50~MB) distilled transformer executing on laptop CPU without GPU or cloud APIs \cite{wang2020minilm}. \\ \hline
    Node \texttt{crypto} (Ed25519 / SHA-256) & Tamper-evident retrieval audit log & RFC~8032 digital signatures and hash chaining with zero third-party dependencies \cite{rfc8032}. \\ \hline
  \end{tabular}
\end{table}

\section{Methodology and Software Lifecycle for This Project}

Persyst follows an \textbf{Object-Oriented Modular Development} approach paired with an \textbf{Iterative Prototyping and Experimental Evaluation} lifecycle \cite{pressman2020}. Engineering progresses through four structured iterations synchronized with COMSATS evaluation gates as illustrated in the project Gantt schedule (\figref{fig:gantt}): Iteration~1 (10\%--30\%) finalizes scope calibration, full SRS/SDD UML modelling, and the operational MCP MVP for Claude Desktop and IDE agents; Iteration~2 (30\%--60\%) constructs the pinned 400-commit Express.js dataset \cite{expressjsrepo}, double-verified 50-query ground truth, and 3-mode ablation runner; Iteration~3 (60\%) conducts development-split contradiction threshold calibration, stale-leakage measurement, CPU latency profiling, and failure analysis; and Iteration~4 (100\%) completes end-to-end IDE refactoring demonstrations, packaging, and final thesis verification.

\begin{figure}[H]
  \centering
  \includegraphics[width=0.94\textwidth,height=0.70\textheight,keepaspectratio]{gantt.pdf}
  \caption{Two-semester FYP schedule and milestone progress roadmap}
  \label{fig:gantt}
\end{figure}

\subsection{Rationale behind Selected Methodology}

Combining iterative prototyping with a strict experimental evaluation split is essential for Persyst because core engineering claims---such as hybrid RRF outperforming standalone BM25 and dense vector baselines on code history while maintaining zero stale-fact leakage---must be proved empirically rather than assumed. Separating a 30\% development split for detector tuning from a frozen 70\% test split prevents threshold overfitting while allowing rapid validation of MCP ergonomics with real coding assistants early in the project.

\section{Project Contribution}

Persyst makes three concrete engineering contributions over existing developer memory tools. First, it integrates AES-256 encrypted SQLite storage, FTS5 BM25 indexing, \texttt{sqlite-vec} KNN retrieval, bi-temporal interval tracking, and Ed25519 hash-chained retrieval attestation into a single offline MCP \texttt{stdio} server with zero LLM calls on the write path. Second, it introduces a deterministic two-stage contradiction and supersession detector with an explicit elaboration guard that distinguishes genuine architectural replacements from complementary details. Third, it establishes an open, double-verified temporal retrieval benchmark built from real Express.js Git commit history \cite{expressjsrepo} for reproducible comparison across BM25, dense vector, and hybrid RRF modes.

\section{Relevance to Course Modules}

The design and implementation of Persyst synthesize core concepts from four undergraduate computer science courses studied during the BS (CS) programme.
\begin{itemize}
  \item \textbf{Software Engineering:} Requirements elicitation, mockup-based SRS authoring, UML 2 behavioural and structural modelling, decision-table testing, and automated continuous integration.
  \item \textbf{Database Systems:} Relational normalization, Crow's Foot schema design, SQLite WAL ACID transactions, FTS5 inverted indexing, and Snodgrass bi-temporal database modelling.
  \item \textbf{Artificial Intelligence and Information Retrieval:} Distilled transformer sentence embeddings, BM25 probabilistic lexical ranking, $k$-nearest-neighbour search, and Reciprocal Rank Fusion.
  \item \textbf{Information Security:} AES-256 encryption at rest, regular-expression credential sanitization, canonical workspace isolation, Ed25519 digital signatures, and SHA-256 cryptographic hash chains.
\end{itemize}
"""

CHAPTER2_TEX = r"""\chapter{Requirement Analysis}\label{ch:req}

This chapter presents the Software Requirements Specification (SRS) of Persyst across 100\% of the planned four-module project scope. It specifies the user classes, UML use case diagram, mockup-based requirement identification technique, testable functional requirements with governing business rules, fully dressed use cases, analysis-level system sequence diagram, measurable non-functional requirements, and external interface specifications.

\section{User Classes and Characteristics}\label{sec:userclasses}

Persyst serves three distinct classes of interacting actors across daily development and empirical benchmarking workflows. \tabref{tab:userclasses} details the role, frequency of use, technical profile, and execution environment of each user class.

\begin{table}[H]
  \centering
  \caption{User classes and characteristics of Persyst}
  \label{tab:userclasses}
  \begin{tabular}{|L{3.4cm}|L{10.6cm}|}
    \hline
    \textbf{User class} & \textbf{Characteristics} \\ \hline
    AI Coding Agent (MCP Host Client) & Autonomous or conversational LLM client (Claude Desktop, Claude Code, Cursor, VS Code, or Antigravity) invoking Persyst tools over JSON-RPC 2.0 \texttt{stdio} multiple times per coding session to proactively store conversation insights and retrieve ranked project context. \\ \hline
    Software Developer & Technical end user working daily on local Git repositories across Linux, macOS, or Windows workstations. Configures Persyst once through CLI commands (\texttt{init}, \texttt{doctor}, \texttt{status}), interacts naturally inside the assistant, and occasionally audits memory lineage or exports workspace data. \\ \hline
    Empirical Evaluator / Researcher & FYP team member or academic examiner running deterministic Git corpus ingestion, executing the 3-mode ablation benchmark (BM25-only, vector-only, hybrid RRF), inspecting Recall@$k$/MRR@$k$/leakage logs, and verifying Ed25519 audit chains. \\ \hline
  \end{tabular}
\end{table}

\section{Use Case Diagram(s)}\label{sec:usecase}

\figref{fig:usecase} presents the UML 2 use case diagram of Persyst. Primary actors---the \emph{AI Coding Agent} and the \emph{Developer / Evaluator}---appear on the left of the system boundary, whereas the external \emph{Git Repository} secondary system actor appears on the right. Storing a memory (\texttt{UC-01}) mandatorily invokes pre-write credential redaction and local 384-dimensional embedding via \guillemotleft include\guillemotright{} relationships, and conditionally triggers non-destructive interval closure (\emph{Supersede Conflicting Memory}) via an \guillemotleft extend\guillemotright{} arrow pointing from the extending use case to the base use case. Conversational insight capture (\texttt{UC-02}) includes \texttt{UC-01}, while hybrid RRF search (\texttt{UC-03}) includes Ed25519 cryptographic attestation signing. Developer and evaluator actors additionally trigger point-in-time reconstruction (\texttt{UC-04}), memory history and diff tracing (\texttt{UC-05}), audit chain verification (\texttt{UC-06}), Git commit ingestion (\texttt{UC-07}), and 3-mode benchmark execution (\texttt{UC-08}).

\begin{figure}[H]
  \centering
  \includegraphics[width=0.94\textwidth,height=0.76\textheight,keepaspectratio]{usecase.pdf}
  \caption{UML use case diagram of the Persyst bi-temporal MCP memory engine}
  \label{fig:usecase}
\end{figure}

\section{Requirement Identifying Technique}\label{sec:mockup}

Following departmental guidelines, functional requirements were identified using \textbf{mockup-based requirement analysis} adapted to developer infrastructure. Because Persyst intentionally excludes a standalone web dashboard and operates as an embedded MCP server and CLI tool, its user-visible surfaces were decomposed into three concrete interface views (Mock-ups \texttt{M1}, \texttt{M2}, and \texttt{M3}). Numbered red markers on each mockup denote the interactive protocol or CLI elements from which the functional requirements in \tabref{tab:fr-m12} and \tabref{tab:fr-m34} (\secref{sec:fr}) were systematically derived.

\subsubsection{Mockup M1: Claude Desktop MCP Integration View}

\figref{fig:mockup-m1} illustrates Mock-up \texttt{M1}, depicting Claude Desktop connected to the local Persyst MCP server over \texttt{stdio}. Marker~(1) shows the active MCP server status badge, Marker~(2) shows automatic conversational insight persistence and supersession (\texttt{save\_conversation\_insights}), Marker~(3) shows proactive hybrid RRF context recall (\texttt{search\_memories}) excluding stale records, and Marker~(4) shows the grounded assistant reply backed by local encryption and signed attestation.

\begin{figure}[H]
  \centering
  \includegraphics[width=0.92\textwidth,height=0.72\textheight,keepaspectratio]{mockup-m1.pdf}
  \caption{Mockup M1: Claude Desktop MCP conversation insight storage and context retrieval}
  \label{fig:mockup-m1}
\end{figure}

\subsubsection{Mockup M2: Bi-Temporal Lineage and Cryptographic Audit View}

\figref{fig:mockup-m2} illustrates Mock-up \texttt{M2}, representing the developer CLI and MCP inspection surface. Marker~(1) displays canonical workspace isolation and AES-256 encryption status (\texttt{status}), Marker~(2) shows full version lineage across superseded and active records (\texttt{get\_memory\_history}), Marker~(3) shows point-in-time historical state reconstruction (\texttt{get\_memories\_as\_of}), and Marker~(4) shows Ed25519 signature and SHA-256 chain validation (\texttt{verify\_attestation}).

\begin{figure}[H]
  \centering
  \includegraphics[width=0.92\textwidth,height=0.72\textheight,keepaspectratio]{mockup-m2.pdf}
  \caption{Mockup M2: Bi-temporal lineage, time-travel reconstruction, and audit verification}
  \label{fig:mockup-m2}
\end{figure}

\subsubsection{Mockup M3: Diagnostic Checks and 3-Mode Evaluation Harness View}

\figref{fig:mockup-m3} illustrates Mock-up \texttt{M3}, representing the diagnostic and empirical benchmarking CLI. Marker~(1) displays single-command environment health diagnostics (\texttt{doctor}), Marker~(2) specifies the pinned 400-commit Express.js evaluation corpus with a 30\%/70\% split, and Marker~(3) presents side-by-side Recall@$k$, MRR@$k$, stale-fact leakage, and latency metrics across BM25-only, vector-only, and hybrid RRF modes.

\begin{figure}[H]
  \centering
  \includegraphics[width=0.92\textwidth,height=0.72\textheight,keepaspectratio]{mockup-m3.pdf}
  \caption{Mockup M3: Diagnostic checks and 3-mode retrieval evaluation runner}
  \label{fig:mockup-m3}
\end{figure}

\section{Functional Requirements}\label{sec:fr}

The twelve feature-level functional requirements derived from Mock-ups \texttt{M1}--\texttt{M3} are organized into two tables so each table fits comfortably within page margins: \tabref{tab:fr-m12} covers Modules~1 and~2 (storage, audit, and hybrid retrieval), while \tabref{tab:fr-m34} covers Modules~3 and~4 (supersession, MCP setup, and evaluation). Governing business rules will be verified via decision-table testing during the implementation and testing phases.

\begin{table}[H]
  \centering
  \caption{Functional requirements for Modules M1 and M2 (storage, audit, and retrieval)}
  \label{tab:fr-m12}
  \footnotesize
  \begin{tabular}{|L{3.0cm}|L{6.4cm}|L{4.4cm}|}
    \hline
    \textbf{Feature (mockup, element)} & \textbf{Functional requirement (ID: statement)} & \textbf{Business rule} \\ \hline
    Store memory (M1, 2) & FR-01: The system shall persist memory text, namespace, provenance, 384-dim vector, and bi-temporal timestamps (\texttt{valid\_from}, \texttt{valid\_until}, \texttt{assertion\_time}) in encrypted SQLite. & Content length must be 1--10,000 characters; new active facts initialize \texttt{valid\_until} to \texttt{NULL}. \\ \hline
    Secret redaction guard (M1, 2) & FR-02: The system shall scan incoming memory text and redact API keys, bearer tokens, JWTs, database URLs, and PEM private keys before persistence. & Raw secret substrings shall never be stored in \texttt{memories} or \texttt{memories\_fts}. \\ \hline
    Save conversation insights (M1, 2) & FR-03: The system shall extract and store durable decisions, rules, config values, and preferences from chats via \texttt{save\_conversation\_\allowbreak insights}. & Exact duplicate text in the same namespace boosts importance instead of creating duplicate rows. \\ \hline
    Signed retrieval attestation (M1, 4; M2, 4) & FR-04: The system shall sign every retrieval result set using Ed25519 linked to the prior SHA-256 hash, and \texttt{verify\_attestation} shall detect tampering. & Query strings are SHA-256 hashed by default unless plain query logging is explicitly enabled. \\ \hline
    Lexical BM25 search (M3, 3) & FR-05: The system shall index memory text in SQLite FTS5 with the Porter stemmer and rank exact identifier and keyword matches using BM25. & Special SQL or FTS5 syntax characters in queries shall be sanitized safely without raising runtime errors. \\ \hline
    Dense vector search (M3, 3) & FR-06: The system shall embed queries locally into 384-dim \texttt{all-MiniLM-L6-v2} vectors and retrieve top-$k$ neighbours via \texttt{sqlite-vec}. & If ONNX model files are unavailable offline, deterministic hash embeddings provide fallback continuity. \\ \hline
    Reciprocal Rank Fusion (M1, 3; M3, 3) & FR-07: The system shall merge independent BM25 and vector ranked lists via Reciprocal Rank Fusion ($k = 60$) prior to temporal validity filtering. & Both rankers execute over the workspace corpus before post-fusion temporal filtering is applied. \\ \hline
    Temporal validity filter (M1, 3; M2, 3) & FR-08: The system shall return only records with \texttt{valid\_until IS NULL} by default and reconstruct historical state at timestamp $T$ via \texttt{get\_memories\_as\_of}. & A record is valid at $T$ if and only if \texttt{valid\_from} $\le T <$ \texttt{valid\_until} and \texttt{assertion\_time} $\le T$. \\ \hline
  \end{tabular}
\end{table}

\begin{table}[H]
  \centering
  \caption{Functional requirements for Modules M3 and M4 (supersession, setup, and evaluation)}
  \label{tab:fr-m34}
  \footnotesize
  \begin{tabular}{|L{3.0cm}|L{6.4cm}|L{4.4cm}|}
    \hline
    \textbf{Feature (mockup, element)} & \textbf{Functional requirement (ID: statement)} & \textbf{Business rule} \\ \hline
    Two-stage supersession (M1, 2; M2, 2) & FR-09: The system shall inspect top-20 vector neighbours and automatically close \texttt{valid\_until} on superseded facts when Stage-2 conflict rules match. & Elaborations (high token subset without polarity flip or slot conflict) shall remain active alongside the original fact. \\ \hline
    Lineage and history diffs (M2, 2) & FR-10: The system shall expose complete supersession and update version chains with token-level diffs via \texttt{get\_memory\_history}. & Superseded rows are never deleted by supersession; \texttt{contradictions} logs \texttt{old\_id}, \texttt{new\_id}, and \texttt{reason}. \\ \hline
    Client setup and isolation (M1, 1; M2, 1; M3, 1) & FR-11: The system shall configure MCP entries for Claude Desktop, VS Code, Cursor, Claude Code, and Antigravity via \texttt{init} and check health via \texttt{doctor}. & Workspace boundaries are isolated by SHA-256 hash of the canonical repository root path. \\ \hline
    Express.js benchmark runner (M3, 2--3) & FR-12: The system shall ingest pinned Git commit corpora and evaluate BM25-only, vector-only, and hybrid RRF modes on Recall@$k$, MRR@$k$, leakage, and latency. & Detector threshold tuning is restricted to the 30\% development split while the 70\% test split stays frozen. \\ \hline
  \end{tabular}
\end{table}

\section{Detailed Use Case}\label{sec:detaileduc}

\tabref{tab:uc1} and \tabref{tab:uc2} provide fully dressed use case specifications for the two core non-trivial workflows of Persyst: saving conversational insights with automatic bi-temporal supersession (\texttt{UC-02}) and hybrid RRF retrieval with cryptographic attestation (\texttt{UC-03}).

\begin{table}[H]
  \centering
  \caption{Detailed use case: Save Conversation Insights with Automatic Supersession}
  \label{tab:uc1}
  \begin{tabular}{|L{3.8cm}|L{10.0cm}|}
    \hline
    \textbf{Use Case ID} & UC-02 (includes UC-01, extended by Supersede Conflicting Memory) \\ \hline
    \textbf{Use Case Name} & Save Conversation Insights \\ \hline
    \textbf{Actor(s)} & AI Coding Agent / Software Developer via Claude Desktop or IDE (primary) \\ \hline
    \textbf{Pre-condition} & Persyst MCP server is connected over \texttt{stdio} and the workspace SQLite database is open. \\ \hline
    \textbf{Main Success Scenario} & 1. During a session, the developer states or confirms a durable architectural decision, rule, or configuration value.\newline
      2. AI Coding Agent proactively invokes \texttt{save\_conversation\_\allowbreak insights} with prefixed insight statements and \texttt{auto\_supersede = true}.\newline
      3. System validates content length and runs \texttt{SecretScanner} to redact any credentials or PII.\newline
      4. System generates a 384-dim \texttt{all-MiniLM-L6-v2} embedding and inserts the new active memory (\texttt{valid\_until = NULL}).\newline
      5. System queries the top-20 nearest active vectors and evaluates Stage-2 deterministic conflict rules.\newline
      6. When an older conflicting fact matches (for example ``Vue 3'' versus ``React 19''), System closes \texttt{valid\_until} on the older record and logs the link in \texttt{contradictions}.\newline
      7. System invalidates the search cache, updates workspace rule markers, and returns stored IDs and supersession count. \\ \hline
    \textbf{Alternate Flow} & 3a. Empty or oversized ($> 10{,}000$ chars) insight: System rejects the item and returns a validation error.\newline
      4a. Exact duplicate insight already exists in the active namespace: System boosts \texttt{importance\_score} and returns the existing ID.\newline
      5a. Candidate neighbour is a complementary elaboration: No conflict rule fires and both memories remain active. \\ \hline
    \textbf{Post-condition} & The new insight is stored in encrypted SQLite, indexed in FTS5 and \texttt{sqlite-vec}, and any superseded memory is excluded from default queries while preserved for \texttt{as\_of} history. \\ \hline
  \end{tabular}
\end{table}

\begin{table}[H]
  \centering
  \caption{Detailed use case: Search Memories via Hybrid RRF and Signed Attestation}
  \label{tab:uc2}
  \begin{tabular}{|L{3.8cm}|L{10.0cm}|}
    \hline
    \textbf{Use Case ID} & UC-03 \\ \hline
    \textbf{Use Case Name} & Search Memories (Hybrid RRF) \\ \hline
    \textbf{Actor(s)} & AI Coding Agent (primary) \\ \hline
    \textbf{Pre-condition} & Workspace database contains indexed memories and the local Ed25519 keypair is initialized. \\ \hline
    \textbf{Main Success Scenario} & 1. At the start of a project task, AI Coding Agent invokes \texttt{search\_memories} with a query string and \texttt{mode = "rrf"}.\newline
      2. System executes FTS5 Porter-stemmed BM25 search and \texttt{sqlite-vec} KNN search independently.\newline
      3. System fuses both ranked candidate lists using Reciprocal Rank Fusion ($k = 60$).\newline
      4. System filters candidates to retain only active records (\texttt{valid\_until IS NULL}) within the caller's allowed workspace and namespace.\newline
      5. System signs the canonical retrieval record with Ed25519, links \texttt{previous\_hash}, stores the attestation, and returns ranked memories to the agent. \\ \hline
    \textbf{Alternate Flow} & 2a. Query contains special punctuation or SQL operators: FTS5 sanitizer strips unsafe tokens and completes retrieval without error.\newline
      4a. No valid memories match the query: System returns an empty result list accompanied by a valid signed zero-hit attestation. \\ \hline
    \textbf{Post-condition} & The agent receives non-stale ranked project context and a verifiable cryptographic attestation is appended to \texttt{attestations}. \\ \hline
  \end{tabular}
\end{table}

\section{System Sequence Diagram (Analysis Level)}\label{sec:ssd}

\figref{fig:ssd} presents the analysis-level System Sequence Diagram (SSD) covering the core interactions of Persyst. Treating \texttt{:PersystServer} as a single black-box lifeline, the diagram traces the typed MCP JSON-RPC system events exchanged with the host client across conversational insight storage with automatic supersession, hybrid RRF context retrieval, point-in-time historical reconstruction, and cryptographic audit verification. Internal domain objects are deliberately omitted at this stage and refined later in the design sequence diagram of \secref{sec:designmodels}.

\begin{figure}[H]
  \centering
  \includegraphics[width=0.92\textwidth,height=0.76\textheight,keepaspectratio]{ssd.pdf}
  \caption{Analysis-level system sequence diagram (SSD) of primary MCP interactions}
  \label{fig:ssd}
\end{figure}

\section{Non-Functional Requirements}\label{sec:nfr}

Every non-functional quality attribute of Persyst is specified as a measurable, verifiable constraint rather than a qualitative claim. \tabref{tab:nfr} summarizes all ten non-functional requirements across performance, security, reliability, usability, maintainability, and experimental reproducibility.

\begin{table}[H]
  \centering
  \caption{Non-functional requirements}
  \label{tab:nfr}
  \small
  \begin{tabular}{|c|L{2.8cm}|L{9.2cm}|}
    \hline
    \textbf{ID} & \textbf{Category} & \textbf{Requirement} \\ \hline
    NFR-01 & Performance & Median end-to-end hybrid RRF query latency (excluding one-time cold ONNX load) shall target $\le 15$~ms on laptop CPU for workspaces up to 1,000 memories. \\ \hline
    NFR-02 & Efficiency & Peak resident memory usage of the Node.js MCP server process shall remain $\le 300$~MB during normal interactive Claude Desktop or IDE operation without a GPU. \\ \hline
    NFR-03 & Security & Workspace SQLite databases shall be encrypted at rest using AES-256 (SQLCipher) by default with key file permissions restricted to \texttt{0600} on POSIX systems. \\ \hline
    NFR-04 & Privacy & The server shall perform zero network egress during runtime memory storage and retrieval unless explicitly overridden. \\ \hline
    NFR-05 & Security & The credential scanner shall achieve 100\% redaction across all 18 seeded secret patterns (OpenAI, GitHub PAT, AWS, JWT, PEM, database URLs) prior to persistence. \\ \hline
    NFR-06 & Integrity & Any single-byte modification to a stored memory hash or attestation row shall be detected with 100\% accuracy by \texttt{verify\_attestation}. \\ \hline
    NFR-07 & Reliability & All multi-table writes (\texttt{memories}, \texttt{memories\_fts}, \texttt{memories\_vec}, \texttt{contradictions}) shall preserve ACID consistency under SQLite WAL mode with zero corruption and deterministic offline fallback continuity. \\ \hline
    NFR-08 & Usability & A developer unfamiliar with the codebase shall configure Persyst in Claude Desktop or VS Code in $\le 2$ CLI commands (\texttt{init} and \texttt{doctor}) within 5 minutes. \\ \hline
    NFR-09 & Maintainability & Automated sequential regression tests (\texttt{npm test}, 33+ test cases across 32+ test files) shall execute deterministically via one command across Linux, macOS, and Windows. \\ \hline
    NFR-10 & Reproducibility & The Express.js benchmark shall reproduce identical development/test splits and metric tables from a pinned commit hash and fixed random seed in one command. \\ \hline
  \end{tabular}
\end{table}

\subsection{Reliability}

Reliability is guaranteed through SQLite Write-Ahead Logging (WAL) for crash-safe atomic transactions, strict canonical \texttt{WORKSPACE\_ID} predicates on every query, graceful \texttt{SIGINT}/\texttt{SIGTERM} shutdown handlers that close database handles cleanly, and an offline deterministic 384-dimensional hash embedding fallback when ONNX weights cannot be downloaded (\texttt{NFR-07}).

\subsection{Usability}

Usability focuses on frictionless setup and zero manual maintenance during daily coding. Running \texttt{node index.js init --mcp=claude-desktop} automatically configures Claude Desktop while preserving existing user settings, and Persyst sends MCP initialization instructions so assistants automatically search and save durable decisions without requiring repetitive user commands (\texttt{NFR-08}).

\subsection{Performance}

By executing SQLite, FTS5, and \texttt{sqlite-vec} in-process via native C bindings rather than over network sockets, Persyst eliminates serialization and round-trip latency, targeting sub-15~ms median warm query execution and under 300~MB peak resident RAM on standard laptop CPUs (\texttt{NFR-01}, \texttt{NFR-02}).

\subsection{Security}

Security enforces defense-in-depth across four layers: zero runtime cloud egress by default, pre-persistence credential redaction across 18 secret patterns, AES-256 database encryption at rest with \texttt{0600} key permissions, and Ed25519-signed SHA-256 hash-chained retrieval attestations capable of detecting any post-hoc tampering (\texttt{NFR-03}--\texttt{NFR-06}).

\section{External Interface Requirements}\label{sec:interfaces}

This section defines how Persyst interacts with developers, MCP host software, local workstation hardware, and inter-process communication channels.

\subsection{User Interface Requirements}

Persyst intentionally omits a standalone web GUI to stay lightweight and tool-agnostic. Developers interact through concise ANSI-formatted CLI subcommands (\texttt{init}, \texttt{doctor}, \texttt{status}, \texttt{export}, \texttt{import}, \texttt{privacy-export}, \texttt{purge-workspace}) and naturally through conversational prompts inside MCP host applications (\figref{fig:mockup-m1}--\figref{fig:mockup-m3}). Note that Mock-ups \texttt{M1}--\texttt{M3} communicate logical interaction requirements and diagnostic layout rather than prescribing host-application chrome owned by third-party vendors.

\subsection{Software Interfaces}

Persyst integrates directly with four local software interfaces listed below.

\textbf{SI-1 (MCP Host Clients):} Communicates with Claude Desktop, Cursor, VS Code, Claude Code, and Antigravity through JSON-RPC 2.0 over \texttt{stdio} using \texttt{@modelcontextprotocol/sdk} v1.29.0.\\
\textbf{SI-2 (Embedded Storage and Vector Engine):} Interfaces in-process with \texttt{better-sqlite3-multiple-ciphers} v12.11.1 (SQLite 3, SQLCipher, and FTS5) and \texttt{sqlite-vec} v0.1.9.\\
\textbf{SI-3 (Local ONNX Inference Engine):} Executes quantized \texttt{Xenova/all-MiniLM-L6-v2} sentence embeddings through \texttt{@huggingface/transformers} v4.2.0 on local CPU threads.\\
\textbf{SI-4 (Git Command-Line Interface):} Invokes local \texttt{git log} subprocesses in read-only mode for workspace commit ingestion and Express.js benchmark corpus extraction.

\subsection{Hardware Interfaces}

Persyst targets standard x86\_64 and ARM64 desktop or laptop workstations equipped with at least 4~GB RAM (8~GB recommended) and local POSIX or NTFS disk storage. No GPU, TPU, or specialized peripheral hardware interface is required.

\subsection{Communications Interfaces}

Primary runtime communication operates over operating-system anonymous pipes (\texttt{stdin} and \texttt{stdout}) carrying newline-delimited JSON-RPC 2.0 MCP messages, ensuring strict local process isolation with zero open network ports. An optional loopback-only (\texttt{127.0.0.1}) HTTP and Server-Sent Events gateway remains disabled by default in production and enforces \texttt{Authorization: Bearer} token authentication whenever explicitly enabled.
"""

CHAPTER3_TEX = r"""\chapter{Design and Architecture}\label{ch:design}

This chapter presents the Software Design Description (SDD) of Persyst across all four modules. Following Pressman's architectural and modelling progression \cite{pressman2020}, it documents the conceptual system architecture, internal layered architecture style, UML component and package structures, class-based and relational data representations with a complete data dictionary, functional activity flow, design-level sequence interactions, object state transitions, and formal mathematical specifications.

\section{System Architecture}\label{sec:arch}

\figref{fig:arch-conceptual} presents the conceptual (external) architecture of Persyst. MCP host clients (Claude Desktop, Cursor, VS Code, Claude Code, and Antigravity) communicate exclusively over local JSON-RPC 2.0 \texttt{stdio} pipes with the Persyst Node.js process. Inside the engine, incoming writes traverse the Write and Governance Pipeline (Zod schema validation, \texttt{SecretScanner}, local \texttt{all-MiniLM-L6-v2} embedding, and the two-stage \texttt{ContradictionDetector}), queries traverse the Hybrid Read Pipeline (independent FTS5 Porter BM25 and \texttt{sqlite-vec} KNN fused via Reciprocal Rank Fusion and filtered by bi-temporal validity), and every retrieval is signed by the Cryptographic Audit Engine into one AES-256 encrypted SQLite database per workspace. \tabref{tab:archtech} summarizes each architectural component, its responsibility, its underlying technology, and its security control.

\begin{figure}[H]
  \centering
  \includegraphics[width=0.94\textwidth,height=0.74\textheight,keepaspectratio]{arch-conceptual.pdf}
  \caption{Conceptual system architecture of Persyst}
  \label{fig:arch-conceptual}
\end{figure}

\begin{table}[H]
  \centering
  \caption{Technologies, components and security mechanisms used in the system architecture}
  \label{tab:archtech}
  \footnotesize
  \begin{tabular}{|L{2.7cm}|L{3.7cm}|L{3.4cm}|L{3.8cm}|}
    \hline
    \textbf{Component} & \textbf{Description} & \textbf{Technology used} & \textbf{Security mechanism} \\ \hline
    MCP Stdio Router & JSON-RPC 2.0 tool registration, handshake instructions, and dispatch & Node.js ESM, \texttt{@modelcontext\allowbreak protocol/sdk}, Zod & Strict Zod input schemas, 10~KB payload cap, workspace path guard \\ \hline
    Write and Governance Pipeline & Secret scrubbing, local vectorization, and Stage-1/2 supersession & \texttt{secret-\allowbreak scanner.js}, \texttt{contradiction-\allowbreak detector.js} & Pre-write credential redaction and non-destructive interval closure \\ \hline
    Hybrid RRF Read Pipeline & Independent BM25 and KNN retrieval, RRF ($k = 60$), temporal filter & SQLite FTS5 (Porter), \texttt{sqlite-vec}, \texttt{search.js} & Canonical \texttt{WORKSPACE\_ID} isolation and namespace scoping \\ \hline
    Encrypted Storage Layer & Single-file ACID relational, full-text, and vector persistence & \texttt{better-sqlite3-\allowbreak multiple-\allowbreak ciphers} (WAL) & AES-256 encryption at rest with \texttt{0600} per-workspace key file \\ \hline
    Cryptographic Audit Engine & Tamper-evident retrieval attestation ledger & Node \texttt{crypto} (Ed25519 + SHA-256) & RFC~8032 digital signatures and genesis-linked hash chain \\ \hline
  \end{tabular}
\end{table}

\section{Architecture Style/Pattern}\label{sec:archstyle}

Internally, Persyst adopts a strict \textbf{4-Tier Layered Architecture} combined with a \textbf{Pipes-and-Filters} processing pattern for its read and write paths (\figref{fig:arch-layered}). Layer~1 (Interface and Transport) exposes MCP \texttt{stdio} tools and CLI subcommands; Layer~2 (Governance and Intelligence) executes credential redaction, local ONNX embedding, deterministic contradiction detection, and cryptographic signing; Layer~3 (Hybrid Retrieval) runs BM25, vector KNN, RRF fusion, and temporal filtering; and Layer~4 (Encrypted Persistence) encapsulates all prepared SQL statements and SQLCipher lifecycle management. Choosing a layered architecture guarantees that security redaction and workspace isolation in Layers~2 and~4 cannot be bypassed by any caller, while enabling the evaluation runner (Module~4) to invoke Layer~3 directly for controlled baseline ablations \cite{sommerville2016}.

\begin{figure}[H]
  \centering
  \includegraphics[width=0.92\textwidth,height=0.72\textheight,keepaspectratio]{arch-layered.pdf}
  \caption{Internal 4-tier layered architecture of Persyst}
  \label{fig:arch-layered}
\end{figure}

To complement the logical layers with physical software modularity, \figref{fig:component} depicts the UML Component Diagram detailing provided and required interfaces across runtime components, and \figref{fig:package} depicts the UML Package Diagram showing the acyclic dependency structure across \texttt{bin/}, \texttt{src/}, and \texttt{test/}.

\begin{figure}[H]
  \centering
  \includegraphics[width=0.94\textwidth,height=0.72\textheight,keepaspectratio]{component.pdf}
  \caption{UML component diagram showing runtime interfaces and dependencies}
  \label{fig:component}
\end{figure}

\begin{figure}[H]
  \centering
  \includegraphics[width=0.88\textwidth,height=0.70\textheight,keepaspectratio]{package.pdf}
  \caption{UML package diagram of the Persyst source repository}
  \label{fig:package}
\end{figure}

\section{Data Representation}\label{sec:datarep}

Persyst maps its information domain onto strongly structured domain objects persisted inside an embedded relational SQLite database. \figref{fig:class} presents the UML Class Diagram of the core engine, showing class attributes, visibility modifiers, typed operations, compositions (\texttt{McpStdioServer} owning \texttt{ToolRouter}; \texttt{MemoryRepository} managing \texttt{0..*} \texttt{MemoryRecord} instances), and directed associations across \texttt{SecretScanner}, \texttt{EmbeddingEngine}, \texttt{ContradictionDetector}, \texttt{HybridSearchEngine}, and \texttt{AttestationLedger}.

\begin{figure}[H]
  \centering
  \includegraphics[width=0.95\textwidth,height=0.76\textheight,keepaspectratio]{class.pdf}
  \caption{UML class diagram of the Persyst core engine}
  \label{fig:class}
\end{figure}

Because Persyst uses a relational SQLite database rather than a document NoSQL store, \figref{fig:erd} presents the Relational Data Model Diagram in Crow's Foot notation. Every durable fact resides in \texttt{memories}, synchronized via SQL triggers with \texttt{memories\_fts} (Porter-stemmed FTS5 virtual table) and linked 1-to-0..1 with \texttt{memories\_vec} (384-float \texttt{sqlite-vec} virtual table). Non-destructive supersession pairs are recorded in \texttt{contradictions}, agent and source metadata in \texttt{provenance}, and Ed25519 hash-chained retrieval proofs in \texttt{attestations}. \tabref{tab:datadict} provides the accompanying data dictionary summarizing the key tables and columns.

\begin{figure}[H]
  \centering
  \includegraphics[width=0.95\textwidth,height=0.74\textheight,keepaspectratio]{data-model-relational.pdf}
  \caption{Relational data model diagram (Crow's Foot ERD) of the encrypted SQLite schema}
  \label{fig:erd}
\end{figure}

\begin{table}[H]
  \centering
  \caption{Data dictionary of core Persyst relational tables}
  \label{tab:datadict}
  \footnotesize
  \begin{tabular}{|L{3.05cm}|L{3.4cm}|L{2.4cm}|L{4.75cm}|}
    \hline
    \textbf{Table} & \textbf{Column} & \textbf{SQL Type / Key} & \textbf{Description} \\ \hline
    \texttt{memories} & \texttt{id} & \texttt{INTEGER PK} & Auto-incrementing unique identifier of each stored memory record. \\ \hline
    \texttt{memories} & \texttt{workspace\_id} & \texttt{TEXT NOT NULL} & Canonical SHA-256 hash isolating records to one repository root. \\ \hline
    \texttt{memories} & \texttt{content}, \texttt{namespace} & \texttt{TEXT NOT NULL} & Sanitized memory text and access scope (\texttt{shared} or agent ID). \\ \hline
    \texttt{memories} & \texttt{valid\_from}, \texttt{valid\_until} & \texttt{INTEGER} & Valid-time interval bounds in epoch ms (\texttt{NULL} means active). \\ \hline
    \texttt{memories} & \texttt{assertion\_time} & \texttt{INTEGER NOT NULL} & Transaction-time epoch ms recording when the fact entered the store. \\ \hline
    \texttt{memories\_fts} & \texttt{content} & \texttt{FTS5 VIRTUAL} & Porter-stemmed inverted index supporting exact BM25 lexical queries. \\ \hline
    \texttt{memories\_vec} & \texttt{embedding} & \texttt{FLOAT[384]} & Normalized 384-dim \texttt{all-MiniLM-L6-v2} vector keyed by memory \texttt{rowid}. \\ \hline
    \texttt{contradictions} & \texttt{old\_memory\_id}, \texttt{new\_memory\_id}, \texttt{reason} & \texttt{INTEGER FK}, \texttt{TEXT} & Audit record linking a superseded memory to its replacement and rule reason. \\ \hline
    \texttt{provenance} & \texttt{memory\_id}, \texttt{source\_type}, \texttt{source\_id} & \texttt{INTEGER FK}, \texttt{TEXT} & Origin tracking (\texttt{agent}, \texttt{git}, or \texttt{manual}) and confidence weight. \\ \hline
    \texttt{attestations} & \texttt{attestation\_id}, \texttt{previous\_hash}, \texttt{hash}, \texttt{signature} & \texttt{TEXT PK}, \texttt{TEXT} & Hash-chained Ed25519 cryptographic proof of each retrieval event. \\ \hline
  \end{tabular}
\end{table}

\section{Process Flow/Representation}\label{sec:process}

Because Persyst follows an object-oriented modular design, process behaviour is modelled through UML activity diagrams rather than structured data flow diagrams. \figref{fig:activity} shows the three-swimlane UML Activity Diagram for hybrid RRF retrieval and bi-temporal filtering across the \emph{MCP Client}, \emph{Persyst Retrieval Engine}, and \emph{Encrypted SQLite Store}. After workspace validation, execution forks into two parallel retrieval paths: FTS5 Porter BM25 search and local MiniLM query vectorization paired with \texttt{sqlite-vec} KNN lookup. Upon joining both ranked lists, Persyst computes fused scores via \eqnref{eq:rrf}, branches according to whether a point-in-time \texttt{as\_of} timestamp $T$ was supplied (\eqnref{eq:bitemporal}), appends an Ed25519 retrieval attestation, and returns the grounded context to the assistant.

\begin{figure}[H]
  \centering
  \includegraphics[width=0.94\textwidth,height=0.74\textheight,keepaspectratio]{activity.pdf}
  \caption{UML activity diagram (swimlane model) of hybrid RRF search and temporal filtering}
  \label{fig:activity}
\end{figure}

For every candidate memory $d$ ranked at position $r_{\text{bm25}}(d)$ by FTS5 BM25 and position $r_{\text{vec}}(d)$ by \texttt{sqlite-vec} KNN, Persyst computes its fused Reciprocal Rank Fusion score \cite{cormack2009rrf} using \eqnref{eq:rrf}:
\begin{equation}
  \text{RRF}(d) = \sum_{m \in \{\text{bm25}, \text{vec}\}} \frac{1}{k + r_m(d)}, \qquad k = 60
  \label{eq:rrf}
\end{equation}

Because \texttt{all-MiniLM-L6-v2} outputs unit-normalized embeddings ($\|u\|_2 = \|v\|_2 = 1$), Stage-1 semantic similarity is derived directly from Euclidean L2 distance returned by \texttt{sqlite-vec} using \eqnref{eq:cosine}:
\begin{equation}
  \text{sim}(u, v) = \max\!\left(0,\; 1 - \frac{\|u - v\|_2^2}{2}\right)
  \label{eq:cosine}
\end{equation}

Post-fusion bi-temporal validity at any historical query instant $T$ is governed by \eqnref{eq:bitemporal}, where default current-state queries enforce $\text{valid\_until} = \text{NULL}$:
\begin{equation}
  \begin{aligned}
    \text{IsValid}(m, T) \iff {} & \bigl(m.\text{valid\_from} \le T\bigr) \land \bigl(m.\text{assertion\_time} \le T\bigr) \\
    & \land \bigl(m.\text{valid\_until} = \text{NULL} \lor T < m.\text{valid\_until}\bigr)
  \end{aligned}
  \label{eq:bitemporal}
\end{equation}

\section{Design Models}\label{sec:designmodels}

This section presents the behavioural design models that refine the analysis-level SSD into concrete internal object collaborations and lifecycle states.

\figref{fig:sequence} presents the design-level UML Sequence Diagram for storing a memory with automatic two-stage contradiction supersession. Every synchronous message (\texttt{addMemory}, \texttt{scanAndSanitize}, \texttt{generateEmbedding}, \texttt{insertMemory}, \texttt{searchVector}, \texttt{evaluateContradictionPair}, and \texttt{logContradiction}) maps directly onto an operation declared in the class diagram of \figref{fig:class}. A \textbf{loop} combined fragment iterates over top-20 vector candidates exceeding the Stage-1 cosine threshold computed by \eqnref{eq:cosine}, while a nested \textbf{alt} fragment closes \texttt{valid\_until} exclusively when Stage-2 conflict rules fire.

\begin{figure}[H]
  \centering
  \includegraphics[width=0.95\textwidth,height=0.74\textheight,keepaspectratio]{sequence.pdf}
  \caption{Design-level UML sequence diagram of memory write and two-stage supersession}
  \label{fig:sequence}
\end{figure}

\figref{fig:state} presents the UML State Machine Diagram modelling the lifecycle of a \texttt{MemoryRecord} instance. Incoming candidate text enters \emph{PendingValidation}, transitions to \emph{Rejected} if empty or oversized, or advances through \emph{Embedded} into \emph{Active} (\texttt{valid\_until = NULL}). When a subsequent memory triggers Stage-2 supersession, the record transitions cleanly to \emph{Superseded (Archived)} (\texttt{valid\_until = t\_now}), remaining queryable via \texttt{get\_memories\_as\_of} and \texttt{get\_memory\_history} until an explicit deletion or confirmation-gated workspace purge transitions it to \emph{Purged}.

\begin{figure}[H]
  \centering
  \includegraphics[width=0.94\textwidth,height=0.72\textheight,keepaspectratio]{state.pdf}
  \caption{UML state machine diagram of a bi-temporal \texttt{MemoryRecord} object}
  \label{fig:state}
\end{figure}

Finally, \figref{fig:deployment} presents the UML 2 Deployment Diagram showing the physical runtime topology on a local developer workstation, where Claude Desktop, AI coding IDEs, and CLI tools connect over local JSON-RPC 2.0 \texttt{stdio} pipes to the Node.js Persyst process with zero runtime cloud egress.

\begin{figure}[H]
  \centering
  \includegraphics[width=0.94\textwidth,height=0.72\textheight,keepaspectratio]{deployment.pdf}
  \caption{UML deployment diagram of Persyst on a local developer workstation}
  \label{fig:deployment}
\end{figure}
"""

CHAPTER4_TEX = r"""\chapter{Implementation}\label{ch:impl}

This chapter documents the implementation methodology, core algorithms expressed in structured pseudocode, evaluation metrics and protocol, security techniques, external SDK integrations, interface views, and physical deployment architecture of Persyst. In accordance with departmental guidelines, core logic is documented through formal algorithms rather than raw source-code listings.

\section{Project Methodology}\label{sec:methodology}

The implementation pipeline of Persyst executes across five deterministic engineering stages aligned with the two-semester milestone schedule in \figref{fig:gantt}. First, \emph{workspace and encrypted storage initialization} hashes the canonical repository root path with SHA-256 to isolate \texttt{WORKSPACE\_ID} and opens SQLite in WAL mode under AES-256 SQLCipher encryption using \texttt{0600} per-workspace keys. Second, \emph{sanitization and local ONNX vectorization} scrubs incoming conversation insights across 18 credential families and generates unit-normalized 384-dimensional vectors via \texttt{Xenova/all-MiniLM-L6-v2} on CPU. Third, \emph{two-stage contradiction detection and supersession} retrieves the top-20 active semantic neighbours and evaluates polarity flips, antonym pairs, and mutually exclusive slot or version changes before closing superseded \texttt{valid\_until} intervals atomically. Fourth, \emph{hybrid RRF retrieval and attestation} merges FTS5 Porter BM25 and \texttt{sqlite-vec} KNN rankings via \eqnref{eq:rrf}, enforces current or \texttt{as\_of} validity via \eqnref{eq:bitemporal}, and appends an Ed25519 hash-chained attestation. Fifth, the \emph{Express.js corpus and empirical evaluation pipeline} (scheduled for the 30\%--60\% iteration) extracts 400 non-merge commits from \texttt{expressjs/express} \cite{expressjsrepo}, verifies 50 lexical/semantic queries and supersession pairs, and executes single-command 3-mode ablation runs.

\begin{figure}[H]
  \centering
  \includegraphics[width=0.94\textwidth,height=0.70\textheight,keepaspectratio]{gantt.pdf}
  \caption{Two-semester FYP schedule and milestone progress roadmap}
  \label{fig:gantt}
\end{figure}

\section{Algorithms}\label{sec:algorithms}

Three core algorithms govern the retrieval, temporal supersession, and cryptographic audit behaviour of Persyst. \algoref{alg:rrf} formalizes hybrid Reciprocal Rank Fusion with bi-temporal validity filtering (Module~2), \algoref{alg:supersede} formalizes deterministic two-stage contradiction detection and non-destructive supersession (Module~3), and \algoref{alg:attest} formalizes Ed25519-signed SHA-256 chained retrieval attestation (Module~1).

\begin{algorithm}[H]
  \caption{Hybrid Reciprocal Rank Fusion with Bi-Temporal Validity Filter}
  \label{alg:rrf}
  \begin{algorithmic}[1]
    \Require query string $q$, result limit $N$, RRF constant $k = 60$, optional timestamp $T_{\text{as\_of}}$
    \Ensure top-$N$ valid ranked memories $R$
    \State $L_{\text{bm25}} \gets \textsc{SearchFTS5Porter}(q, 4N)$
    \State $v_q \gets \textsc{EmbedMiniLM384}(q)$
    \State $L_{\text{vec}} \gets \textsc{SearchSqliteVecKNN}(v_q, 4N)$
    \State Initialize score map $S \gets \emptyset$
    \For{$r = 1$ \textbf{to} $|L_{\text{bm25}}|$}
      \State $d \gets L_{\text{bm25}}[r].\text{id}$
      \State $S[d] \gets S[d] + \frac{1}{k + r}$
    \EndFor
    \For{$r = 1$ \textbf{to} $|L_{\text{vec}}|$}
      \State $d \gets L_{\text{vec}}[r].\text{id}$
      \State $S[d] \gets S[d] + \frac{1}{k + r}$
    \EndFor
    \State Sort candidate IDs $C$ in descending order of $S[d]$
    \State $R \gets []$
    \For{each $d \in C$}
      \State $m \gets \textsc{LoadMemory}(d)$
      \If{$T_{\text{as\_of}} = \text{NULL}$ \textbf{and} $m.\text{valid\_until} = \text{NULL}$}
        \State Append $(m, S[d])$ to $R$
      \ElsIf{$T_{\text{as\_of}} \neq \text{NULL}$ \textbf{and} $m.\text{valid\_from} \le T_{\text{as\_of}} < m.\text{valid\_until}$}
        \State Append $(m, S[d])$ to $R$
      \EndIf
      \If{$|R| = N$}
        \State \textbf{break}
      \EndIf
    \EndFor
    \State \Return $R$
  \end{algorithmic}
\end{algorithm}

\begin{algorithm}[H]
  \caption{Two-Stage Deterministic Contradiction Detection and Supersession}
  \label{alg:supersede}
  \begin{algorithmic}[1]
    \Require sanitized new fact $x_{\text{new}}$, embedding $v_{\text{new}}$, timestamp $t_{\text{now}}$, threshold $\tau$
    \Ensure new memory ID $id_{\text{new}}$ and list of superseded IDs $U$
    \State $id_{\text{new}} \gets \textsc{InsertActiveMemory}(x_{\text{new}}, v_{\text{new}}, t_{\text{now}})$
    \State $K \gets \textsc{SearchSqliteVecKNN}(v_{\text{new}}, 20)$
    \State $U \gets []$
    \For{each $(id_{\text{old}}, \text{dist}) \in K$ \textbf{where} $id_{\text{old}} \neq id_{\text{new}}$}
      \State $\text{sim} \gets 1 - \frac{\text{dist}^2}{2}$
      \If{$\text{sim} > \tau$}
        \State $x_{\text{old}} \gets \textsc{GetActiveContent}(id_{\text{old}})$
        \If{$\textsc{HasPolarityFlip}(x_{\text{old}}, x_{\text{new}})$ \textbf{or} $\textsc{HasAntonymPair}(x_{\text{old}}, x_{\text{new}})$ \textbf{or} $\textsc{HasSlotOrValueChange}(x_{\text{old}}, x_{\text{new}})$}
          \State $\textsc{SetValidUntil}(id_{\text{old}}, t_{\text{now}})$
          \State $\textsc{InsertContradictionLink}(id_{\text{old}}, id_{\text{new}}, \text{rule})$
          \State Append $id_{\text{old}}$ to $U$
        \EndIf
      \EndIf
    \EndFor
    \State \Return $(id_{\text{new}}, U)$
  \end{algorithmic}
\end{algorithm}

\begin{algorithm}[H]
  \caption{Ed25519-Signed SHA-256 Chained Retrieval Attestation}
  \label{alg:attest}
  \begin{algorithmic}[1]
    \Require query $q$, retrieved list $R$, agent ID $a$, private key $K_{\text{priv}}$
    \Ensure persisted attestation record $A$
    \State $h_{\text{prev}} \gets \textsc{GetLatestAttestationHash}()$
    \State $q_{\text{hash}} \gets \textsc{SHA256}(\textsc{RedactSecrets}(q))$
    \State $P \gets \{ \text{id}: \textsc{UUID}(), \text{query}: q_{\text{hash}}, \text{hits}: \textsc{HashHits}(R), \text{agent}: a, \text{prev}: h_{\text{prev}} \}$
    \State $\sigma \gets \textsc{Ed25519Sign}(K_{\text{priv}}, \textsc{CanonicalJSON}(P))$
    \State $h_{\text{curr}} \gets \textsc{SHA256}(\textsc{CanonicalJSON}(P \cup \{\sigma\}))$
    \State $A \gets P \cup \{ \text{signature}: \sigma, \text{hash}: h_{\text{curr}} \}$
    \State $\textsc{AppendAttestation}(A)$
    \State \Return $A$
  \end{algorithmic}
\end{algorithm}

\section{Training Results and Model Evaluation}\label{sec:training}

Persyst performs inference strictly using the frozen, pre-trained \texttt{all-MiniLM-L6-v2} sentence transformer \cite{wang2020minilm} and does not train or fine-tune neural weights. Empirical evaluation of the retrieval pipeline and contradiction detector on the 400-commit Express.js dataset \cite{expressjsrepo} is locked for the 60\% milestone using three formal metrics. For a query set $Q$ where $G_q$ denotes the ground-truth relevant memories for query $q$ and $R_q^{(k)}$ denotes the top-$k$ retrieved results, Recall@$k$ is computed by \eqnref{eq:recall} and Mean Reciprocal Rank (MRR@$k$) by \eqnref{eq:mrr}:
\begin{equation}
  \text{Recall@}k = \frac{1}{|Q|} \sum_{q \in Q} \frac{|R_q^{(k)} \cap G_q|}{|G_q|}
  \label{eq:recall}
\end{equation}
\begin{equation}
  \text{MRR@}k = \frac{1}{|Q|} \sum_{q \in Q} \frac{1}{\text{rank}_q}, \qquad \text{rank}_q \le k
  \label{eq:mrr}
\end{equation}

Contradiction detector accuracy over human-verified supersession and elaboration pairs is measured via Precision, Recall, and harmonic F1-score as defined in \eqnref{eq:f1}:
\begin{equation}
  \text{F1} = \frac{2 \times \text{Precision} \times \text{Recall}}{\text{Precision} + \text{Recall}} = \frac{2TP}{2TP + FP + FN}
  \label{eq:f1}
\end{equation}

\tabref{tab:evalprotocol} summarizes the locked evaluation protocol separating completed 30\% MVP verification from the scheduled 60\% benchmark execution.

\begin{table}[H]
  \centering
  \caption{Locked empirical evaluation protocol across project milestones}
  \label{tab:evalprotocol}
  \small
  \begin{tabular}{|L{3.1cm}|L{4.8cm}|L{3.3cm}|L{2.4cm}|}
    \hline
    \textbf{Evaluation Dimension} & \textbf{Experimental Configuration} & \textbf{Primary Metrics} & \textbf{Milestone Status} \\ \hline
    MVP End-to-End Verification & Live stdio MCP session, secret redaction, RRF search, \texttt{as\_of} time travel, Ed25519 audit & 33/33 automated unit, functional, and E2E tests & Completed (30\%) \\ \hline
    Hybrid Retrieval Ablation & 400 Express.js commits, 25 lexical + 25 semantic queries (BM25 vs Vector vs Hybrid RRF) & Recall@$k$, MRR@$k$ ($k \in \{1,3,5\}$), 95\% bootstrap CI & Scheduled (60\%) \\ \hline
    Contradiction \& Stale Leakage & 30\% dev split for rule calibration; 70\% frozen test split of supersession vs elaboration pairs & Precision, Recall, F1 (\eqnref{eq:f1}), stale leakage \% & Scheduled (60\%) \\ \hline
    Runtime Efficiency Profiling & Commodity laptop CPU (8~GB RAM, no GPU) under warm and cold workloads & Median/p95 query latency (ms), peak RAM (MB) & Scheduled (60\%) \\ \hline
  \end{tabular}
\end{table}

\section{Security Techniques}\label{sec:security}

Persyst implements four complementary security mechanisms across its storage and transport layers. First, \emph{encryption at rest} protects every workspace SQLite file with AES-256 through SQLCipher (\texttt{better-sqlite3-multiple-ciphers}), storing each workspace key under \texttt{0600} file permissions. Second, \emph{pre-write sanitization} scans every incoming string with regular-expression and token-shape guards (\texttt{src/secret-scanner.js}) to replace OpenAI keys, GitHub personal access tokens, AWS keys, JWTs, database connection strings, and PEM private keys with \texttt{[REDACTED]} before writing to disk. Third, \emph{workspace isolation} partitions all records using the SHA-256 hash of the canonical repository root path, preventing cross-project memory leakage. Fourth, \emph{tamper-evident retrieval attestation} signs each query's SHA-256 digest and returned memory content hashes with an Ed25519 private key \cite{rfc8032} linked to the preceding record's hash, enabling offline detection of any single-byte alteration.

\section{External APIs/SDKs}\label{sec:apis}

Persyst intentionally avoids external network APIs at runtime and relies exclusively on vetted local Node.js libraries and native bindings. \tabref{tab:apis} details each SDK, its exact version, its purpose, and the source files where it is invoked.

\begin{table}[H]
  \centering
  \caption{Details of APIs and SDKs used in the project}
  \label{tab:apis}
  \footnotesize
  \begin{tabular}{|L{3.2cm}|L{3.2cm}|L{3.2cm}|L{4.0cm}|}
    \hline
    \textbf{Name and version of API} & \textbf{Description of API} & \textbf{Purpose of usage} & \textbf{Endpoint, function or class where used} \\ \hline
    \texttt{@modelcontext\allowbreak protocol/sdk} (v1.29.0) & Official MCP server and client JSON-RPC SDK & Stdio transport, handshake instructions, and tool registration & \texttt{McpServer} in \texttt{src/server.js} and \texttt{src/tools.js} \\ \hline
    \texttt{better-sqlite3-\allowbreak multiple-\allowbreak ciphers} (v12.11.1) & Synchronous SQLite 3 + SQLCipher C binding & Encrypted bi-temporal relational tables, WAL, and FTS5 BM25 & \texttt{Database()} and prepared statements in \texttt{src/database.js} \\ \hline
    \texttt{sqlite-vec} (v0.1.9) & Embedded vector KNN virtual table extension & 384-dimensional cosine/L2 similarity search & \texttt{sqliteVec.load()} in \texttt{src/database.js} and \texttt{src/search.js} \\ \hline
    \texttt{@huggingface/\allowbreak transformers} (v4.2.0) & Local ONNX transformer inference pipeline & On-device CPU \texttt{all-MiniLM-\allowbreak L6-v2} embeddings & \texttt{pipeline(\allowbreak 'feature-\allowbreak extraction')} in \texttt{src/embeddings.js} \\ \hline
    \texttt{zod} (v3.23.0) & Runtime schema validation library & Strict MCP tool argument validation & Tool schemas in \texttt{src/tools.js} \\ \hline
  \end{tabular}
\end{table}

\section{User Interface}\label{sec:ui}

At the 30\% MVP stage, Persyst exposes its operational interface through MCP host clients (demonstrated live in Claude Desktop) and structured developer CLI utilities. \figref{fig:ui-claude} and \figref{fig:ui-cli} present the two primary operational views side by side: conversational auto-save and auto-recall inside Claude Desktop (left) and bi-temporal lineage, \texttt{as\_of} reconstruction, and Ed25519 audit verification in the developer terminal (right). During live demonstration, Persyst injects standing instructions during the MCP \texttt{initialize} handshake (\texttt{src/server-instructions.js}) so Claude Desktop automatically calls \texttt{save\_conversation\_insights} when decisions are stated and \texttt{search\_memories} in fresh chats without manual prompting.

\begin{figure}[H]
  \centering
  \begin{minipage}[t]{0.48\textwidth}\centering
    \includegraphics[width=\textwidth,height=5.6cm,keepaspectratio]{mockup-m1.pdf}
    \caption{Claude Desktop MCP integration view}\label{fig:ui-claude}
  \end{minipage}\hfill
  \begin{minipage}[t]{0.48\textwidth}\centering
    \includegraphics[width=\textwidth,height=5.6cm,keepaspectratio]{mockup-m2.pdf}
    \caption{CLI lineage and audit verification view}\label{fig:ui-cli}
  \end{minipage}
\end{figure}

\section{Deployment}\label{sec:deployment}

Persyst is deployed strictly as a local developer process rather than a cloud service, guaranteeing zero runtime network egress. Installation runs on Linux, macOS, or Windows workstations with Node.js v20.19+ via \texttt{node index.js init --mcp=claude-desktop,vscode}, which registers the server executable inside \texttt{claude\_desktop\_config.json} (or \texttt{.vscode/mcp.json}) using absolute interpreter paths and \texttt{0600} file permissions. \figref{fig:deployment} presents the UML 2 Deployment Diagram showing all physical execution environments, deployed software artifacts, local encrypted storage nodes, and inter-process communication paths.

\begin{figure}[H]
  \centering
  \includegraphics[width=0.94\textwidth,height=0.72\textheight,keepaspectratio]{deployment.pdf}
  \caption{UML deployment diagram of Persyst on a local developer workstation}
  \label{fig:deployment}
\end{figure}
"""

CHAPTER5_TEX = r"""\chapter{Testing and Evaluation}\label{ch:testing}

This chapter presents the verification and testing carried out on the Persyst 30\% Minimum Viable Product to confirm that core storage, credential redaction, Reciprocal Rank Fusion retrieval, two-stage contradiction supersession, point-in-time reconstruction, cryptographic attestation, and Claude Desktop MCP integration satisfy the requirements specified in \chapref{ch:req}.

\section{Manual Testing}\label{sec:manualtesting}

This section documents the structured manual and black-box verification performed across unit, functional, business-rule decision-table, and integration test levels.

\subsection{System Testing}

Once the core modules of the 30\% MVP were implemented, systematic verification was performed to confirm that each component satisfies its specified requirements and that defects hidden across module boundaries are caught early. Four complementary testing levels were executed: unit testing of deterministic logic, functional testing of end-to-end user workflows, decision-table testing of temporal supersession business rules, and integration testing across the MCP \texttt{stdio} transport and encrypted SQLite storage layer.

\subsection{Unit Testing}

Unit testing isolates individual pure functions and verifies boundary conditions before combining modules.

\textbf{Unit Testing 1:} \texttt{evaluateContradictionPair()} deterministic Stage-2 detector, as shown in \tabref{tab:ut1}.\\
\textbf{Testing Objective:} To verify that the contradiction detector flags genuine polarity flips, antonym pairs, and framework/version replacements while preserving complementary elaborations.

\begin{testtable}{Unit test cases of evaluateContradictionPair()}{tab:ut1}
  1. & Polarity flip on same subject & Old: Auth uses JWT; New: Auth does not use JWT & Returns contradicts = true (polarity\_flip) & contradicts = true (polarity\_flip) & Pass \\ \hline
  2. & Framework slot substitution & Old: Frontend uses Vue 3; New: Frontend migrated to React 19 & Returns contradicts = true (slot change) & contradicts = true (key\_term\_\allowbreak substitution) & Pass \\ \hline
  3. & Complementary elaboration guard & Old: API uses PostgreSQL; New: API uses PostgreSQL with pgBouncer & Returns contradicts = false (elaboration) & contradicts = false & Pass \\ \hline
\end{testtable}

\textbf{Unit Testing 2:} \texttt{scanAndSanitize()} credential redaction guard, as shown in \tabref{tab:ut2}.\\
\textbf{Testing Objective:} To verify that secret keys and connection strings are replaced with \texttt{[REDACTED]} while ordinary engineering notes remain intact.

\begin{testtable}{Unit test cases of scanAndSanitize()}{tab:ut2}
  1. & Redact OpenAI API key pattern & Input contains sk-proj-abc123... & Replaces secret with [REDACTED] & Secret replaced with [REDACTED] & Pass \\ \hline
  2. & Redact PostgreSQL URI password & Input contains postgres://\allowbreak user:pass@\allowbreak host/db & Masks credentials before write & Credentials masked with [REDACTED] & Pass \\ \hline
  3. & Preserve benign technical note & Input: getUserById limit 60 req/min & Leaves text unchanged & Text preserved verbatim & Pass \\ \hline
\end{testtable}

\subsection{Functional Testing}

Functional testing verifies end-to-end capabilities from the MCP client and developer perspective against the requirements in \tabref{tab:fr-m12} and \tabref{tab:fr-m34}.

\textbf{Functional Testing 1:} Core MCP memory storage, supersession, RRF search, time travel, and audit verification, as shown in \tabref{tab:ft1}.\\
\textbf{Testing Objective:} To confirm that conversational insights are sanitized, embedded, superseded non-destructively when architecture evolves, retrieved without stale leakage, and cryptographically verified.

\begin{testtable}{Functional test cases of core Persyst MCP MVP workflows}{tab:ft1}
  1. & Save conversation insights (FR1.3) & 2 insights: Vue 3 decision and getUserById 60/min & Stores 2 active rows with 384-d vectors & stored\_count = 2; valid\_until = NULL & Pass \\ \hline
  2. & Automatic supersession (FR3.1) & Insight: Frontend migrated to React 19 & Closes valid\_until on Vue 3; logs contradiction & superseded\_count = 1; Vue 3 archived & Pass \\ \hline
  3. & Current-state RRF search (FR2.3, FR2.4) & Query: dashboard framework; mode: rrf & Returns React 19 only; excludes Vue 3 & React 19 ranked \#1; 0\% stale leakage & Pass \\ \hline
  4. & Exact identifier lexical search (FR2.1) & Query: getUserById rate limit; mode: rrf & Matches exact camelCase symbol getUserById & getUserById config ranked \#1 & Pass \\ \hline
  5. & Point-in-time travel (FR2.4) & get\_memories\_\allowbreak as\_of before migration time & Returns Vue 3; excludes React 19 & Returns Vue 3; React 19 excluded & Pass \\ \hline
  6. & Audit chain verification (FR1.4) & verify\_\allowbreak attestation on latest ID & Validates Ed25519 signature and hash chain & valid = true returned & Pass \\ \hline
\end{testtable}

\subsection{Business Rules Testing}\label{sec:brtesting}

The two-stage contradiction and supersession business rule (\texttt{FR3.1}) governs whether an incoming fact closes an existing memory's validity interval or coexists with it. \tabref{tab:dectable} defines the complete reduced decision table covering all five logical rule combinations (\texttt{R1}--\texttt{R5}), and \tabref{tab:brt1} records one concrete test case per rule.

\begin{table}[H]
  \centering
  \caption{Decision table for two-stage contradiction and supersession business rules}
  \label{tab:dectable}
  \begin{tabular}{|L{6.0cm}|c|c|c|c|c|}
    \hline
    \textbf{Conditions / Actions} & \textbf{R1} & \textbf{R2} & \textbf{R3} & \textbf{R4} & \textbf{R5} \\ \hline
    C1: Stage-1 Cosine Similarity $> \tau$ & No & Yes & Yes & Yes & Yes \\ \hline
    C2: Shared Subject Token Overlap $\ge 0.30$ & -- & No & Yes & Yes & Yes \\ \hline
    C3: Polarity Flip or Antonym Pair Present & -- & -- & Yes & No & No \\ \hline
    C4: Exclusive Slot or Version Value Changed & -- & -- & -- & Yes & No \\ \hline
    \hline
    A1: Keep Existing Memory Active (\texttt{valid\_until = NULL}) & X & X & & & X \\ \hline
    A2: Close Old Interval (\texttt{valid\_until = t\_now}) & & & X & X & \\ \hline
    A3: Log Pair and Reason in \texttt{contradictions} & & & X & X & \\ \hline
  \end{tabular}
\end{table}

\textbf{Business Rules Testing 1:} Decision-table rules \texttt{R1}--\texttt{R5} of \texttt{FR3.1}, as shown in \tabref{tab:brt1}.\\
\textbf{Testing Objective:} To verify that every column of \tabref{tab:dectable} produces the exact expected bi-temporal state transition.

\begin{testtable}{Business rule test cases derived from the supersession decision table}{tab:brt1}
  1. & Rule R1 (low cosine similarity) & Unrelated topic (sim = 0.12) & Keep old memory active (A1) & Old memory remains active & Pass \\ \hline
  2. & Rule R2 (disjoint subject tokens) & Similar phrasing, overlap = 0.10 & Keep old memory active (A1) & Old memory remains active & Pass \\ \hline
  3. & Rule R3 (polarity or antonym flip) & Enabled vs Disabled on same config & Close valid\_until (A2) and log (A3) & Old row closed and logged & Pass \\ \hline
  4. & Rule R4 (slot/version replacement) & Vue 3 vs React 19 on dashboard & Close valid\_until (A2) and log (A3) & Old row closed and logged & Pass \\ \hline
  5. & Rule R5 (elaboration without conflict) & Same subject, added detail only & Keep old memory active (A1) & Both memories stay active & Pass \\ \hline
\end{testtable}

\subsection{Integration Testing}

Integration testing verifies that independent modules exchange data cleanly across process and storage boundaries.

\textbf{Integration Testing 1:} MCP \texttt{stdio} Client $\rightarrow$ Persyst Server (Module~4) $\rightarrow$ Governance and RRF Engine (Modules~2--3) $\rightarrow$ Encrypted SQLite Store (Module~1), as shown in \tabref{tab:it}.\\
\textbf{Testing Objective:} To confirm that Claude Desktop configuration merges safely, MCP handshake instructions arrive properly, and end-to-end tool calls persist across process restarts.

\begin{testtable}{Integration test cases of Claude Desktop and MCP stdio transport}{tab:it}
  1. & Claude Desktop config installer (FR4.1) & Run init --mcp=claude-desktop & Merges persyst entry; keeps user prefs; mode 0600 & Config merged; prefs intact; 0600 set & Pass \\ \hline
  2. & Handshake instructions delivery (M4) & Connect via StdioClient\allowbreak Transport & Server returns 1,860-char auto-save/recall rules & Client receives instructions string & Pass \\ \hline
  3. & Full stdio session (M4 $\rightarrow$ M1--M3) & Save insights, supersede, search RRF, verify audit & All JSON-RPC frames succeed; DB persists & 4/4 E2E assertions passed & Pass \\ \hline
\end{testtable}

\section{Automated Testing}

This section presents the automated test suites executed continuously to guard against regressions across all four modules.

\subsection{Tools Used}

\tabref{tab:tools} summarizes the automated testing frameworks, integration clients, and continuous integration workflows configured in the repository.

\begin{table}[H]
  \centering
  \caption{Tools used}
  \label{tab:tools}
  \footnotesize
  \begin{tabular}{|L{2.8cm}|L{3.8cm}|L{4.2cm}|L{2.6cm}|}
    \hline
    \textbf{Tool Name} & \textbf{Tool Description} & \textbf{Applied on [related test cases / FR / NFR]} & \textbf{Results} \\ \hline
    Node.js Test Runner (\texttt{node:test}) & Built-in assertion and subtest runner executed sequentially via \texttt{run\_\allowbreak sequentially.js} & \texttt{FR1.1}--\texttt{FR4.1}, \texttt{NFR-03}--\texttt{NFR-09} (33 verified tests across core MVP and regression suites) & 33 / 33 Pass \\ \hline
    \texttt{@model\allowbreak context\allowbreak protocol/sdk} Client & Real child-process \texttt{StdioClient\allowbreak Transport} JSON-RPC integration harness & \texttt{UC-01}--\texttt{UC-05} end-to-end Claude Desktop simulation and handshake check & Pass (0 failures) \\ \hline
    GitHub Actions CI & Multi-OS matrix (\texttt{ubuntu}, \texttt{windows}, \texttt{macos} on Node 20 and 22) & Cross-platform build and regression check (\texttt{NFR-09}) & Configured in \texttt{ci.yml} \\ \hline
  \end{tabular}
\end{table}
"""

CHAPTER6_TEX = r"""\chapter{Conclusion and Future Work}\label{ch:conclusion}

This chapter reflects on the achievements completed through the 30\% Final Year Project milestone relative to the objectives established in \chapref{ch:intro} and outlines the planned experimental work and long-term extensions.

\section{Conclusion}

Persyst was motivated by four practical weaknesses in contemporary AI coding assistant workflows: recurring prompt overhead across stateless chat sessions, stale-fact leakage when architectural decisions evolve, lexical blindness of pure dense vector search on exact code identifiers, and confidentiality risks posed by cloud-hosted memory APIs. Through a local-first, single-file AES-256 encrypted SQLite architecture exposed over the open Model Context Protocol (\texttt{stdio}), Persyst eliminates third-party cloud egress while uniting sparse FTS5 BM25 indexing, local 384-dimensional \texttt{all-MiniLM-L6-v2} embeddings, Reciprocal Rank Fusion ($k = 60$), deterministic two-stage contradiction supersession, point-in-time historical queries, and Ed25519 hash-chained retrieval attestations.

At the 30\% evaluation milestone, the complete Software Requirements Specification and Software Design Description covering 100\% of Modules~1--4 have been finalized alongside a working Minimum Viable Product. In alignment with \textbf{OB-1} through \textbf{OB-4}, the MVP connects cleanly with Claude Desktop and MCP IDEs via a single CLI setup command, sends proactive auto-save and auto-recall instructions during the MCP handshake, redacts sensitive credentials prior to persistence, supersedes conflicting framework decisions non-destructively while retaining historical lineage, retrieves exact identifiers and semantic matches via RRF, and passes 33 automated unit, functional, business-rule, and end-to-end stdio integration tests. The primary limitation at this stage is that large-scale quantitative ablation metrics on the 400-commit Express.js corpus remain scheduled for the upcoming 60\% milestone rather than being pre-claimed without verified human labels.

\section{Future Work}

Development beyond the 30\% milestone follows a disciplined two-phase roadmap followed by post-FYP research extensions.

During the upcoming \textbf{60\% milestone}, the team will complete deterministic extraction of 400 non-merge commits from \texttt{expressjs/express} \cite{expressjsrepo}, perform double-verified human annotation of 50 lexical and semantic queries plus verified supersession and elaboration pairs, tune deterministic Stage-2 detector thresholds strictly on the 30\% development split, execute single-command baseline ablations comparing BM25-only, vector-only, and hybrid RRF with 95\% bootstrap confidence intervals, and publish CPU latency and failure-mode analyses.

During the \textbf{100\% milestone}, the team will conduct a 3-task IDE refactoring demonstration comparing stateless versus Persyst-backed coding sessions, finalize empirical results tables in Chapters~4 and~5, and attach the library-verified Turnitin similarity report in \chapref{ch:plagiarism}. Beyond graduation scope, promising technical extensions include multi-hop entity knowledge-graph traversal, cross-agent reputation weighting for multi-agent swarms, and cross-repository generalization benchmarks such as LongMemEval.
"""

CHAPTER7_TEX = r"""%% =====================================================================
%%  CHAPTER 7 -- REFERENCES (generated automatically from references.bib)
%%  Every entry in references.bib is cited explicitly via \cite{key}.
%% =====================================================================
\bibliographystyle{ieeetr}
\bibliography{references}
"""

CHAPTER8_TEX = r"""\chapter{Plagiarism Report}\label{ch:plagiarism}

This chapter contains the official Turnitin similarity report of this thesis,
verified by the COMSATS University Islamabad, Abbottabad Campus library staff.
At the 30\% evaluation stage, this section serves as the designated placeholder
for the final library-verified similarity report prior to 100\% thesis submission.

%% Before final 100% submission, upload turnitin-report.pdf into figures/ and uncomment:
%% \includepdf[pages=-, scale=0.92, pagecommand={\thispagestyle{fyp}}]{turnitin-report.pdf}
"""

REFERENCES_BIB = r"""% =====================================================================
%  References -- IEEE BibTeX entries (every entry cited in Chapters 1-6)
% =====================================================================

@article{packer2023memgpt,
  author  = {Packer, Charles and Wooders, Sarah and Lin, Kevin and Fang, Vivian and Patil, Shishir G. and Stoica, Ion and Gonzalez, Joseph E.},
  title   = {{MemGPT}: Towards {LLMs} as Operating Systems},
  journal = {arXiv preprint arXiv:2310.08560},
  year    = {2023}
}

@article{rasmussen2025zep,
  author  = {Rasmussen, Preston and Paliychuk, Pavlo and Beauvais, Travis and Ryan, Jack and Chalef, Daniel},
  title   = {Zep: A Temporal Knowledge Graph Architecture for Agent Memory},
  journal = {arXiv preprint arXiv:2501.13956},
  year    = {2025}
}

@article{chhikara2025mem0,
  author  = {Chhikara, Prateek and Khant, Dev and Aryan, Saket and Singh, Taranjeet and Yadav, Deshraj},
  title   = {{Mem0}: Building Production-Ready {AI} Agents with Scalable Long-Term Memory},
  journal = {arXiv preprint arXiv:2504.19413},
  year    = {2025}
}

@inproceedings{cormack2009rrf,
  author    = {Cormack, Gordon V. and Clarke, Charles L. A. and Buettcher, Stefan},
  title     = {Reciprocal Rank Fusion Outperforms {Condorcet} and Individual Rank Learning Methods},
  booktitle = {Proc. 32nd Int. ACM SIGIR Conf. Research and Development in Information Retrieval},
  pages     = {758--759},
  year      = {2009}
}

@article{robertson2009bm25,
  author  = {Robertson, Stephen and Zaragoza, Hugo},
  title   = {The Probabilistic Relevance Framework: {BM25} and Beyond},
  journal = {Foundations and Trends in Information Retrieval},
  volume  = {3},
  number  = {4},
  pages   = {333--389},
  year    = {2009}
}

@inproceedings{reimers2019sbert,
  author    = {Reimers, Nils and Gurevych, Iryna},
  title     = {{Sentence-BERT}: Sentence Embeddings Using {Siamese BERT}-Networks},
  booktitle = {Proc. Conf. Empirical Methods in Natural Language Processing (EMNLP-IJCNLP)},
  pages     = {3982--3992},
  year      = {2019}
}

@inproceedings{wang2020minilm,
  author    = {Wang, Wenhui and Wei, Furu and Dong, Li and Bao, Hangbo and Yang, Nan and Zhou, Ming},
  title     = {{MiniLM}: Deep Self-Attention Distillation for Task-Agnostic Compression of Pre-Trained Transformers},
  booktitle = {Advances in Neural Information Processing Systems (NeurIPS)},
  volume    = {33},
  pages     = {5776--5788},
  year      = {2020}
}

@misc{anthropic2025mcp,
  author       = {{Anthropic}},
  title        = {Model Context Protocol ({MCP}) Specification},
  howpublished = {\url{https://modelcontextprotocol.io}},
  note         = {Accessed: 01 December 2026},
  year         = {2025}
}

@misc{anthropic2026claudemem,
  author       = {{Anthropic}},
  title        = {Claude Code and Claude Desktop Memory Documentation},
  howpublished = {\url{https://docs.claude.com}},
  note         = {Accessed: 01 December 2026},
  year         = {2026}
}

@book{snodgrass1999temporal,
  author    = {Snodgrass, Richard T.},
  title     = {Developing Time-Oriented Database Applications in {SQL}},
  publisher = {Morgan Kaufmann},
  address   = {San Francisco, CA, USA},
  year      = {1999}
}

@misc{sqlitefts5,
  author       = {{SQLite Consortium}},
  title        = {{SQLite FTS5} Full-Text Search Extension},
  howpublished = {\url{https://www.sqlite.org/fts5.html}},
  note         = {Accessed: 01 December 2026},
  year         = {2025}
}

@misc{garcia2024sqlitevec,
  author       = {Garcia, Alex},
  title        = {sqlite-vec: A Vector Search {SQLite} Extension That Runs Anywhere},
  howpublished = {\url{https://github.com/asg017/sqlite-vec}},
  note         = {Accessed: 01 December 2026},
  year         = {2024}
}

@misc{expressjsrepo,
  author       = {{Express.js Project}},
  title        = {expressjs/express Source Repository},
  howpublished = {\url{https://github.com/expressjs/express}},
  note         = {Accessed: 01 December 2026},
  year         = {2026}
}

@techreport{rfc8032,
  author      = {Josefsson, Simon and Liusvaara, Ilari},
  title       = {Edwards-Curve Digital Signature Algorithm ({EdDSA})},
  institution = {Internet Engineering Task Force (IETF)},
  type        = {RFC},
  number      = {8032},
  year        = {2017}
}

@book{pressman2020,
  author    = {Pressman, Roger S. and Maxim, Bruce R.},
  title     = {Software Engineering: A Practitioner's Approach},
  edition   = {9th},
  publisher = {McGraw-Hill Education},
  address   = {New York, NY, USA},
  year      = {2020}
}

@book{sommerville2016,
  author    = {Sommerville, Ian},
  title     = {Software Engineering},
  edition   = {10th},
  publisher = {Pearson},
  address   = {Boston, MA, USA},
  year      = {2016}
}

@book{wiegers2013,
  author    = {Wiegers, Karl and Beatty, Joy},
  title     = {Software Requirements},
  edition   = {3rd},
  publisher = {Microsoft Press},
  address   = {Redmond, WA, USA},
  year      = {2013}
}
"""


def build_overleaf_project():
    # Preserve untouched official template assets (styles/comsats-fyp.cls, styles/comsats-logo.jpg, README.md)
    preserved = {}
    for rel in ['styles/comsats-fyp.cls', 'styles/comsats-logo.jpg', 'README.md']:
        p = os.path.join(OVERLEAF_DIR, rel)
        if os.path.exists(p):
            with open(p, 'rb') as f:
                preserved[rel] = f.read()

    if os.path.exists(OVERLEAF_DIR):
        shutil.rmtree(OVERLEAF_DIR)
    for sub in ['figures', 'metadata', 'sections', 'styles']:
        os.makedirs(os.path.join(OVERLEAF_DIR, sub), exist_ok=True)

    if len(preserved) >= 2:
        for rel, data in preserved.items():
            with open(os.path.join(OVERLEAF_DIR, rel), 'wb') as f:
                f.write(data)
    elif os.path.exists(TEMPLATE_ZIP):
        with zipfile.ZipFile(TEMPLATE_ZIP, 'r') as zf:
            zf.extractall(OVERLEAF_DIR)
    else:
        raise FileNotFoundError('COMSATS styles/comsats-fyp.cls not found in overleaf-report/ or TEMPLATE_ZIP')

    # Remove unused sample-figure.jpg from figures/
    sample_fig = os.path.join(OVERLEAF_DIR, 'figures', 'sample-figure.jpg')
    if os.path.exists(sample_fig):
        os.remove(sample_fig)

    # Copy all 16 vector PDF + high-DPI PNG figures into figures/
    for fname in sorted(os.listdir(FIG_DIR)):
        if fname.endswith('.pdf') or fname.endswith('.png'):
            shutil.copy2(os.path.join(FIG_DIR, fname), os.path.join(OVERLEAF_DIR, 'figures', fname))

    writes = {
        os.path.join(OVERLEAF_DIR, 'main.tex'): MAIN_30_TEX,
        os.path.join(OVERLEAF_DIR, 'metadata', 'metadata.tex'): METADATA_TEX,
        os.path.join(OVERLEAF_DIR, 'styles', 'preamble.tex'): PREAMBLE_TEX,
        os.path.join(OVERLEAF_DIR, 'sections', 'frontmatter.tex'): FRONTMATTER_TEX,
        os.path.join(OVERLEAF_DIR, 'sections', 'chapter1.tex'): CHAPTER1_TEX,
        os.path.join(OVERLEAF_DIR, 'sections', 'chapter2.tex'): CHAPTER2_TEX,
        os.path.join(OVERLEAF_DIR, 'sections', 'chapter3.tex'): CHAPTER3_TEX,
        os.path.join(OVERLEAF_DIR, 'sections', 'chapter4.tex'): CHAPTER4_TEX,
        os.path.join(OVERLEAF_DIR, 'sections', 'chapter5.tex'): CHAPTER5_TEX,
        os.path.join(OVERLEAF_DIR, 'sections', 'chapter6.tex'): CHAPTER6_TEX,
        os.path.join(OVERLEAF_DIR, 'sections', 'chapter7.tex'): CHAPTER7_TEX,
        os.path.join(OVERLEAF_DIR, 'sections', 'chapter8.tex'): CHAPTER8_TEX,
        os.path.join(OVERLEAF_DIR, 'references.bib'): REFERENCES_BIB,
    }
    for path, content in writes.items():
        with open(path, 'w', encoding='utf-8') as f:
            f.write(content.lstrip('\n'))

    # Package clean Overleaf-uploadable ZIP (root contains main.tex directly)
    zip_path = os.path.join(BASE_DIR, 'COMSATS_Persyst_FYP_Report_Overleaf.zip')
    with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED) as zf:
        for root, _, files in os.walk(OVERLEAF_DIR):
            for file in sorted(files):
                full = os.path.join(root, file)
                arc = os.path.relpath(full, OVERLEAF_DIR)
                zf.write(full, arc)

    print(f'[OK] Built official COMSATS Overleaf report & ZIP: {zip_path}')


if __name__ == '__main__':
    build_overleaf_project()
