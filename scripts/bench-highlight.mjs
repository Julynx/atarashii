/**
 * @module bench-highlight
 * Benchmark for the editor syntax highlighter (docs/PERFORMANCE_IMPROVEMENT_PLAN.md Section 6).
 * Node-only, no dependencies. Modes:
 *   node scripts/bench-highlight.mjs                -> baseline: full-document + simulated typing benchmarks
 *   node scripts/bench-highlight.mjs --phase-a      -> also measures block-incremental render + byte-identity gate
 *   node scripts/bench-highlight.mjs --verify --phase-a -> fail (exit 1) if block HTML is not byte-identical
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Prism } from "../assets/vendor/prism.mjs";

// Phase-A helpers are optional: the baseline run skips sections 4/5 unless --phase-a is passed.
let splitMarkdownBlocks = null;
let highlightBlocks = null;
try {
  ({ splitMarkdownBlocks, highlightBlocks } = await import(
    "../src/renderer/scripts/highlight-blocks.js"
  ));
} catch (importError) {
  if (process.argv.includes("--phase-a")) {
    throw importError;
  }
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DOC_CANDIDATES = [
  "C:\\Users\\Omega\\Downloads\\1\\libro\\libro.md",
  "D:\\Downloads\\1\\libro\\libro.md",
];

const SYNTHETIC_DOC = (() => {
  const paragraphs = [
    "# Chapter {n}",
    "",
    "Paragraph with **bold text** and *italic text* plus `inline code` and [a link](https://example.com).",
    "",
    "> A blockquote line for filler.",
    "",
    "- List item with `code`",
    "- [x] Completed task",
    "",
    "```python",
    "def filler_{n}(value):",
    "    return value * 2",
    "```",
    "",
    "$e=mc^2$ filler.",
    "",
    "---",
    "",
  ];
  let text = "";
  let index = 0;
  while (text.length < 250_000) {
    text += paragraphs.join("\n").replaceAll("{n}", String(index)) + "\n";
    index += 1;
  }
  return text;
})();

async function loadDocumentText() {
  for (const candidate of DOC_CANDIDATES) {
    try {
      const text = await readFile(candidate, "utf8");
      console.log(`Document: ${candidate} (${text.length} bytes)`);
      return { text, source: candidate };
    } catch {
      // try next candidate
    }
  }
  console.log(`Document: <synthetic fallback> (${SYNTHETIC_DOC.length} bytes)`);
  return { text: SYNTHETIC_DOC, source: "synthetic" };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length * p) / 100))];
}

function timeRuns(run) {
  const samples = [];
  for (let index = 0; index < 20; index += 1) {
    const start = performance.now();
    run();
    samples.push(performance.now() - start);
  }
  return samples;
}

const RUNS = 20;

async function main() {
  const { text, source } = await loadDocumentText();
  const grammar = Prism.languages.markdown;
  const stats = {
    source,
    node: process.version,
    documentBytes: text.length,
  };

  // 1. Full-document highlight cost.
  const fullSamples = timeRuns(() => Prism.highlight(text, grammar, "markdown"));
  stats.fullHighlightMedianMs = median(fullSamples);
  stats.fullHighlightP95Ms = percentile(fullSamples, 95);

  // 2. Simulated typing: highlight(text.slice(0, i)) walking the tail of the document.
  const sliceSamples = [];
  const tailStart = Math.max(0, text.length - 200);
  for (let position = tailStart; position <= text.length; position += 1) {
    const start = performance.now();
    Prism.highlight(text.slice(0, position), grammar, "markdown");
    sliceSamples.push(performance.now() - start);
  }
  stats.perKeystrokeMeanMs = sliceSamples.reduce((a, b) => a + b, 0) / sliceSamples.length;
  stats.perKeystrokeMedianMs = median(sliceSamples);
  stats.perKeystrokeMaxMs = sliceSamples.reduce((a, b) => Math.max(a, b), 0);

  // 3. Per-keystroke edit in the middle of the document: replace one char, re-render.
  const midEditBase = text;
  const midSamples = [];
  for (let index = 0; index < RUNS; index += 1) {
    const edited =
      midEditBase.slice(0, 1000) + String(index) + midEditBase.slice(1001);
    const start = performance.now();
    Prism.highlight(edited, grammar, "markdown");
    midSamples.push(performance.now() - start);
  }
  stats.midEditFullRehighlightMedianMs = median(midSamples);

  // 4. Block-incremental render (post-Phase-A path); requires --phase-a.
  if (process.argv.includes("--phase-a")) {
    const blockSamples = [];
      const htmlByBlockText = new Map();
    for (let index = 0; index < RUNS; index += 1) {
      const edited = midEditBase.slice(0, 1000) + String(index) + midEditBase.slice(1001);
      const start = performance.now();
      highlightBlocks(splitMarkdownBlocks(edited), grammar, 'markdown', htmlByBlockText);
      blockSamples.push(performance.now() - start);
    }
    stats.blockRenderMedianMs = median(blockSamples);
  }

  // 5. Byte-identity gate: concatenated per-block HTML must equal full-document HTML.
  if (process.argv.includes("--phase-a")) {
    const fullHtml = Prism.highlight(text, grammar, "markdown");
    const blockHtml = highlightBlocks(
      splitMarkdownBlocks(text),
      grammar,
      "markdown",
        new Map(),
    ).html;
    stats.byteIdentical = fullHtml === blockHtml;
  }

  console.log(JSON.stringify(stats, null, 2));
  if (process.argv.includes("--verify") && !stats.byteIdentical) {
    console.error("BYTE-IDENTITY GATE FAILED");
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
