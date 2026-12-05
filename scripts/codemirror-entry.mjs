/**
 * @module codemirror-entry
 * Re-export manifest for the vendored CodeMirror bundle (assets/vendor/codemirror.mjs).
 * Built by scripts/build-codemirror-vendor.mjs; the renderer imports only this bundle,
 * never the node_modules packages directly.
 */

export {
  Compartment,
  EditorSelection,
  EditorState,
  RangeSetBuilder,
  StateEffect,
  StateField,
  Text,
} from "@codemirror/state";

export {
  Decoration,
  EditorView,
  keymap,
  lineNumbers,
} from "@codemirror/view";

export {
  HighlightStyle,
  LanguageDescription,
  LanguageSupport,
  StreamLanguage,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";

export {
  defaultKeymap,
  history,
  historyField,
  historyKeymap,
  indentWithTab,
  redo,
  undo,
} from "@codemirror/commands";

export { markdown } from "@codemirror/lang-markdown";
export { css, cssLanguage } from "@codemirror/lang-css";
export { html, htmlLanguage } from "@codemirror/lang-html";
export { javascript, javascriptLanguage } from "@codemirror/lang-javascript";
export { json, jsonLanguage } from "@codemirror/lang-json";
export { python, pythonLanguage } from "@codemirror/lang-python";
export { shell } from "@codemirror/legacy-modes/mode/shell";

export { tags } from "@lezer/highlight";
export { Tag } from "@lezer/highlight";
