/**
 * @module highlight-blocks
 * Block-level splitting and incremental highlighting for Markdown documents
 * (docs/PERFORMANCE_IMPROVEMENT_PLAN.md Phase A).
 *
 * The document is split into independently highlightable blocks at blank lines.
 * Constructs whose grammar rules can span blank lines are kept inside a single
 * block: fenced code blocks (grammar rule `code-block`), dollar-dollar math
 * spans, and bracket-spanning link candidates. Concatenating the per-block
 * highlight output is byte-identical to highlighting the whole document, which
 * the benchmark script asserts against the real test document.
 */

import { Prism } from "../../../assets/vendor/prism.mjs";

/** Matches a line that opens a fenced code block (mirrors the grammar rule). */
const FENCE_OPEN_PATTERN = /^[ \t]{0,3}`{3,}[ \t]*[a-zA-Z0-9_+\-]*[ \t]*$/;

/** Matches a line that closes a fenced code block (mirrors the grammar rule). */
const FENCE_CLOSE_PATTERN = /^[ \t]{0,3}`{3,}[ \t]*$/;

/**
 * Splits a Markdown document into contiguous independently-highlightable blocks.
 * The block texts always concatenate back to exactly the input text.
 * @param {string} sourceText - Full document source text.
 * @returns {Array<{text: string, start: number, end: number}>} Block records.
 */
export function splitMarkdownBlocks(sourceText) {
  const blocks = [];
  if (sourceText.length === 0) {
    return blocks;
  }

  let blockStart = 0;
  let cursor = 0;
  let fenceOpen = false;
  let mathOpen = false;
  let unclosedBrackets = 0;

  while (cursor < sourceText.length) {
    let lineEnd = sourceText.indexOf("\n", cursor);
    const isLastLine = lineEnd === -1;
    if (isLastLine) {
      lineEnd = sourceText.length;
    }
    const rawLine = sourceText.slice(cursor, lineEnd);
    const lineLength = lineEnd - cursor + (isLastLine ? 0 : 1);

    const trimmedLine = rawLine.trim();
    const startsWithBacktick = trimmedLine.length > 0 && trimmedLine[0] === "`";

    if (fenceOpen) {
      if (FENCE_CLOSE_PATTERN.test(rawLine)) {
        fenceOpen = false;
      }
    } else if (startsWithBacktick && FENCE_OPEN_PATTERN.test(rawLine)) {
      if (cursor > blockStart) {
        blocks.push({
          text: sourceText.slice(blockStart, cursor),
          start: blockStart,
          end: cursor,
        });
        blockStart = cursor;
      }
      fenceOpen = true;
    } else {
      mathOpen = updateMathState(rawLine, mathOpen);
      unclosedBrackets += countBracketDelta(rawLine);
    }

    cursor += lineLength;

    const isBlankLine = trimmedLine.length === 0;
    const canSplitHere =
      !fenceOpen && !mathOpen && unclosedBrackets === 0 && isBlankLine && !isLastLine;

    if (canSplitHere) {
      blocks.push({
        text: sourceText.slice(blockStart, cursor),
        start: blockStart,
        end: cursor,
      });
      blockStart = cursor;
    }
  }

  if (sourceText.length > blockStart) {
    blocks.push({
      text: sourceText.slice(blockStart, sourceText.length),
      start: blockStart,
      end: sourceText.length,
    });
  }
  return blocks;
}

/**
 * Updates the open/closed state of a dollar-dollar math span from one line.
 * @param {string} rawLine - Line content without the trailing newline.
 * @param {boolean} mathOpen - Whether a math span is open before this line.
 * @returns {boolean} Whether a math span is open after this line.
 */
function updateMathState(rawLine, mathOpen) {
  let position = 0;
  let isOpen = mathOpen;
  while (position < rawLine.length) {
    const found = rawLine.indexOf("$$", position);
    if (found === -1) {
      break;
    }
    if (rawLine[found - 1] !== "\\") {
      isOpen = !isOpen;
    }
    position = found + 2;
  }
  return isOpen;
}

/**
 * Counts how many `[` remain unclosed at the end of one line.
 * @param {string} rawLine - Line content without the trailing newline.
 * @returns {number} Change in unclosed bracket depth caused by this line.
 */
function countBracketDelta(rawLine) {
  let depth = 0;
  let position = 0;
  while (position < rawLine.length) {
    const open = rawLine.indexOf("[", position);
    const close = rawLine.indexOf("]", position);
    if (open === -1 && close === -1) {
      break;
    }
    if (open !== -1 && (close === -1 || open < close)) {
      depth += 1;
      position = open + 1;
    } else {
      depth = Math.max(0, depth - 1);
      position = close + 1;
    }
  }
  return depth;
}

/**
 * Highlights each block and returns the concatenated markup plus per-block list.
 * Unchanged block texts reuse memoized HTML from previous renders.
 * @param {Array<{text: string}>} blocks - Blocks from splitMarkdownBlocks.
 * @param {object} grammar - Target language grammar.
 * @param {string} language - Target language name.
 * @param {Map<string, string>} htmlByBlockText - Memo cache keyed by block text.
 * @returns {{htmlList: string[], html: string}} Per-block and joined markup.
 */
export function highlightBlocks(blocks, grammar, language, htmlByBlockText) {
  const htmlList = new Array(blocks.length);
  for (let index = 0; index < blocks.length; index += 1) {
    const blockText = blocks[index].text;
    let blockHtml = htmlByBlockText.get(blockText);
    if (blockHtml === undefined) {
      blockHtml = Prism.highlight(blockText, grammar, language);
      htmlByBlockText.set(blockText, blockHtml);
    }
    htmlList[index] = blockHtml;
  }
  return { htmlList, html: htmlList.join("") };
}