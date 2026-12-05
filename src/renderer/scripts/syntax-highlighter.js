/**
 * @module syntax-highlighter
 * Syntax highlighting coordinator synchronizing styled backdrop tokens with editor textarea.
 * Phase A: renders Markdown incrementally per block (see docs/PERFORMANCE_IMPROVEMENT_PLAN.md).
 */

import { Prism, escapeHtml } from "../../../assets/vendor/prism.mjs";
import { splitMarkdownBlocks, highlightBlocks } from "./highlight-blocks.js";

/**
 * Creates the syntax highlighter controller.
 * @param {HTMLTextAreaElement} textareaElement - Editor textarea element.
 * @param {HTMLElement} syntaxBackdropElement - Syntax backdrop container behind textarea.
 * @returns {object} Syntax highlighter interface.
 */
export function createSyntaxHighlighter(textareaElement, syntaxBackdropElement) {
  let activeLanguage = "markdown";
  let cachedSourceText = null;
  let cachedRenderedHtml = null;
  let renderDebounceTimer = null;
  let cachedBlockHtmlList = null;
  const blockHtmlCache = new Map();
  const MAX_BLOCK_HTML_CACHE_ENTRIES = 4096;

  /**
   * Synchronizes syntax backdrop padding with textarea scrollbar presence.
   * @returns {void}
   */
  function synchronizeLayout() {
    const scrollbarWidth = textareaElement.offsetWidth - textareaElement.clientWidth;
    syntaxBackdropElement.style.paddingRight = `${14 + scrollbarWidth}px`;
  }

  /**
   * Synchronizes syntax backdrop scroll position with textarea scroll position.
   * @returns {void}
   */
  function synchronizeScroll() {
    syntaxBackdropElement.scrollTop = textareaElement.scrollTop;
    syntaxBackdropElement.scrollLeft = textareaElement.scrollLeft;
  }

  /**
   * Generates highlighted HTML string from raw source code and active grammar.
   * @param {string} sourceText - Document raw text content.
   * @param {"markdown" | "css"} language - Target syntax language.
   * @returns {string} Safe syntax-highlighted HTML markup.
   */
  function renderSyntaxHtml(sourceText, language) {
    if (sourceText.length === 0) {
      return "";
    }

    const targetGrammar = Prism.languages[language];
    if (!targetGrammar) {
      const escapedFallback = escapeHtml(sourceText);
      const trailingBreak = sourceText.endsWith("\n") ? "<br>" : "";
      return escapedFallback + trailingBreak;
    }

    try {
      const highlightedMarkup = Prism.highlight(sourceText, targetGrammar, language);
      const trailingBreak = sourceText.endsWith("\n") ? "<br>" : "";
      return highlightedMarkup + trailingBreak;
    } catch (highlightError) {
      console.error(`Syntax highlighting failure for ${language}:`, highlightError);
      const escapedErrorFallback = escapeHtml(sourceText);
      const trailingBreak = sourceText.endsWith("\n") ? "<br>" : "";
      return escapedErrorFallback + trailingBreak;
    }
  }

  /**
   * Builds the per-block highlight HTML list for a Markdown document, or null
   * when the block-incremental path is unavailable and a full render is needed.
   * @param {string} sourceText - Document raw text content.
   * @returns {string[] | null} Per-block HTML strings, or null on failure.
   */
  function buildBlockHtmlList(sourceText) {
    try {
      if (blockHtmlCache.size > MAX_BLOCK_HTML_CACHE_ENTRIES) {
        blockHtmlCache.clear();
      }
      return highlightBlocks(
        splitMarkdownBlocks(sourceText),
        Prism.languages.markdown,
        "markdown",
        blockHtmlCache,
      ).htmlList;
    } catch (blockError) {
      console.error("Block-incremental highlighting failure:", blockError);
      return null;
    }
  }

  /**
   * Reports whether another controller (search overlay) has rewritten the
   * backdrop DOM since the last highlight render.
   * @returns {boolean} Whether the highlighter currently owns the backdrop DOM.
   */
  function ownsBackdropDom() {
    const dataset = syntaxBackdropElement.dataset;
    return typeof dataset === "undefined" || dataset.highlightOwned !== "0";
  }

  /**
   * Marks the backdrop DOM as owned by the highlighter.
   * @returns {void}
   */
  function markBackdropDomOwned() {
    const dataset = syntaxBackdropElement.dataset;
    if (typeof dataset !== "undefined") {
      dataset.highlightOwned = "1";
    }
  }

  /**
   * Creates a detached DOM node for one block of highlighted markup.
   * @param {string} blockHtml - Highlighted HTML markup of a single block.
   * @returns {Node | null} Detached node, or null when the markup is empty.
   */
  function createBackdropNode(blockHtml) {
    if (!createBackdropNode.templateElement) {
      createBackdropNode.templateElement = document.createElement("template");
    }
    createBackdropNode.templateElement.innerHTML = blockHtml;
    return createBackdropNode.templateElement.content.firstChild;
  }

  /**
   * Replaces the whole backdrop content with generated markup.
   * @param {string} generatedHtml - Full highlighted markup.
   * @returns {void}
   */
  function fullRenderBackdrop(generatedHtml) {
    syntaxBackdropElement.innerHTML = generatedHtml;
    markBackdropDomOwned();
    synchronizeScroll();
  }

  /**
   * Updates the backdrop DOM, patching only changed block children when safe.
   * @param {string} generatedHtml - Full highlighted markup for a full rebuild.
   * @param {string[] | null} blockHtmlList - Per-block markup for the patch path.
   * @returns {void}
   */
  function updateBackdropDom(generatedHtml, blockHtmlList) {
    const canPatchChildren =
      blockHtmlList !== null &&
      cachedBlockHtmlList !== null &&
      cachedBlockHtmlList.length === blockHtmlList.length &&
      syntaxBackdropElement.childNodes.length === blockHtmlList.length &&
      typeof syntaxBackdropElement.replaceChild === "function" &&
      ownsBackdropDom();

    if (!canPatchChildren) {
      fullRenderBackdrop(generatedHtml);
      return;
    }

    const childNodes = syntaxBackdropElement.childNodes;
    for (let index = 0; index < blockHtmlList.length; index += 1) {
      if (cachedBlockHtmlList[index] === blockHtmlList[index]) {
        continue;
      }
      const replacementNode = createBackdropNode(blockHtmlList[index]);
      if (replacementNode === null) {
        fullRenderBackdrop(generatedHtml);
        return;
      }
      syntaxBackdropElement.replaceChild(replacementNode, childNodes[index]);
    }
    markBackdropDomOwned();
    synchronizeScroll();
  }

  /**
   * Immediately executes DOM update with highlighted syntax markup.
   * Markdown documents render block-incrementally; other languages render fully.
   * @returns {void}
   */
  function executeRender() {
    synchronizeLayout();

    const currentText = textareaElement.value;
    if (currentText === cachedSourceText && cachedRenderedHtml !== null) {
      return;
    }

    let generatedHtml = null;
    let blockHtmlList = null;

    if (activeLanguage === "markdown" && Prism.languages.markdown) {
      blockHtmlList = buildBlockHtmlList(currentText);
      if (blockHtmlList !== null) {
        generatedHtml = blockHtmlList.join("");
        if (currentText.endsWith("\n")) {
          blockHtmlList[blockHtmlList.length - 1] += "<br>";
          generatedHtml += "<br>";
        }
      }
    }

    if (generatedHtml === null) {
      generatedHtml = renderSyntaxHtml(currentText, activeLanguage);
    }

    updateBackdropDom(generatedHtml, blockHtmlList);

    cachedSourceText = currentText;
    cachedRenderedHtml = generatedHtml;
    cachedBlockHtmlList = blockHtmlList;
  }

  /**
   * Schedules a syntax highlighting update coalesced on the next event loop tick.
   * @param {"markdown" | "css"} [language] - Optional language override.
   * @returns {void}
   */
  function scheduleHighlight(language) {
    if (language && language !== activeLanguage) {
      activeLanguage = language;
      cachedSourceText = null;
      cachedBlockHtmlList = null;
    }

    if (renderDebounceTimer !== null) {
      clearTimeout(renderDebounceTimer);
    }

    renderDebounceTimer = setTimeout(() => {
      renderDebounceTimer = null;
      executeRender();
    }, 0);
  }

  /**
   * Sets the target syntax language and immediately updates highlighting.
   * @param {"markdown" | "css"} nextLanguage - Language to highlight.
   * @returns {void}
   */
  function setLanguage(nextLanguage) {
    if (activeLanguage === nextLanguage && cachedRenderedHtml !== null) {
      return;
    }

    if (renderDebounceTimer !== null) {
      clearTimeout(renderDebounceTimer);
      renderDebounceTimer = null;
    }

    activeLanguage = nextLanguage;
    cachedSourceText = null;
    cachedBlockHtmlList = null;
    executeRender();
  }

  /**
   * Synchronizes font size and calculated line height with syntax backdrop.
   * @param {number} fontSize - Font size in pixels.
   * @param {number} calculatedLineHeight - Line height in pixels.
   * @returns {void}
   */
  function applyFontSize(fontSize, calculatedLineHeight) {
    syntaxBackdropElement.style.fontSize = `${fontSize}px`;
    syntaxBackdropElement.style.lineHeight = `${calculatedLineHeight}px`;
    synchronizeLayout();
  }

  /**
   * Synchronizes line wrapping mode with syntax backdrop.
   * @param {boolean} isLineWrapEnabled - Whether line wrapping is active.
   * @returns {void}
   */
  function applyLineWrap(isLineWrapEnabled) {
    if (isLineWrapEnabled) {
      syntaxBackdropElement.classList.remove("no-wrap");
    } else {
      syntaxBackdropElement.classList.add("no-wrap");
    }
    synchronizeLayout();
  }

  /**
   * Forces an immediate syntax highlight re-render.
   * @returns {void}
   */
  function flushImmediate() {
    if (renderDebounceTimer !== null) {
      clearTimeout(renderDebounceTimer);
      renderDebounceTimer = null;
    }
    executeRender();
  }

  return {
    updateHighlight: scheduleHighlight,
    setLanguage,
    synchronizeScroll,
    synchronizeLayout,
    applyFontSize,
    applyLineWrap,
    flushImmediate,
  };
}
