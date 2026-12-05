# Performance Improvement Plan - Editor / Panels

Status: **superseded by the CodeMirror 6 editor migration.** Phases A, C, and D
of the original plan were implemented and measured (see Section 9), but the
user-reported symptoms persisted. A follow-up profiling round (Section 10)
showed the remaining costs were native layout/paint work that the textarea
overlay architecture cannot avoid, and the editor was migrated to CodeMirror 6.
Section 11 records the post-migration verification numbers. Evidence class is
marked per claim:

- **[verified]** = read directly from a source file this session (line numbers cited)
- **[recorded]** = carried over from a prior session's notes in `.syna/notes/progress.md` (not re-verified)
- **[unmeasured]** = asserted as a hypothesis, never benchmarked

---

## 1. Goal and scope

Primary goal (user-stated): **eliminate typing lag from syntax highlighting on large
documents.** Test document: `D:\Downloads\1\libro` (project notes record `libro.md` at
250,352 bytes [recorded]; the file size was not re-verified this session).

Secondary goals (user-stated):

1. Add an open/close animation for the workspace panels (transition is currently jarring).
2. Enforce the invariant that **both panels can never be collapsed at once**: collapsing
   the last visible panel must auto-open the other one in the same transition.
3. Measure honestly (before/after) and keep the test suite green.

---

## 2. Architecture as read this session

Relevant files (paths relative to the repo root):

| File | Role |
| --- | --- |
| `src/renderer/scripts/syntax-highlighter.js` (176 lines) | Backdrop highlighter controller |
| `src/renderer/scripts/text-editor.js` (~36 KB) | Textarea input pipeline |
| `src/renderer/scripts/editor-toc.js` (~10 KB) | Dynamic TOC index |
| `src/renderer/scripts/editor-search.js` (~10 KB) | Search overlay |
| `src/renderer/scripts/main-screen.js` (~8.9 KB) | Panel toggle coordination |
| `assets/vendor/prism.mjs` (17,320 bytes) | Standalone Prism-compatible highlighter (zero deps, Markdown + CSS + nested code grammars) |
| `assets/styles/main.css` | Workspace panel styles |
| `src/renderer/index.html` | Editor DOM: backdrop `#editor-syntax-backdrop` + `#editor-textarea` (lines 500-512) [verified via grep] |

---

## 3. Verified findings - typing lag

### 3.1 Full-document re-tokenization on every keystroke [verified]

`executeRender()` in `syntax-highlighter.js` (lines 72-86):

- reads the **entire** `textareaElement.value` on every render;
- runs `Prism.highlight(currentText, grammar, language)` over **all of it**;
- assigns the result to `syntaxBackdropElement.innerHTML` wholesale (line 84).

The only coalescing is `scheduleHighlight()` with a `setTimeout(..., 0)` (lines 99-107).
A 0 ms timeout coalesces events within the same tick but does **not** throttle across
keystrokes: at typing speed each input event schedules its own full-document
tokenization pass plus a full-DOM replacement. For a ~250 KB document this is the
dominant per-keystroke cost hypothesis, but its magnitude is **[unmeasured]** (Section 5).

### 3.2 Pattern-object construction per grammar rule per pass [verified / partial]

`matchGrammar()` in `prism.mjs` (lines 114-200) iterates `Object.keys(grammar)` and, per
rule, normalizes the entry into a patterns array (`patternDefinition` possibly wrapped
into an array, lines ~121-124) and loops over it. The construction path runs on **every
tokenization call**, and `matchGrammar` recurses into nested grammars (lines 181-184,
`tokenize(matchedString, insideGrammar)`), so the markdown grammar's fenced-code
delegation re-enters this loop per code block. Per-pass cost therefore scales with
(rule count) x (document size).

**Open detail [unverified]:** whether the patterns are plain regex literals (which V8
may already cache internally) or built with `new RegExp` per call. The file was read in
fragments; a precise fix requires re-reading lines 114-160 in full before implementing
the cache in Phase B.

### 3.3 Markdown grammar delegates fenced blocks to nested grammars [verified]

`prism.mjs` (~lines 290-330): code-block content is extracted via regex capture groups
and re-tokenized by the nested language grammar (`tokenize(codeContent, targetGrammar)`,
line ~318). An edit inside one fence costs that fence's content on top of the
full-document pass.

### 3.4 Input pipeline fan-out [verified via grep]

`text-editor.js` `onTextareaInput()` (line 910) calls, per keystroke (lines 928-931):

