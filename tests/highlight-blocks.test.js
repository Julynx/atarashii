/**
 * @module highlight-blocks-test
 * Verifies that block-incremental Markdown highlighting is byte-identical to
 * full-document highlighting, including constructs that span blank lines.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");

let moduleUnderTest = null;

async function loadModule() {
  if (moduleUnderTest === null) {
    moduleUnderTest = await import("../src/renderer/scripts/highlight-blocks.js");
  }
  return moduleUnderTest;
}

async function loadPrism() {
  const prismModule = await import("../assets/vendor/prism.mjs");
  return prismModule.Prism;
}

const ADVERSARIAL_DOCUMENTS = {
  "basic blocks": [
    "# Title",
    "",
    "Paragraph with **bold** and `code`.",
    "",
    "- item one",
    "- item two",
    "",
  ].join("\n"),

  "fenced code with blank lines": [
    "Paragraph before.",
    "",
    "```python",
    "def main():",
    "",
    "    pass",
    "",
    "```",
    "",
    "Paragraph after.",
    "",
  ].join("\n"),

  "fence with info string and indented close": [
    "```js",
    "const value = 1;",
    "   ```",
    "",
    "done",
    "",
  ].join("\n"),

  "unterminated fence at end of document": [
    "Intro paragraph.",
    "",
    "```text",
    "never closed content",
    "more content",
  ].join("\n"),

  "math spanning blank lines": [
    "Before math.",
    "",
    "$$",
    "a + b = c",
    "",
    "d + e = f",
    "$$",
    "",
    "After math.",
    "",
  ].join("\n"),

  "inline math with escaped dollars": [
    "Escaped \\$\$ not math.",
    "",
    "Real $x+y$ math.",
    "",
  ].join("\n"),

  "link wrapped across blank line": [
    "See [the long label",
    "",
    "continues here](https://example.com) for details.",
    "",
    "Normal paragraph.",
    "",
  ].join("\n"),

  "unclosed bracket then closed on later line": [
    "Start [broken",
    "",
    "still open",
    "closed now] end.",
    "",
    "Next.",
    "",
  ].join("\n"),

  "escaped heading after paragraph": [
    "Paragraph line.",
    "\\## Not a heading",
    "",
    "## Real heading",
    "",
  ].join("\n"),

  "document without trailing newline": ["# A", "", "Text."].join("\n"),

  "empty document": "",

  "only blank lines": "\n\n\n\n",

  "setext-like colon line": [
    "Text with colon:",
    "",
    "https://example.com/after/blank",
    "",
  ].join("\n"),

  "four space indented fence stays paragraph": [
    "    ```not a fence opener",
    "",
    "paragraph",
    "",
  ].join("\n"),

  "crlf line endings":
    "# Title\r\n\r\nParagraph one.\r\n\r\n```python\r\ncode\r\n```\r\n\r\nEnd.\r\n",
};

async function assertByteIdentity(documentText) {
  const { splitMarkdownBlocks, highlightBlocks } = await loadModule();
  const Prism = await loadPrism();

  const blocks = splitMarkdownBlocks(documentText);
  const reassembled = blocks.map((block) => block.text).join("");
  assert.equal(
    reassembled,
    documentText,
    "block texts must concatenate back to the original document",
  );

  const fullHtml = Prism.highlight(documentText, Prism.languages.markdown, "markdown");
  const blockHtml = highlightBlocks(
    blocks,
    Prism.languages.markdown,
    "markdown",
    new Map(),
  ).html;
  assert.equal(blockHtml, fullHtml);
}

describe("Highlight Blocks (Phase A)", () => {
  it("is byte-identical to full-document highlighting on adversarial markdown", async () => {
    for (const [name, documentText] of Object.entries(ADVERSARIAL_DOCUMENTS)) {
      await assertByteIdentity(documentText);
    }
  });

  it("is byte-identical on the real large test document when present", async () => {
    const candidates = [
      "C:\\Users\\Omega\\Downloads\\1\\libro\\libro.md",
      "D:\\Downloads\\1\\libro\\libro.md",
    ];
    let documentText = null;
    for (const candidate of candidates) {
      try {
        documentText = await readFile(candidate, "utf8");
        break;
      } catch {
        // candidate unavailable; try next
      }
    }
    if (documentText === null) {
      console.log("large test document not present; skipping");
      return;
    }
    await assertByteIdentity(documentText);
  });

  it("reuses memoized block HTML across renders with an unchanged block", async () => {
    const { splitMarkdownBlocks, highlightBlocks } = await loadModule();
    const Prism = await loadPrism();

    const htmlByBlockText = new Map();
    const before = ["# Title", "", "Paragraph.", ""].join("\n");
    highlightBlocks(
      splitMarkdownBlocks(before),
      Prism.languages.markdown,
      "markdown",
      htmlByBlockText,
    );
    const entryCountBefore = htmlByBlockText.size;

    const after = ["# Title", "", "Paragraph edited.", ""].join("\n");
    const result = highlightBlocks(
      splitMarkdownBlocks(after),
      Prism.languages.markdown,
      "markdown",
      htmlByBlockText,
    );

    assert.equal(htmlByBlockText.size, entryCountBefore + 1);
    const expectedUnchanged = Prism.highlight(
      "# Title\n\n",
      Prism.languages.markdown,
      "markdown",
    );
    assert.equal(result.htmlList[0], expectedUnchanged);
  });

  it("keeps every construct that can span a blank line inside one block", async () => {
    const { splitMarkdownBlocks } = await loadModule();

    // When nothing follows the construct, the whole document is one block.
    const fenceDocument = ["```", "a", "", "b", "```", ""].join("\n");
    const fenceBlocks = splitMarkdownBlocks(fenceDocument);
    assert.equal(fenceBlocks.length, 1);
    assert.equal(fenceBlocks[0].text, "```\na\n\nb\n```\n");

    const mathDocument = ["$$", "a", "", "b", "$$", ""].join("\n");
    const mathBlocks = splitMarkdownBlocks(mathDocument);
    assert.equal(mathBlocks.length, 1);
    assert.equal(mathBlocks[0].text, "$$\na\n\nb\n$$\n");

    const linkDocument = ["[x", "", "y](url)", ""].join("\n");
    const linkBlocks = splitMarkdownBlocks(linkDocument);
    assert.equal(linkBlocks.length, 1);
    assert.equal(linkBlocks[0].text, "[x\n\ny](url)\n");

    // The construct block also swallows a directly following blank line;
    // later paragraphs split normally.
    const fenceThenParagraph = [
      "```",
      "a",
      "",
      "b",
      "```",
      "",
      "after",
      "",
    ].join("\n");
    const splitBlocks = splitMarkdownBlocks(fenceThenParagraph);
    assert.equal(splitBlocks.length, 2);
    assert.equal(splitBlocks[0].text, "```\na\n\nb\n```\n\n");
    assert.equal(splitBlocks[1].text, "after\n");
  });
});