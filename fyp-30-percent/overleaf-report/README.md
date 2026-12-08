# COMSATS FYP Report LaTeX Template

**Department of Computer Science — COMSATS University Islamabad, Abbottabad Campus**

This template implements the official departmental **"Guidelines for Thesis Formatting" (Thesis Review Checklist)**. All fonts, line spacing, margins, heading sizes, captions, page numbering, BibTeX IEEE citations, and the final formatting review checklist are pre-configured automatically.

---

## 1. Quick Start in Overleaf

1. Open the shared Overleaf project link (or upload the template `.zip` via **New Project > Upload Project**).
2. If using a shared link, click **Menu** (top-left) > **Copy Project** to create your own editable copy.
3. Verify your Overleaf settings (**Menu > Settings**):
   * **Compiler:** `pdfLaTeX`
   * **Main document:** `main.tex`
4. Click **Recompile** to build the PDF.

---

## 2. Project Folder Structure

Do **not** edit `styles/comsats-fyp.cls`. Edit only your group details in `metadata/metadata.tex`, your sources in `references.bib`, your images in `figures/`, and your report chapters inside `sections/`:

```text
├── main.tex                  # Master file (controls chapter order & final checklist)
├── README.md                 # Student usage guide (this file)
├── references.bib            # BibTeX database for all IEEE references
├── figures/
│   └── sample-figure.jpg     # Store all your figures, diagrams & screenshots here
├── metadata/
│   └── metadata.tex          # Project title, student names, reg. numbers & supervisor
├── sections/
│   ├── frontmatter.tex       # Title pages, Declaration, Approval, Abstract, TOC, LOF, LOT
│   ├── chapter1.tex          # Chapter 1: Introduction and Problem Definition
│   ├── chapter2.tex          # Chapter 2: Requirement Analysis
│   ├── chapter3.tex          # Chapter 3: Design and Architecture
│   ├── chapter4.tex          # Chapter 4: Implementation
│   ├── chapter5.tex          # Chapter 5: Testing and Evaluation
│   ├── chapter6.tex          # Chapter 6: Conclusion and Future Work
│   ├── chapter7.tex          # Chapter 7: References
│   └── chapter8.tex          # Chapter 8: Plagiarism Report
└── styles/
    ├── comsats-fyp.cls       # Official departmental class file (DO NOT EDIT)
    ├── comsats-logo.jpg      # COMSATS University Islamabad logo
    └── preamble.tex          # Extra packages & guideline box toggle
```

---

## 3. Step 1: Enter Your Project & Group Details

Open **`metadata/metadata.tex`** and fill in your project and group information:

```latex
\projecttitle{Your Final Year Project Title}
\degree{Bachelor of Science in Computer Science}   % or Software Engineering
\degreeshort{BS (CS)}                               % or BS (SE)
\session{2022--2026}

% Add 1 to 4 students (delete extra lines if fewer than 3 members):
\addstudent{Student Name 1}{CIIT/SP22-BCS-001/ATD}
\addstudent{Student Name 2}{CIIT/SP22-BCS-002/ATD}
\addstudent{Student Name 3}{CIIT/SP22-BCS-003/ATD}

\supervisor{Dr. Supervisor Name}
\cosupervisor{Co-Supervisor Name}                   % leave {} empty if none
```

Updating `metadata/metadata.tex` automatically populates **Title Page 1**, **Title Page 2**, **Declaration**, **Certificate of Approval**, **Acknowledgement**, and **signature blocks** for 1–4 group members.

---

## 4. Step 2: Write Chapters & Hide Guideline Boxes

Each file inside `sections/` contains grey **Guideline** boxes (`\begin{guide} ... \end{guide}`) with instructions and worked examples based on a sample *Cafeteria Ordering System (COS)*.

* **While writing:** Write your own text *outside* the `\begin{guide} ... \end{guide}` boxes.
* **Before final submission:** Open **`styles/preamble.tex`** and uncomment `\hideguidelines` (remove the leading `%` sign):

```latex
\hideguidelines
```

Recompiling hides every grey guideline box across the entire document automatically.

---

## 5. Step 3: Adding Figures, Tables, Equations & Test Cases

### Adding Figures
1. Upload your images (`.png`, `.jpg`, or `.pdf`) into the **`figures/`** folder.
2. Insert them using only the filename (the `figures/` folder is already configured in `\graphicspath`):