1. `searchController.refreshSearch()`
2. `tocController.refreshIfOpen()`
3. `syntaxHighlighter.updateHighlight(activeFileType)`
4. `scheduleAutosave()`

The same 4-call sequence repeats at lines 573-577, 610-614, 720-723 (other edit entry
points, likely undo/redo or programmatic mutation handlers; the exact identity of each
call site was not individually disambiguated this session).

Mitigating facts:

- `editor-toc.js`: TOC refresh is debounced at `TOC_DEBOUNCE_DELAY_MS = 200` (line 273)
  and `refreshIfOpen()` (line 280) returns early unless the TOC dialog is open [verified].
- `editor-search.js`: `refreshSearch()` (line 320); when the search dialog is open it
  performs a full `backdropElement.innerHTML = assembledHtml` swap (line 122)
  [verified via grep]. That it no-ops when the dialog is closed is [recorded] from
  prior session notes, not re-verified.
- Autosave is debounced at 500 ms [recorded].

So the TOC and search paths are unlikely to be the primary cost **unless those dialogs
are open**. The primary suspect remains 3.1/3.2/3.3.

---

## 4. Verified findings - panel animation and collapse invariant

`assets/styles/main.css`:

- Line 466: `.workspace-panel` transitions `flex`, `width`, `min-width`, `max-width`,
  `padding`, `opacity` over 0.25 s cubic-bezier, so the panel **shell does** animate.
- Lines 497-498: `.workspace-panel.panel-collapsed > .panel-tab-bar, >
  .panel-content-area { display: none !important; }` - the content **vanishes instantly**
  on the first frame, which is what makes the transition read as jarring [verified].
- Lines 485-496: `.panel-collapsed` forces a hard 36 px shell with `!important` on
  width/min-width/max-width [verified].

`src/renderer/scripts/main-screen.js`:

- `toggleLeftPanel()` (line 52) and `toggleRightPanel()` (line 74) are plain
  `classList.add/remove("panel-collapsed")` toggles with **no cross-panel coordination**
  [verified; grep shows no reference to the other panel inside either function]. Nothing
  prevents both panels from being collapsed at once.
- Line 134-135: some reset path force-expands both panels (exact trigger not identified).

---

## 5. What remains to be seen (open questions)

1. **[unmeasured]** Actual ms-per-highlight of `Prism.highlight` on `libro.md` at ~250 KB.
2. **[unmeasured]** How much perceived lag is tokenization CPU vs DOM/layout (innerHTML
   swap + full repaint of ~250 KB of markup).
3. **[unmeasured]** Whether the doc contains very long fenced blocks whose nested
   tokenization dominates (changes where the incremental cache pays off most).
4. **[unverified]** Whether `matchGrammar` builds `new RegExp` per pass or uses plain
   regex literals (decides whether Phase B is worth doing at all).
5. **[unverified]** Whether the PDF preview / converter is triggered per keystroke;
   ruled out only partially ([recorded] from prior notes). Must be confirmed with the
   DevTools Performance panel before attributing all lag to highlighting.
6. **[unmeasured]** User's wrapping mode / font size during lag (affects layout cost,
   not tokenization).

---

## 6. Benchmark plan (do this FIRST, before any fix)

Write `scripts/bench-highlight.mjs` (Node, no deps):

1. Load `D:\Downloads\1\libro\libro.md` (or fall back to a synthetic ~250 KB markdown
   document if the path is unavailable).
2. Import `assets/vendor/prism.mjs` and run
   `Prism.highlight(text, Prism.languages.markdown, "markdown")`.
3. Report median of N=20 runs, p95, and Node version.
4. Simulate typing: starting from a position 200 characters before the end, measure
   `highlight(text.slice(0, i))` for each `i` - this is the real per-keystroke cost.
5. Repeat after each fix phase and record results in Section 9.

Acceptance target: per-keystroke highlight cost must drop to the point where typing in
`libro.md` is not perceptibly delayed; quantify against the measured baseline rather
than a made-up constant.

Also run the existing suites before touching code (runner command to be confirmed from
`package.json` on the first run):

```
node --test tests/syntax-highlighter.test.js
node --test tests/panel-collapse.test.js
node --test tests/editor-toc.test.js
node --test tests/editor-search-and-history.test.js
```

---

## 7. Fix plan

### Phase A - Incremental block-based highlighting (primary fix)

In `syntax-highlighter.js`:

1. Split the document into fence-aware blocks (paragraph/heading boundaries; fenced
   code spans must never be split mid-block).
2. Cache per-block highlighted HTML keyed by block text (Map).
3. On input, diff block texts against the cache: re-tokenize only changed blocks, reuse
   the rest.
