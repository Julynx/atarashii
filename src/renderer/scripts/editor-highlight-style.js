/**
 * @module editor-highlight-style
 * CodeMirror token style mapping for the Markdown and CSS editor tabs.
 * Colors and typography live in assets/styles/syntax-highlighting.css; this
 * module only binds Lezer highlight tags to the corresponding CSS classes so
 * the visual language stays in the stylesheet.
 */

import {
  HighlightStyle,
  Tag,
  syntaxHighlighting,
  tags,
} from "../../../assets/vendor/codemirror.mjs";
import { mathTag } from "./markdown-language.js";

/**
 * Highlight tag for dollar-dollar math spans (shared with markdown-language).
 */
const editorMathTag = mathTag;

/**
 * Binds highlight tags to the token CSS classes declared in
 * syntax-highlighting.css, preserving the previous Prism token palette.
 */
const editorHighlightStyle = HighlightStyle.define([
  { tag: [tags.heading, tags.heading1, tags.heading2, tags.heading3, tags.heading4, tags.heading5, tags.heading6], class: "cm-token-heading" },
  { tag: tags.strong, class: "cm-token-bold" },
  { tag: tags.emphasis, class: "cm-token-italic" },
  { tag: tags.quote, class: "cm-token-blockquote" },
  { tag: tags.monospace, class: "cm-token-code-inline" },
  { tag: tags.list, class: "cm-token-list" },
  { tag: tags.atom, class: "cm-token-task-marker" },
  { tag: editorMathTag, class: "cm-token-math" },
  { tag: tags.link, class: "cm-token-link" },
  { tag: tags.url, class: "cm-token-url" },
  { tag: tags.contentSeparator, class: "cm-token-horizontal-rule" },
  { tag: tags.labelName, class: "cm-token-language-tag" },
  { tag: tags.comment, class: "cm-token-comment" },
  { tag: tags.escape, class: "cm-token-punctuation" },
  { tag: tags.punctuation, class: "cm-token-punctuation" },
  { tag: tags.processingInstruction, class: "cm-token-punctuation" },
  { tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword, tags.definitionKeyword], class: "cm-token-keyword" },
  { tag: tags.operatorKeyword, class: "cm-token-operator" },
  { tag: tags.operator, class: "cm-token-operator" },
  { tag: tags.string, class: "cm-token-string" },
  { tag: tags.character, class: "cm-token-string" },
  { tag: tags.number, class: "cm-token-number" },
  { tag: tags.bool, class: "cm-token-boolean" },
  { tag: tags.variableName, class: "cm-token-variable" },
  { tag: tags.function(tags.variableName), class: "cm-token-function" },
  { tag: tags.propertyName, class: "cm-token-property" },
  { tag: [tags.className, tags.typeName], class: "cm-token-selector" },
  { tag: tags.tagName, class: "cm-token-selector" },
  { tag: tags.attributeName, class: "cm-token-attribute-name" },
  { tag: tags.attributeValue, class: "cm-token-string" },
  { tag: tags.meta, class: "cm-token-atrule" },
  { tag: tags.regexp, class: "cm-token-string" },
  { tag: tags.invalid, class: "cm-token-invalid" },
]);

/**
 * Highlight extension shared by both editor tabs.
 */
const editorHighlightSupport = syntaxHighlighting(editorHighlightStyle);

export { editorHighlightSupport };
