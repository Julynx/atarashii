/**
 * @module markdown-language
 * CodeMirror language support for the Markdown editor tab: the base markdown
 * grammar, a custom inline parser for $$math$$ spans (matching the previous
 * Prism grammar), and nested highlighters for fenced code blocks.
 */

import {
  LanguageDescription,
  LanguageSupport,
  StreamLanguage,
  Tag,
  css,
  html,
  javascript,
  json,
  markdown,
  python,
  shell,
} from "../../../assets/vendor/codemirror.mjs";

const MATH_OPENING_DELIMITER = "$$";
const MATH_OPENING_DELIMITER_LENGTH = MATH_OPENING_DELIMITER.length;

/**
 * Highlight tag assigned to dollar-dollar math spans; there is no built-in
 * math tag in @lezer/highlight.
 */
const mathTag = Tag.define();

/**
 * Shell language support for fenced code blocks tagged as bash or sh.
 * Legacy shell modes are plain Languages and must be wrapped in a
 * LanguageDescription (see buildCodeLanguageDescriptions).
 */
const shellLanguageSupport = new LanguageSupport(
  StreamLanguage.define(shell),
);

/**
 * Builds LanguageDescription entries for markdown's codeLanguages option.
 * markdown() only accepts LanguageDescription[] in that field, so every
 * nested language support must be wrapped with its fence-info aliases.
 * @param {Array<{name: string, aliases?: string[], support: object}>} languageSpecs - Language support specs.
 * @returns {LanguageDescription[]} Language descriptions for fence matching.
 */
function buildCodeLanguageDescriptions(languageSpecs) {
  return languageSpecs.map((languageSpec) =>
    LanguageDescription.of({
      name: languageSpec.name,
      alias: [...(languageSpec.aliases || []), languageSpec.name],
      support: languageSpec.support,
    }),
  );
}

/**
 * Inline parser for dollar-dollar math spans. Mirrors the previous Prism
 * behavior: an opening `$$` (not escaped by a backslash) starts a math span
 * that runs to the closing `$$`, or to the end of the enclosing inline
 * section (paragraph) when unterminated. Backslash-escaped `$$` delimiters
 * are skipped, as are `$$` sequences inside inline code (inline code content
 * is not passed to inline parsers by the markdown parser).
 * @type {import("@lezer/markdown").InlineParser}
 */
const mathInlineParser = {
  name: "Math",
  parse(inlineContext, next, position) {
    if (
      next !== 36 ||
      inlineContext.char(position + 1) !== 36 ||
      inlineContext.char(position - 1) === 92
    ) {
      return -1;
    }

    const text = inlineContext.text;
    const relativeStart = position - inlineContext.offset;
    let closingIndex = -1;

    for (
      let cursor = relativeStart + MATH_OPENING_DELIMITER_LENGTH;
      cursor <= text.length - MATH_OPENING_DELIMITER_LENGTH;
      cursor += 1
    ) {
      if (text[cursor - 1] === "\\") {
        continue;
      }
      if (
        text[cursor] === "$" &&
        text[cursor + 1] === "$" &&
        text[cursor + 2] !== "$"
      ) {
        closingIndex = cursor;
        break;
      }
    }

    const elementEnd =
      closingIndex === -1
        ? inlineContext.end
        : inlineContext.offset + closingIndex + MATH_OPENING_DELIMITER_LENGTH;

    inlineContext.addElement(inlineContext.elt("Math", position, elementEnd));
    return elementEnd;
  },
};

/**
 * Markdown language configuration with math spans, GitHub-style list and
 * task markers, and nested highlighters for the fenced code languages the
 * previous Prism build supported.
 */
const markdownLanguageSupport = markdown({
  // The markdown keymap (Enter = list continuation, Backspace = markup
  // deletion) is disabled to preserve exact parity with the previous
  // editor's plain-newline Enter and plain-character Backspace behavior.
  addKeymap: false,
  extensions: [
    {
      defineNodes: [{ name: "Math", style: mathTag }],
      parseInline: [mathInlineParser],
    },
  ],
  codeLanguages: buildCodeLanguageDescriptions([
    { name: "python", aliases: ["py"], support: python() },
    { name: "javascript", aliases: ["js", "jsx", "mjs"], support: javascript() },
    { name: "json", support: json() },
    { name: "css", support: css() },
    { name: "html", aliases: ["htm"], support: html() },
    { name: "shell", aliases: ["bash", "sh", "zsh"], support: shellLanguageSupport },
  ]),
});

export { markdownLanguageSupport, mathTag };