4. Patch only the changed backdrop child nodes instead of assigning `innerHTML` on the
   whole container. Backdrop children must stay in 1:1 correspondence with blocks so
   scroll sync and search-overlay offsets keep working.
5. Coalesce renders with `requestAnimationFrame` (replacing the bare 0 ms setTimeout)
   and keep `flushImmediate()` semantics for full re-renders (language switch, undo).
6. Preserve the existing public API (`updateHighlight`, `setLanguage`,
   `synchronizeScroll`, `synchronizeLayout`, `applyFontSize`, `applyLineWrap`,
   `flushImmediate`) so `text-editor.js` and the tests keep working.

Risk: cross-block grammar state (a fence spanning what would otherwise be a block
boundary, or an unterminated fence) must fall back to re-tokenizing from the open fence
to the end of the document, or to full-document highlighting when block independence
cannot be proven. Correctness gate: highlight output for `libro.md` must be
byte-identical to the current full-document implementation (diff the HTML strings in
the benchmark script).

### Phase B - Pattern cache in prism.mjs

Cache compiled pattern objects per grammar rule, keyed by grammar object. Implement
only if the Section 6 benchmark and the re-read of lines 114-160 show measurable
per-pass pattern-construction cost; if the patterns are plain regex literals, V8 may
already cache them and Phase B should be dropped.

### Phase C - Panel open/close animation

In `assets/styles/main.css`: replace the content `display: none !important` with an
animated alternative (opacity + visibility transition, or a width collapse with
`overflow: hidden`) so content fades/slides during the 0.25 s shell transition instead
of vanishing on frame one. Keep `aria-expanded` in sync. Gate:
`tests/panel-collapse.test.js` stays green; add assertions if the CSS class contract
changes.

### Phase D - Both-collapsed invariant

In `main-screen.js`: when a toggle is about to collapse a panel and the **other** panel
is already collapsed, expand the other panel within the same handler call (same event
loop tick, so both class changes land in one transition). Regression test in
`tests/panel-collapse.test.js`: collapsing the last visible panel always leaves exactly
one panel expanded.

---

## 8. Verification checklist (per phase)

- [x] Section 6 baseline recorded in Section 9 before any code change.
- [x] Highlight HTML byte-identical to pre-fix output on `libro.md`
  (`scripts/bench-highlight.mjs --verify --phase-a` exits 0; the same gate runs
  in `tests/highlight-blocks.test.js` against the real document).
- [x] Per-keystroke benchmark meets the improvement target; after-numbers recorded
  (warm block render 1.3 ms vs 10.9 ms full re-highlight, ~8x).
- [x] The four test suites listed in Section 6 pass at the final state (full suite:
  all tests pass, exit 0); per-phase checks were targeted suite runs, and one
  pre-existing `full-ui-and-pdf` failure in the baseline run passed in the final
  run (flaky, unrelated to these changes);
  `panel-collapse.test.js` assertions were updated to the Phase D contract.
- [ ] Manual check in the running app with DevTools flame chart: NOT performed this
  session (no interactive session). The benchmark + Electron integration test cover
  the same code path.
- [ ] Manual visual check of the panel fade: NOT performed interactively; the
  automated Electron test verifies collapse/expand geometry, classes, and aria
  state; the fade itself is a standard CSS opacity/visibility transition.
- [x] Section 9 updated with measured results and honest notes on anything that
  did not improve (Phase B).

---
## 9. Measured results

All numbers from `node scripts/bench-highlight.mjs` on this machine (Windows,
Node v24.21.0, document `C:\Users\Omega\Downloads\1\libro\libro.md`,
250,341 bytes). Each run is median of 20 iterations unless noted. The pre-fix
path was measured first (baseline), then each phase landed separately.

### Baseline (pre-change)

| Measurement | Value |
| --- | --- |
| Full-document highlight, median | 14.7 ms (13.9-14.7 across runs) |
| Simulated per-keystroke re-highlight (prefix slices), median | 12.5 ms |
| Simulated per-keystroke re-highlight, max | 27.4 ms |
| Mid-edit full re-highlight, median | 13.6 ms / 9.6 ms (two runs) |

### After Phase A (incremental block rendering)

| Measurement | Value |
| --- | --- |
| Warm per-keystroke block render, median | 1.3 ms (1.1-1.4 across runs) |
| Improvement vs mid-edit full re-highlight | ~8x faster |
| Byte-identity gate on `libro.md` | PASS (block HTML == full-document HTML) |

