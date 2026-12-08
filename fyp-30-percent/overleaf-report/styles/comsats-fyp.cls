%% =====================================================================
%%  comsats-fyp.cls  --  Final Year Project Report Class
%%  Department of Computer Science, COMSATS University Islamabad,
%%  Abbottabad Campus
%%
%%  Implements the departmental "Guidelines for Thesis Formatting"
%%  (Thesis Review Checklist). Checklist item numbers are marked [Cn].
%% =====================================================================
\NeedsTeXFormat{LaTeX2e}
\ProvidesClass{styles/comsats-fyp}[2026/11/06 COMSATS CS FYP Report v1.0]
\LoadClass[12pt,a4paper,oneside]{report}

%% ---------------- Packages ----------------
\RequirePackage[T1]{fontenc}
\RequirePackage{mathptmx}                    % [C1]  Times New Roman, 12 pt
\renewcommand\ttdefault{pcr}                % Courier for code and file names
\RequirePackage[a4paper,margin=1in,
  headheight=15pt]{geometry}                  % [C24] Normal margins (1 inch)
\RequirePackage{setspace}
\RequirePackage{graphicx}
\RequirePackage{amsmath,amssymb}
\RequirePackage{xcolor}
\RequirePackage{titlesec}
\RequirePackage{fancyhdr}
\RequirePackage{tocloft}
\RequirePackage{caption}
\RequirePackage{float}
\RequirePackage{array,booktabs,tabularx,longtable,multirow}
\RequirePackage{enumitem}
\RequirePackage{listings}
\RequirePackage{algorithm}
\RequirePackage[noend]{algpseudocode}
\RequirePackage{etoolbox}
\RequirePackage{pdfpages}
\RequirePackage{environ}
\RequirePackage{framed}

\RequirePackage{cite}
\RequirePackage{url}
\RequirePackage[hidelinks]{hyperref}

\graphicspath{{figures/}{styles/}}

%% ---------------- Spacing ----------------
\setstretch{1.15}                            % [C2]  1.15 line spacing
\setlength{\parindent}{0pt}
\setlength{\parskip}{6pt}
\setlength{\textfloatsep}{14pt plus 2pt}     % [C14] space between figures & text
\setlength{\intextsep}{14pt plus 2pt}
\setlength{\abovedisplayskip}{10pt}          % [C15] space around equations
\setlength{\belowdisplayskip}{10pt}