```latex
\begin{figure}[H]
  \centering
  \includegraphics[width=0.8\textwidth]{your-diagram.png}
  \caption{Descriptive caption placed below the figure.}
  \label{fig:your_diagram}
\end{figure}
```

* Call figures in text using `\figref{fig:your_diagram}` (renders as `Figure 1.1`).

### Adding Tables
Use the template's `L{width}` column type for clean left-aligned wrapping text, with captions placed **above** the table:

```latex
\begin{table}[H]
  \centering
  \caption{Descriptive caption placed above the table.}
  \label{tab:your_table}
  \begin{tabular}{|L{3.5cm}|L{10cm}|}
    \hline
    \textbf{Column 1} & \textbf{Column 2} \\ \hline
    Item 1 & Description of item 1. \\ \hline
  \end{tabular}
\end{table}
```

* Call tables in text using `\tabref{tab:your_table}` (renders as `Table 1.1`).

### Adding Test Case Tables (Chapter 5)
The template provides a built-in `testtable` environment for **Chapter 5: Testing and Evaluation**:

```latex
\begin{testtable}{Login Functionality Test Cases}{tab:tc_login}
  1 & Login with valid credentials & Email, Password & Redirects to dashboard & Redirected to dashboard & Pass \\ \hline
  2 & Login with wrong password & Email, Wrong Password & Shows error message & Error displayed & Pass \\ \hline
\end{testtable}
```

### Built-In Cross-Reference Shortcuts
Use these shortcuts anywhere in your text for consistent formatting:
* `\figref{label}` → `Figure 1.1`
* `\tabref{label}` → `Table 2.1`
* `\eqnref{label}` → `Equation (1.1)`
* `\chapref{label}` → `Chapter 1`
* `\secref{label}` → `Section 2.1`

---

## 6. Step 4: Adding References (IEEE BibTeX Format)

All citations and the bibliography in **Chapter 7** are generated automatically in **IEEE format** from **`references.bib`**.

1. Open **`references.bib`** and add entries for your sources (books, journal papers, conference papers, or websites):

```bibtex
@article{ahmed2024,
  author  = {Ahmed, A. and Khan, M.},
  title   = {Smart Campus Ordering Using Cloud Computing},
  journal = {IEEE Access},
  volume  = {12},
  pages   = {45120--45132},
  year    = {2024}
}

@misc{firestore,
  author       = {{Google}},
  title        = {Cloud {Firestore} Documentation},
  howpublished = {\url{https://google.com}},
  note         = {Accessed: 01 December 2026}
}
```

2. Cite sources in your chapters using `\cite{key}` (e.g., `\cite{pressman2020, sommerville2016}`). Do not use author-year citations like `(Ahmed et al., 2024)`.

---

## 7. Step 5: Plagiarism Report & Optional Appendices

* **Chapter 8 (Plagiarism Report):** Upload your library-verified Turnitin similarity report into `figures/` (e.g., `turnitin-report.pdf`) and include it in `sections/chapter8.tex` using:
  ```latex
  \includepdf[pages=-, scale=0.92, pagecommand={\thispagestyle{fyp}}]{turnitin-report.pdf}
  ```
* **Optional Appendices:** To add your own appendix (such as a user manual or survey form), create `sections/appendixA.tex` starting with `\(\chapter{Appendix Title}\)`, then uncomment `\appendix` and `\(\input{sections/appendixA}\)` in **`main.tex`**.

---

## 8. Final Pre-Submission Checklist

* [ ] Group names, registration numbers, supervisor, and project title are updated in `metadata/metadata.tex`.
* [ ] `\hideguidelines` is uncommented in `styles/preamble.tex` so all grey instruction boxes are hidden.
* [ ] Executive Summary is written in paragraphs (no bullets) on a single page, and Abstract is one paragraph (~10 sentences).
* [ ] Every figure and table lies within page margins, has a caption (below figures, above tables), and is referenced in text (`\(\figref{...}\)`, `\(\tabref{...}\)`).
* [ ] All references in `references.bib` are genuine sources you have read and are cited with `\(\cite{...}\)`.
* [ ] The verified Turnitin report is attached in Chapter 8, and the **Guidelines for Thesis Formatting** checklist (`\thesischecklist`) appears as the final page.