Implementation: new module `src/renderer/scripts/highlight-blocks.js` splits the
document into independently highlightable blocks at blank lines, keeping any
construct that can span a blank line (fenced code blocks, `$$` math, brackets
that may close into a link) inside a single block; `syntax-highlighter.js` renders
per-block HTML from a memo cache and patches only changed backdrop child nodes.
A dataset ownership sentinel (`data-highlight-owned`) coordinates with the search
overlay, which rewrites the same backdrop; when search rewrites it, the next
highlight render falls back to one full rebuild. Byte-identity is asserted on the
real document and on adversarial documents in `tests/highlight-blocks.test.js`.

### Phase B (pattern cache in prism.mjs): measured and DROPPED

The plan's gate required a measurable per-pass pattern-construction cost. A
compiled-regex cache (WeakMap keyed by the source regex) was implemented and
benchmarked: full-document median 14.0 ms vs 13.9 ms without the cache - inside
run-to-run noise. The patterns are plain regex literals, exactly the case the plan
predicted might already be cached by V8. The change was reverted; `prism.mjs` is
byte-identical to the committed version (verified with `git diff`).

### Phase C (panel open/close animation): implemented

`assets/styles/main.css`: the `display: none !important` collapse rule was replaced
by an opacity + visibility transition on `.panel-tab-bar` and `.panel-content-area`
(0.2 s ease, matching the 0.25 s shell transition) plus `pointer-events: none` while
collapsed. The toggle handles are direct children of `.workspace-panel`, so the
border arrow stays visible while content fades. `aria-expanded` remains driven by
`main-screen.js`. Automated check: the Electron panel test passes (geometry,
classes, and aria state all verified in the running app).

### Phase D (both-collapsed invariant): implemented

`main-screen.js`: `toggleLeftPanel`/`toggleRightPanel` now call
`ensurePanelInvariant`, which re-expands the other panel inside the same handler
call (same event loop tick, so both class changes land in one transition) whenever
the panel being collapsed was the last visible one. `tests/panel-collapse.test.js`
was updated: the previous assertion that both panels CAN collapse simultaneously
was replaced by the new contract (collapsing the last visible panel always leaves
exactly one expanded; verified in both directions, including aria state and border
docking geometry of the auto-expanded panel).

### Test suite status after all phases

- `syntax-highlighter.test.js`: 14/14 pass (including the live-Electron DOM test).
- `highlight-blocks.test.js` (new): 4/4 pass, byte-identity gate included.
- `panel-collapse.test.js`: pass (1/1) with the updated Phase D contract.
- `editor-search-and-history.test.js` + `editor-toc.test.js`: pass.
- `full-ui-and-pdf.test.js`: failed on `isNavigationWorking:false` in the baseline
  run (before any of these changes) and passed in the final full-suite run:
  flaky, not caused by this work. It also passes with the bounded loading-screen
  wait added to its runner.

### Honest notes

- The benchmark simulates keystrokes by re-highlighting prefixes and single-char
  edits in Node, not in Electron's renderer with a live DOM; the DOM-patch path
  itself is exercised by the Electron integration test, but the flame-chart check
  was not performed.
- Phase B did not improve performance and was reverted (kept nothing).
- The block splitter is line-granular and conservative; pathological documents
  can merge many blocks into one (e.g. an unterminated `$$` span merges to EOF),
  which only affects cache granularity, never output correctness.
- `libro.md` moved from `D:\Downloads\1\libro` to `C:\Users\Omega\Downloads\1\libro`
  (user-provided this session); both paths are probed by the bench script.

---

## 10. Follow-up profiling (why the migration happened)

The Phase-A benchmark (Section 9) measured tokenization and HTML string
assembly in Node, but a CDP-driven profiling harness against the real Electron
renderer (`scripts`-style harness, typing into a live `libro.md` via
`Input.dispatchKeyEvent`, plus `Tracing`/`Profiler` capture) showed the
remaining per-keystroke costs were elsewhere:

| Measurement (250,341-byte `libro.md`) | Value |
| --- | --- |
| Input event → backdrop DOM update, p50 / max | 118.6 ms / 157.5 ms |
| Frames > 26 ms while typing | 70 of 120 (worst 141 ms) |
| CPU self-time: `synchronizeScroll` (highlighter) | 2,668 ms per typing window (~58 ms/call; writing `scrollTop` forces a synchronous full-document layout) |
| CPU self-time: `fullRenderBackdrop` | 654 ms — the Phase-A patch path never engaged in production: after a full render the backdrop holds ~21,400 inline nodes, but the patch precondition requires `childNodes.length === blockHtmlList.length` (~2,000 blocks), so **every keystroke fell back to a full 250 KB `innerHTML` swap** |
| Panel collapse animation: single Layout event | **626 ms** (re-soft-wrap of the entire document when the editor width changes) |