%% ---------------- Project metadata ----------------
\newcommand\projecttitle[1]{\gdef\@projecttitle{#1}}
\newcommand\degree[1]{\gdef\@degree{#1}}
\newcommand\degreeshort[1]{\gdef\@degreeshort{#1}}
\newcommand\session[1]{\gdef\@session{#1}}
\newcommand\supervisor[1]{\gdef\@supervisor{#1}}
\newcommand\cosupervisor[1]{\gdef\@cosupervisor{#1}}
\newcommand\logofile[1]{\gdef\@logofile{#1}}
\projecttitle{Project Name}
\degree{Bachelor of Science in Computer Science}
\degreeshort{BS (CS)}
\session{20xx--20xx}
\supervisor{Supervisor Name}
\cosupervisor{}
\logofile{comsats-logo}

\newcommand\theprojecttitle{\@projecttitle}
\newcommand\thesupervisor{\@supervisor}
\newcommand\thecosupervisor{\@cosupervisor}
\newcommand\thedegree{\@degree}
\newcommand\thedegreeshort{\@degreeshort}

%% Students:  \addstudent{Name}{CIIT/FA22-BCS-001/ATD}   (1--4 students)
\newcounter{nstudents}
\newcounter{fyp@i}
\newcommand\@studentlist{}      % title-page rows
\newcommand\@studentinline{}    % "A (REG), B (REG) and C (REG)" for approval text
\newcommand\@studentsigs{}      % signature boxes
\newlength\fyp@sigw
\newcommand\addstudent[2]{%
  \stepcounter{nstudents}%
  \gappto\@studentlist{\textbf{#1} & \textbf{#2}\\}%
  \xappto\@studentinline{\noexpand\fyp@sep{\the\value{nstudents}}}%
  \gappto\@studentinline{\textbf{\MakeUppercase{#1} (#2)}}%
  \gappto\@studentsigs{%
    \begin{minipage}[t]{\fyp@sigw}\centering
      \vspace{1.6cm}\rule{0.9\linewidth}{0.4pt}\\ #1\\ #2\end{minipage}\hfill}%
}
%% separator before the n-th name: nothing, ", " or " and "
\newcommand\fyp@sep[1]{\ifnum#1>1 \ifnum#1=\value{nstudents} { and }\else{, }\fi\fi}
\newcommand\studentnames{\@studentinline}
%% 1--2 students: two per row; 3 students: three in one row; 4 students: two rows of two
\newcommand\studentsignatures{%
  \ifnum\value{nstudents}=3 \setlength\fyp@sigw{0.31\textwidth}\else\setlength\fyp@sigw{0.45\textwidth}\fi
  \noindent\@studentsigs\par}

%% ---------------- Logo ----------------
\newcommand\cuilogo[1]{\includegraphics[width=#1]{\@logofile}}

%% ---------------- Title pages ----------------
\renewcommand\maketitle{%
  \hypersetup{pageanchor=false}%
  %% ----- Title page 1 -----
  \begin{titlepage}
    \thispagestyle{empty}\setstretch{1.15}
    \noindent\begin{minipage}[c]{2.6cm}\cuilogo{2.5cm}\end{minipage}%
    \begin{minipage}[c]{0.75\textwidth}
      {\fontsize{16}{20}\selectfont\bfseries COMSATS University Islamabad\\[2pt]
       Abbottabad, Pakistan}
    \end{minipage}
    \vspace{2cm}
    \begin{center}
      {\fontsize{20}{24}\selectfont\bfseries \@projecttitle\par}
      \vspace{1.8cm}
      {\Large\bfseries\itshape By\par}\vspace{0.6cm}
      {\large\begin{tabular}{ll}\@studentlist\end{tabular}\par}
      \vspace{1.6cm}
      {\Large\bfseries\itshape Supervisor\par}\vspace{0.3cm}
      {\large\bfseries \@supervisor\par}
      \ifdefempty{\@cosupervisor}{}{\vspace{0.5cm}
        {\Large\bfseries\itshape Co-Supervisor\par}\vspace{0.3cm}
        {\large\bfseries \@cosupervisor\par}}
      \vspace{1.6cm}
      {\Large\bfseries\itshape \@degree\ (\@session)\par}
      \vfill
      {\bfseries The candidate confirms that the work submitted is their own
       and appropriate credit has been given where reference has been made to
       the work of others.\par}
    \end{center}
  \end{titlepage}
  %% ----- Title page 2 -----
  \begin{titlepage}
    \thispagestyle{empty}\setstretch{1.15}
    \noindent\begin{minipage}[c]{2.6cm}\cuilogo{2.5cm}\end{minipage}%
    \begin{minipage}[c]{0.75\textwidth}
      {\fontsize{16}{20}\selectfont\bfseries COMSATS University Islamabad\\[2pt]
       Abbottabad, Pakistan}
    \end{minipage}
    \vspace{2cm}
    \begin{center}
      {\fontsize{20}{24}\selectfont\bfseries \@projecttitle\par}
      \vspace{1.8cm}
      {\large\bfseries A project presented to\par\vspace{4pt}
       COMSATS University Islamabad, Abbottabad Campus\par}
      \vspace{1.2cm}
      {\large\bfseries In partial fulfillment\par\vspace{4pt}
       of the requirement for the degree of\par}
      \vspace{1.6cm}
      {\Large\bfseries\itshape \@degree\ (\@session)\par}
      \vspace{1.2cm}
      {\large\bfseries By\par}\vspace{0.6cm}
      {\large\begin{tabular}{ll}\@studentlist\end{tabular}\par}
    \end{center}
  \end{titlepage}
  \hypersetup{pageanchor=true}%
}

%% ---------------- Front-matter page headings ----------------
%% [C27] size 14, underline, bold, ALL CAPS, centred
\newcommand\frontheading[1]{%
  {\centering\fontsize{14}{17}\selectfont\bfseries
   \underline{\MakeUppercase{#1}}\par}\vspace{18pt}}
\newcommand\frontpage[1]{%
  \clearpage\sloppy
  \frontheading{#1}}

%% ---------------- Chapter / section headings ----------------
%% [C28] chapter name 18 bold; [C29] H1 14 bold, H2 13 bold, H3 12 bold
\titleformat{\chapter}[hang]                  % "Chapter 1: Introduction" (as in the Word template)
  {\normalfont\fontsize{18}{22}\selectfont\bfseries}
  {Chapter \thechapter:}{0.4em}{}
\titlespacing*{\chapter}{0pt}{0pt}{18pt}
\titleformat{\section}
  {\normalfont\fontsize{14}{17}\selectfont\bfseries}{\thesection}{0.8em}{}
\titleformat{\subsection}
  {\normalfont\fontsize{13}{16}\selectfont\bfseries}{\thesubsection}{0.8em}{}
\titleformat{\subsubsection}                  % 4th level: no number [C25]
  {\normalfont\fontsize{12}{15}\selectfont\bfseries}{}{0pt}{}
\titlespacing*{\section}{0pt}{14pt}{0pt}
\titlespacing*{\subsection}{0pt}{12pt}{0pt}
\titlespacing*{\subsubsection}{0pt}{10pt}{0pt}

%% Headings and body text are all flush with the left margin (no stepped indentation).
\setcounter{secnumdepth}{2}                   % [C25] numbering to 3rd level (1, 1.1, 1.1.1)
\setcounter{tocdepth}{2}

%% Unnumbered chapter (used by references / appendix)
\titleformat{name=\chapter,numberless}[hang]
  {\normalfont\fontsize{18}{22}\selectfont\bfseries}{}{0pt}{}

%% ---------------- Page style ----------------
%% No header or footer text; only a centred page number at the bottom.
\newcommand\hfstyle{\fontsize{11}{13}\selectfont\itshape}
\fancypagestyle{fyp}{%
  \fancyhf{}\fancyfoot[C]{\thepage}%
  \renewcommand\headrulewidth{0pt}\renewcommand\footrulewidth{0pt}}
\fancypagestyle{frontmatter}{%
  \fancyhf{}\fancyfoot[C]{\thepage}%
  \renewcommand\headrulewidth{0pt}\renewcommand\footrulewidth{0pt}}

\newif\if@fypmain
\fancypagestyle{plain}{\if@fypmain\pagestyle{fyp}\else\pagestyle{frontmatter}\fi}

%% Front matter: Roman page numbers (i, ii, iii, ...) from the first page;
%% the two title pages count as i and ii but show no number.
%% Main matter: Arabic page numbers restart at 1 from Chapter 1.
\newcommand\frontmatter{\clearpage\@fypmainfalse
  \pagestyle{frontmatter}\pagenumbering{roman}\setcounter{page}{3}}
\newcommand\mainmatter{\clearpage\@fypmaintrue
  \pagestyle{fyp}\pagenumbering{arabic}}

%% ---------------- ToC / LoF / LoT ----------------
\renewcommand\contentsname{Table of Contents}
\renewcommand\listfigurename{List of Figures}
\renewcommand\listtablename{List of Tables}
\renewcommand\cfttoctitlefont{\hfill\fontsize{14}{17}\selectfont\bfseries\underline}
\renewcommand\cftaftertoctitle{\hfill}
\renewcommand\cftloftitlefont{\hfill\fontsize{14}{17}\selectfont\bfseries\underline}
\renewcommand\cftafterloftitle{\hfill}
\renewcommand\cftlottitlefont{\hfill\fontsize{14}{17}\selectfont\bfseries\underline}
\renewcommand\cftafterlottitle{\hfill}
\setlength\cftbeforetoctitleskip{0pt}
\setlength\cftbeforeloftitleskip{0pt}
\setlength\cftbeforelottitleskip{0pt}
\setlength\cftaftertoctitleskip{18pt}
\setlength\cftafterloftitleskip{18pt}
\setlength\cftafterlottitleskip{18pt}
\renewcommand\cftdotsep{1}            % dense dot leaders, like Word
\renewcommand\cftchapleader{\cftdotfill{\cftdotsep}}
\renewcommand\cftchappresnum{Chapter }  % ToC: "Chapter 1: Introduction"
\renewcommand\cftchapaftersnum{:}
\setlength\cftchapnumwidth{5.6em}
\renewcommand\cftfigpresnum{Figure~}
\renewcommand\cfttabpresnum{Table~}
\renewcommand\cftfigaftersnum{:}
\renewcommand\cfttabaftersnum{:}
\setlength\cftfignumwidth{5.5em}
\setlength\cfttabnumwidth{5em}
\renewcommand\cftfigfont{\itshape}
\renewcommand\cfttabfont{\itshape}
%% Upper-case the titles (C27)
\renewcommand\contentsname{TABLE OF CONTENTS}
\renewcommand\listfigurename{LIST OF FIGURES}
\renewcommand\listtablename{LIST OF TABLES}


%% ToC entries: number and title underlined, as in the Word template
\newcommand\tocul[1]{\underline{\vphantom{Iy}#1}}
\def\tocul@entry#1\@nil{\tocul@split#1\numberline\@@nil}
\def\tocul@split#1\numberline#2\@@nil{%
  \if\relax\detokenize{#2}\relax\tocul{#1}\else\tocul@num#2\@@nil\fi}
\def\tocul@num#1#2\numberline\@@nil{\numberline{\tocul{#1}}\tocul{#2}}
\AtBeginDocument{%
\let\tocul@origtoc\tableofcontents
\renewcommand\tableofcontents{\begingroup
  \let\tocul@cl\contentsline
  \renewcommand\contentsline[4]{\tocul@cl{##1}{\tocul@entry##2\@nil}{##3}{##4}}%
  \tocul@origtoc\endgroup}}

%% ---------------- Captions ----------------
%% [C5] 11 pt italic; [C6] figure caption below; [C10] table caption above
\DeclareCaptionFont{eleven}{\fontsize{11}{13}\selectfont}
\captionsetup{font={eleven,it},labelfont={eleven,it},labelsep=colon,
  justification=centering}
\captionsetup[figure]{position=below,skip=6pt}
\captionsetup[table]{position=above,skip=6pt}
\floatplacement{figure}{H}
\floatplacement{table}{H}
\renewcommand{\topfraction}{0.9}
\renewcommand{\bottomfraction}{0.8}
\renewcommand{\textfraction}{0.07}
\renewcommand{\floatpagefraction}{0.8}
\setcounter{totalnumber}{5}
\setcounter{topnumber}{3}
\setcounter{bottomnumber}{3}
\newcolumntype{L}[1]{>{\raggedright\arraybackslash}p{#1}}
\renewcommand\thefigure{\thechapter.\arabic{figure}}
\renewcommand\thetable{\thechapter.\arabic{table}}
\renewcommand\theequation{\thechapter.\arabic{equation}}   % [C8]
\setlength{\tabcolsep}{6pt}
\renewcommand{\arraystretch}{1.25}

%% Shortcuts for calling in text  [C4][C7][C9][C11]
\newcommand\figref[1]{Figure~\ref{#1}}
\newcommand\tabref[1]{Table~\ref{#1}}
\newcommand\eqnref[1]{Equation~(\ref{#1})}
\newcommand\chapref[1]{Chapter~\ref{#1}}
\newcommand\secref[1]{Section~\ref{#1}}
\newcommand\algoref[1]{Algorithm~\ref{#1}}
\newcommand\appref[1]{Appendix~\ref{#1}}
\newcommand\guidebook{\emph{FYP Report Guidelines}}  % separate document with worked examples

%% ---------------- References as numbered chapter ----------------
\renewcommand\bibname{References}
\patchcmd{\thebibliography}{\chapter*{\bibname}}
  {\chapter{\bibname}}{}{}
\patchcmd{\thebibliography}{\@mkboth{\MakeUppercase\bibname}{\MakeUppercase\bibname}}{}{}{}

%% ---------------- Lists, code ----------------
\setlist{itemsep=2pt,topsep=4pt,leftmargin=*}
\setlist[itemize,1]{label=\textbullet,leftmargin=\dimexpr\leftskip+2em\relax}
\setlist[enumerate,1]{leftmargin=\dimexpr\leftskip+2em\relax}
\definecolor{codegray}{RGB}{245,245,245}
\lstdefinelanguage{json}{string=[s]{"}{"},stringstyle=\color{guideblue},
  literate={:}{{\textcolor{red!70!black}{:}}}1 {,}{{,}}1 {\{}{{\{}}1 {\}}{{\}}}1 {[}{{[}}1 {]}{{]}}1,
  showstringspaces=false}
\lstset{backgroundcolor=\color{codegray},basicstyle=\ttfamily\footnotesize,
  breaklines=true,frame=single,numbers=left,numberstyle=\tiny,
  showstringspaces=false,captionpos=t,tabsize=2}

%% ---------------- Test-case table ----------------
%% Reusable test-case table: \begin{testtable}{caption}{label} rows \end{testtable}
%% Row: No. & Test case/script & Attribute and value & Expected result & Actual result & Pass/Fail \\ \hline
\newenvironment{testtable}[2]{%
  \begin{table}[H]\centering\caption{#1}\label{#2}\small
  \begin{tabular}{|c|L{2.9cm}|L{2.5cm}|L{3.1cm}|L{2.9cm}|c|}
  \hline
  \textbf{No.} & \textbf{Test case/Test script} & \textbf{Attribute and value}
    & \textbf{Expected result} & \textbf{Actual result} & \textbf{Result} \\ \hline}
 {\end{tabular}\end{table}}

%% ---------------- Guideline boxes ----------------
%% Instructions and examples for students are written inside
%%   \begin{guide} ... \end{guide}
%% Put \hideguidelines in main.tex (before \begin{document}) to remove
%% ALL guideline boxes at once before final submission.
\newif\iffyp@hideguide
\newcommand\hideguidelines{\fyp@hideguidetrue}
\definecolor{guideblue}{RGB}{31,56,100}
\definecolor{guidegray}{RGB}{243,245,248}
\newlength\fyp@guidew
\NewEnviron{guide}[1][Guideline (delete before submission)]{%
  \iffyp@hideguide\else
  \par
  \begingroup
  \setlength\fboxsep{4pt}%
  \setlength\OuterFrameSep{0pt}%
  \def\FrameCommand##1{{\color{guideblue}\vrule width 2.5pt}%
    \colorbox{guidegray}{\hspace*{2pt}##1\hspace*{2pt}}}%
  \MakeFramed{\advance\hsize-\width\FrameRestore}%
    \setlength\parskip{5pt}%
    {\small\bfseries\itshape\color{guideblue}#1}\par
    \BODY
  \endMakeFramed
  \endgroup\fi}

%% Scale a diagram down (never up) so that it fits the text width
\newsavebox\fyp@diagbox
\newlength\fyp@diagw
\newcommand\fitdiagram[2][\linewidth]{%
  \setlength\fyp@diagw{#1}%
  \sbox\fyp@diagbox{#2}%
  \ifdim\wd\fyp@diagbox>\fyp@diagw
    \resizebox{\fyp@diagw}{!}{\usebox\fyp@diagbox}%
  \else\usebox\fyp@diagbox\fi}


%% Pre-rendered symbol in a notation table (sources in figures/diagrams/src/sym/)
\newcommand\symimg[1]{\raisebox{-0.5\height}{\includegraphics{diagrams/sym/#1}}}

%% ---------------- Appendix headings ----------------
\g@addto@macro\appendix{%
  \titleformat{\chapter}[hang]
    {\normalfont\fontsize{18}{22}\selectfont\bfseries}
    {Appendix \thechapter:}{0.5em}{}%
  \addtocontents{toc}{\protect\renewcommand\protect\cftchappresnum{Appendix }%
    \protect\setlength{\protect\cftchapnumwidth}{6.2em}}}


%% ---------------- Thesis Review Checklist ----------------
\newcommand\checklistrow[2]{#1 & #2 & & \\ \hline}
\newcommand\thesischecklist{%
  \clearpage\global\leftskip=0pt
  \thispagestyle{empty}%
  \begingroup\setstretch{1.0}\small\renewcommand{\arraystretch}{1.08}\enlargethispage{2.5cm}\vspace*{-1.2cm}
  \noindent\begin{minipage}[c]{2.4cm}\cuilogo{2.2cm}\end{minipage}%
  \begin{minipage}[c]{0.78\textwidth}\centering
    {\large\bfseries COMSATS University Islamabad Abbottabad Campus\\
     Department of Computer Science\par}\vspace{8pt}
    {\bfseries\underline{Guidelines for Thesis Formatting}}
  \end{minipage}\par\vspace{10pt}
  \noindent\begin{tabular}{|c|L{9.0cm}|>{\centering}p{2.1cm}|>{\centering\arraybackslash}p{2.1cm}|}
  \hline
  \textbf{S. No.} & \textbf{Guidelines} & \textbf{Checked by Supervisor Clear/Not Clear}
    & \textbf{Checked by Committee Clear/Not Clear}\\ \hline
  \checklistrow{1}{Normal Text Font: 12 and Times New Roman}
  \checklistrow{2}{Line spacing between normal text is 1.15}
  \checklistrow{3}{References (If required)}
  \checklistrow{4}{References calling in text}
  \checklistrow{5}{Caption Format (size: 11, font: Italic)}
  \checklistrow{6}{Figure numbering \& caption (below the figure).}
  \checklistrow{7}{Figure numbering calling in text}
  \checklistrow{8}{Equation number}
  \checklistrow{9}{Equation numbering calling in text}
  \checklistrow{10}{Table numbering \& caption (on top of the table).}
  \checklistrow{11}{Table calling in text}
  \checklistrow{12}{Ctrl+F and check for double spaces}
  \checklistrow{13}{Figures on top of text}
  \checklistrow{14}{Line spaces between figures and text}
  \checklistrow{15}{Line spaces between equations and text}
  \checklistrow{16}{Figure and Tables should lie inside the page margin.}
  \checklistrow{17}{Figure should be clearly visible.}
  \checklistrow{18}{Equations formatting should be consistent}
  \checklistrow{19}{No bullet list, proper sentences, only used bullets when needed.}
  \checklistrow{20}{No unnecessary capitalization.}
  \checklistrow{21}{Consistent heading size and bullets.}
  \checklistrow{22}{Header \& Footer starts from Chapter \# 1. (size: 11 \& Italic)}
  \checklistrow{23}{``Project Title'' in header \& ``Department of Computer Science'' in footer}
  \checklistrow{24}{Layout Margin should be Normal}
  \checklistrow{25}{Heading numbering up to 3rd level. Use bullets for 4\textsuperscript{th} and onwards.}
  \checklistrow{26}{At least one sentence explanation after every heading.}
  \checklistrow{27}{Format of title pages heading is: size 14, underline, bold, all caps \& center align such as TABLE OF CONTENTS etc.}
  \checklistrow{28}{Format of chapter name heading is: size: 18 \& bold}
  \checklistrow{29}{Heading 1 size: 14 \& bold. H2 size: 13 \& bold. H3 size: 12 \& bold.}
  \checklistrow{30}{Proper indent should be used with heading and text.}
  \end{tabular}\par
  \vspace{1.4cm}
  \noindent\begin{tabular*}{\textwidth}{@{}l@{\extracolsep{\fill}}cc@{}}
    Note: These guidelines must be attached at the end of thesis.
      & \rule{3cm}{0.4pt} & \rule{3cm}{0.4pt}\\
    & Supervisor Sign & Committee Sign
  \end{tabular*}\par
  \endgroup
}

\endinput
