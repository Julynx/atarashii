/**
 * @module editor-search
 * Document text search controller wiring the search dialog UI to a CodeMirror
 * editor: query execution, match counting and navigation, case sensitivity,
 * and full-match decoration rendering in the editor itself.
 */

import {
  Decoration,
  EditorSelection,
  EditorView,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from "../../../assets/vendor/codemirror.mjs";

/**
 * Effect carrying the prebuilt match decoration set into the editor state.
 */
const setSearchMatchDecorations = StateEffect.define();

const searchMatchDecoration = Decoration.mark({ class: "cm-search-match" });
const activeSearchMatchDecoration = Decoration.mark({
  class: "cm-search-match cm-search-match-active",
});

/**
 * State field holding the match decoration set; replays position mapping on
 * document changes so highlights follow edits while the dialog is open.
 */
const searchMatchField = StateField.define({
  create() {
    return Decoration.none;
  },
  update(decorations, transaction) {
    const decorationsEffect = transaction.effects.find((effect) =>
      effect.is(setSearchMatchDecorations),
    );
    if (decorationsEffect) {
      return decorationsEffect.value;
    }
    if (transaction.docChanged) {
      return decorations.map(transaction.changes);
    }
    return decorations;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/**
 * Creates the editor search controller.
 * @param {{view: EditorView, getDocumentText: Function, focus: Function}} editorAccessor - Editor access surface.
 * @param {Function} [onOpenDialog] - Optional callback invoked when the search dialog opens.
 * @returns {object} Search controller interface.
 */
export function createEditorSearch(editorAccessor, onOpenDialog) {
  const toggleButton = document.getElementById("editor-search-toggle-button");
  const searchDialog = document.getElementById("editor-search-dialog");
  const searchInput = document.getElementById("editor-search-input");
  const clearButton = document.getElementById("editor-search-clear-button");
  const caseButton = document.getElementById("editor-search-case-button");
  const counterLabel = document.getElementById("editor-search-counter");
  const prevButton = document.getElementById("editor-search-prev-button");
  const nextButton = document.getElementById("editor-search-next-button");
  const closeButton = document.getElementById("editor-search-close-button");

  let isCaseSensitive = false;
  let matches = [];
  let activeMatchIndex = -1;

  /**
   * Determines whether the search dialog is currently open.
   * @returns {boolean} Open state.
   */
  function isDialogOpen() {
    return !searchDialog.hidden;
  }

  /**
   * Collects every occurrence of the query in the document content.
   * @param {string} documentContent - Document source text.
   * @param {string} rawQuery - Search query.
   * @param {boolean} caseSensitive - Whether matching is case-sensitive.
   * @returns {Array<{start: number, end: number}>} Match ranges.
   */
  function findMatches(documentContent, rawQuery, caseSensitive) {
    const targetHaystack = caseSensitive ? documentContent : documentContent.toLowerCase();
    const targetNeedle = caseSensitive ? rawQuery : rawQuery.toLowerCase();

    const collectedMatches = [];
    let searchStartIndex = 0;

    while (searchStartIndex < targetHaystack.length) {
      const occurrenceIndex = targetHaystack.indexOf(targetNeedle, searchStartIndex);
      if (occurrenceIndex === -1) {
        break;
      }

      collectedMatches.push({
        start: occurrenceIndex,
        end: occurrenceIndex + targetNeedle.length,
      });

      searchStartIndex = occurrenceIndex + Math.max(1, targetNeedle.length);
    }

    return collectedMatches;
  }

  /**
   * Builds the decoration set describing all matches and the active one.
   * @returns {DecorationSet} Match decorations, or Decoration.none when closed/empty.
   */
  function collectMatchDecorations() {
    if (searchDialog.hidden || matches.length === 0) {
      return Decoration.none;
    }

    const decorationBuilder = new RangeSetBuilder();
    for (let index = 0; index < matches.length; index += 1) {
      const match = matches[index];
      decorationBuilder.add(
        match.start,
        match.end,
        index === activeMatchIndex ? activeSearchMatchDecoration : searchMatchDecoration,
      );
    }
    return decorationBuilder.finish();
  }

  /**
   * Publishes the current match decorations into the editor state.
   * @returns {void}
   */
  function publishMatchDecorations() {
    const editorView = editorAccessor.view;
    if (!editorView) {
      return;
    }
    editorView.dispatch({
      effects: setSearchMatchDecorations.of(collectMatchDecorations()),
    });
  }

  /**
   * Updates the coincidence counter display.
   * @returns {void}
   */
  function updateCounter() {
    counterLabel.textContent =
      matches.length === 0 ? "0 / 0" : `${activeMatchIndex + 1} / ${matches.length}`;
  }

  /** Margin in pixels beyond which a match counts as outside the comfortable view. */
  const COMFORT_MARGIN_PIXELS = 40;

  /**
   * Selects the match at the given index; scrolls it into view only when it
   * sits outside the comfortable viewport band, matching the previous
   * textarea overlay behavior.
   * @param {number} index - Match index.
   * @returns {void}
   */
  function selectMatch(index) {
    const match = matches[index];
    if (!match) {
      return;
    }

    const editorView = editorAccessor.view;
    const transaction = {
      selection: EditorSelection.range(match.start, match.end),
    };

    const blockInfo = editorView.lineBlockAt(match.start);
    const currentScrollTop = editorView.scrollDOM.scrollTop;
    const visibleViewportHeight = editorView.scrollDOM.clientHeight;
    const isComfortablyVisible =
      blockInfo.top >= currentScrollTop + COMFORT_MARGIN_PIXELS &&
      blockInfo.top + blockInfo.height <=
        currentScrollTop + visibleViewportHeight - COMFORT_MARGIN_PIXELS;

    if (!isComfortablyVisible) {
      transaction.effects = EditorView.scrollIntoView(match.start, {
        y: "center",
      });
    }

    editorView.dispatch(transaction);
  }

  /**
   * Executes the search query across the current document content.
   * @returns {void}
   */
  function executeSearch() {
    const rawQuery = searchInput.value;
    clearButton.hidden = rawQuery.length === 0;

    matches =
      rawQuery.length === 0
        ? []
        : findMatches(editorAccessor.getDocumentText(), rawQuery, isCaseSensitive);
    activeMatchIndex = matches.length === 0 ? -1 : 0;

    updateCounter();
    publishMatchDecorations();
    selectMatch(activeMatchIndex);
  }

  /**
   * Navigates to the next search coincidence.
   * @returns {void}
   */
  function navigateNext() {
    if (matches.length === 0) {
      return;
    }
    activeMatchIndex = (activeMatchIndex + 1) % matches.length;
    updateCounter();
    publishMatchDecorations();
    selectMatch(activeMatchIndex);
  }

  /**
   * Navigates to the previous search coincidence.
   * @returns {void}
   */
  function navigatePrevious() {
    if (matches.length === 0) {
      return;
    }
    activeMatchIndex = (activeMatchIndex - 1 + matches.length) % matches.length;
    updateCounter();
    publishMatchDecorations();
    selectMatch(activeMatchIndex);
  }

  /**
   * Clears all search highlights and resets coincidence counter.
   * @returns {void}
   */
  function clearHighlights() {
    matches = [];
    activeMatchIndex = -1;
    updateCounter();
    publishMatchDecorations();
  }

  /**
   * Displays the search dialog and focuses the query input.
   * @returns {void}
   */
  function openDialog() {
    if (typeof onOpenDialog === "function") {
      onOpenDialog();
    }
    searchDialog.hidden = false;
    toggleButton.classList.add("active");
    searchInput.focus();
    searchInput.select();
    executeSearch();
  }

  /**
   * Hides the search dialog and removes active highlights.
   * @returns {void}
   */
  function closeDialog() {
    searchDialog.hidden = true;
    toggleButton.classList.remove("active");
    clearHighlights();
    editorAccessor.focus();
  }

  toggleButton.addEventListener("click", () => {
    if (searchDialog.hidden) {
      openDialog();
    } else {
      closeDialog();
    }
  });

  searchInput.addEventListener("input", executeSearch);

  clearButton.addEventListener("click", () => {
    searchInput.value = "";
    executeSearch();
    searchInput.focus();
  });

  caseButton.addEventListener("click", () => {
    isCaseSensitive = !isCaseSensitive;
    caseButton.classList.toggle("active", isCaseSensitive);
    caseButton.setAttribute("aria-pressed", isCaseSensitive ? "true" : "false");
    executeSearch();
  });

  prevButton.addEventListener("click", navigatePrevious);
  nextButton.addEventListener("click", navigateNext);
  closeButton.addEventListener("click", closeDialog);

  searchDialog.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeDialog();
    }
  });

  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (event.shiftKey) {
        navigatePrevious();
      } else {
        navigateNext();
      }
    }
  });

  window.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
      const mainScreenElement = document.getElementById("screen-main");
      if (mainScreenElement && !mainScreenElement.hidden) {
        event.preventDefault();
        openDialog();
      }
    }
  });

  return {
    openDialog,
    closeDialog,
    refreshSearch() {
      if (isDialogOpen()) {
        executeSearch();
      }
    },
    clearHighlights,
    isDialogOpen,
    getMatchCount() {
      return matches.length;
    },
    getActiveIndex() {
      return activeMatchIndex;
    },
  };
}

export { searchMatchField };