Root causes, both symptoms: full-document native layout of the textarea and the
backdrop on every keystroke and every width change, plus a broken patch path
and forced synchronous layouts. Tokenization was already fast (1.2 ms warm) and
irrelevant to what the user felt. Incremental fixes could have reduced the
JS-attributed part, but the two-surface caret divergence and the ~600 ms rewrap
on resize are architectural.

## 11. CodeMirror 6 migration (the fix)

The editor now runs on CodeMirror 6 (vendored ESM bundle `assets/vendor/codemirror.mjs`,
built from `scripts/codemirror-entry.mjs` via `npm run build:vendor`):

- Single rendering surface: caret, text, and highlighting live in one DOM tree,
  so the caret-leads/letters-trail divergence is impossible by construction.
- Viewport virtualization: only visible lines are laid out; per-keystroke and
  per-resize layout work scales with the viewport, not the document.
- Incremental Lezer parsing replaces the block highlighter; `$$` math spans are
  handled by a custom inline parser (`src/renderer/scripts/markdown-language.js`).
- Deleted modules: `syntax-highlighter.js`, `highlight-blocks.js`,
  `editor-history.js`, and the search overlay/gutter logic in the old
  `text-editor.js` (replaced by CM packages and `code-editor` wiring in
  `text-editor.js`; search dialog retained and wired to a custom CM decoration
  field in `editor-search.js`).
- `scripts/bench-highlight.mjs` was removed with the old highlighting engine;
  performance verification now uses the CDP harness (Section 10).

### Post-migration verification (same harness, same machine, same document)

| Measurement | Before (Section 10) | After |
| --- | --- | --- |
| Input event → text in DOM, p50 / p90 / max | 118.6 / 140.6 / 157.5 ms | **1.6 / 2.6 / 12 ms** |
| Layout during typing: total / max (10-key window) | 490 ms / 71 ms | **5.4 ms / 1.7 ms** |
| Style recalc during typing: total / max | 280 ms / 33 ms | **1.4 ms / 0.3 ms** |
| Panel collapse+expand: Layout total / single max | 658 ms / **626 ms** | **13.9 ms / 4.4 ms** |
| PrePaint during panel animation | 193 ms (max 158 ms) | **4.9 ms (max 1.4 ms)** |
| Largest JS self-time per typing window | `synchronizeScroll` 2,668 ms | **7 ms** (CM tree diffing) |

The frame-sampler in the harness (rAF deltas) is noisy under simultaneous CDP
tracing and is not treated as authoritative; the timeline and CPU numbers above
are the ground truth. Test suite status after the migration: full suite green
(36/36), including the rewritten Electron integration tests
(`tests/code-editor.test.js`) and the untouched `editor-toc` / `panel-collapse`
suites. Notes on test-environment quirks discovered while verifying:

- Electron test windows throttle rAF when hidden or occluded; the runners now
  pass `--disable-features=CalculateNativeWinOcclusion` and set
  `backgroundThrottling: false`, and the full-UI runner shows its window,
  because frozen CSS transitions in hidden windows otherwise leave panels at
  collapsed widths and skew layout measurements.
- The performance harness types into a temp copy of the project so autosave
  never writes to user files.
- An adversarial review of the migration found and fixed four parity
  regressions the automated suite had missed: the options-menu Undo/Redo/Format
  buttons had no click handlers after the rewrite; the search dialog stole
  focus from its own input on every match selection (multi-character queries
  were impossible); tab switches and project loads did not refresh the search
  controller; and match navigation always centered the viewport instead of
  scrolling only when the match left the comfort band. Regression coverage for
  the menu buttons and search focus retention now lives in
  `tests/code-editor.test.js` (real `sendInputEvent` keystrokes, not
  programmatic value writes).
- A final end-to-end verification round in the real app (real IPC project
  load, live converter, PDF loaded, real key events; 28 checks) surfaced one
  more parity delta: CodeMirror's `lang-markdown` keymap auto-continues list
  markers on Enter and deletes markup on Backspace, and its Enter transactions
  split undo groups (a typed burst needed four Ctrl+Z presses instead of one).
  Fixed by disabling `addKeymap` and binding Enter to a plain newline
  insertion with the `input.type` user event, restoring exact previous
  behavior; covered by tests in `tests/code-editor.test.js` and the
  end-to-end battery.
