/**
 * @module text-editor
 * Source text editor component on CodeMirror, managing document tabs,
 * indentation, manual formatting, search, undo/redo history, autosave,
 * font zoom, and line wrapping.
 */

import {
  Compartment,
  EditorSelection,
  EditorState,
  EditorView,
  defaultKeymap,
  css,
  history,
  historyField,
  historyKeymap,
  indentUnit,
  indentWithTab,
  keymap,
  lineNumbers,
  redo,
  undo,
} from "../../../assets/vendor/codemirror.mjs";
import { markdownLanguageSupport } from "./markdown-language.js";
import { editorHighlightSupport } from "./editor-highlight-style.js";
import { searchMatchField } from "./editor-search.js";
import { createEditorSearch } from "./editor-search.js";
import { createEditorToc } from "./editor-toc.js";

const AUTOSAVE_DEBOUNCE_MILLISECONDS = 500;
const EDITOR_FONT_FAMILY = 'Consolas, "Courier New", monospace';
const EDITOR_LINE_HEIGHT_RATIO = 1.54;
const MIN_EDITOR_FONT_SIZE = 10;
const MAX_EDITOR_FONT_SIZE = 28;
const DEFAULT_EDITOR_FONT_SIZE = 13;

/**
 * Creates the text editor component.
 * @param {ReturnType<typeof import("./error-modal").createErrorModal>} errorModal - Error modal instance.
 * @returns {{setProject: Function, flushPendingSave: Function, formatDocument: Function, focus: Function, tocController: object, searchController: object}} Text editor controller instance.
 */
export function createTextEditor(errorModal) {
  const mountElement = document.getElementById("editor-code-editor");
  const markdownTabButton = document.getElementById("tab-document-markdown");
  const cssTabButton = document.getElementById("tab-document-css");
  const openAssetsButton = document.getElementById("button-open-assets");
  const saveIndicatorElement = document.getElementById("editor-save-indicator");

  const zoomInButton = document.getElementById("editor-zoom-in-button");
  const zoomOutButton = document.getElementById("editor-zoom-out-button");
  const optionsMenuButton = document.getElementById("editor-options-menu-button");
  const optionsDropdown = document.getElementById("editor-options-dropdown");
  const toggleLineWrapButton = document.getElementById("editor-toggle-linewrap");
  const undoMenuItem = document.getElementById("editor-menu-undo");
  const redoMenuItem = document.getElementById("editor-menu-redo");
  const formatMenuItem = document.getElementById("editor-menu-format");

  let activeFileType = "markdown";
  let currentProjectPath = "";
  let activeMarkdownFileName = "document.md";
  let activeCssFileName = "style.css";
  let currentAssetsDirectoryPath = "";
  let editorFontSize = DEFAULT_EDITOR_FONT_SIZE;
  let isLineWrapEnabled = true;

  let markdownBuffer = "";
  let cssBuffer = "";

  let autosaveTimerIdentifier = null;
  let saveIndicatorHideTimerIdentifier = null;

  let storedEditorStates = null;
  let searchController = null;
  let tocController = null;

  const fontThemeCompartment = new Compartment();
  const wrapCompartment = new Compartment();

  /**
   * Canvas context used to estimate line widths for the content-width
   * computation in no-wrap mode, and to measure the monospace digit width
   * for the line-number gutter sizing.
   */
  const lineWidthCanvas = document.createElement("canvas");
  const lineWidthContext = lineWidthCanvas.getContext("2d");

  /**
   * Measures the monospace character width for the active font size using
   * canvas text measurement.
   * @returns {number} Character width in pixels.
   */
  function measureEditorCharWidth() {
    lineWidthContext.font = `${editorFontSize}px ${EDITOR_FONT_FAMILY}`;
    return lineWidthContext.measureText("0").width;
  }

  /**
   * Sizes the line-number gutter to the document's digit count plus one
   * headroom digit, so growing past a power of ten (line 999 to 1000) does
   * not reflow the editor content mid-editing. The gutter narrows for small
   * documents and widens for large ones.
   * @returns {void}
   */
  function synchronizeGutterWidth() {
    const guttersElement = mountElement.querySelector(".cm-gutters");
    if (!guttersElement) {
      return;
    }
    const headroomDigitCount = String(view.state.doc.lines).length + 1;
    const targetWidth = Math.ceil(headroomDigitCount * measureEditorCharWidth()) + 21;
    const targetWidthStyle = `${targetWidth}px`;
    if (guttersElement.style.width !== targetWidthStyle) {
      guttersElement.style.width = targetWidthStyle;
    }
  }

  /**
   * Pins the horizontal scroll extent to a constant value while scrolling.
   * Without this, CodeMirror only knows the width of lines it has measured,
   * so the horizontal scrollbar grows and shifts while scrolling long
   * documents. The widest line is estimated with canvas text measurement
   * (same font stack, tabs expanded to two columns), plus a slack margin
   * that absorbs estimation error; the extent only changes on document
   * edits, never while scrolling.
   * @returns {void}
   */
  function synchronizeContentWidth() {
    const contentElement = view.contentDOM;
    if (isLineWrapEnabled) {
      contentElement.style.minWidth = "";
      return;
    }

    lineWidthContext.font = `${editorFontSize}px ${EDITOR_FONT_FAMILY}`;
    let maximumLineWidth = 0;
    for (const line of view.state.doc.iterLines()) {
      const expandedLine = line.length > 0 ? line.replace(/\t/g, "  ") : " ";
      const lineWidth = lineWidthContext.measureText(expandedLine).width;
      if (lineWidth > maximumLineWidth) {
        maximumLineWidth = lineWidth;
      }
    }
    contentElement.style.minWidth = `${
      Math.ceil(maximumLineWidth * 1.05) + 64
    }px`;
  }

  let contentWidthSyncTimer = null;

  /**
   * Schedules a debounced content-width resynchronization after edits.
   * @returns {void}
   */
  function scheduleContentWidthSync() {
    if (isLineWrapEnabled) {
      return;
    }
    clearTimeout(contentWidthSyncTimer);
    contentWidthSyncTimer = setTimeout(() => {
      contentWidthSyncTimer = null;
      synchronizeContentWidth();
    }, 250);
  }

  /**
   * Builds the dynamic font metrics theme for the editor.
   * @param {number} fontSize - Editor font size in pixels.
   * @returns {import("../../../assets/vendor/codemirror.mjs").Extension} Font metrics theme extension.
   */
  function createFontMetricsTheme(fontSize) {
    return EditorView.theme({
      "&": {
        fontSize: `${fontSize}px`,
      },
      ".cm-content": {
        lineHeight: `${Math.round(fontSize * EDITOR_LINE_HEIGHT_RATIO)}px`,
      },
      ".cm-gutters": {
        fontSize: `${fontSize}px`,
        lineHeight: `${Math.round(fontSize * EDITOR_LINE_HEIGHT_RATIO)}px`,
      },
    });
  }

  /**
   * Applies line wrap mode as a compartment value.
   * @returns {import("../../../assets/vendor/codemirror.mjs").Extension} Line wrapping extension set.
   */
  function createLineWrapExtension() {
    return isLineWrapEnabled ? EditorView.lineWrapping : [];
  }

  /**
   * Creates a complete editor state for one document tab.
   * @param {string} documentText - Document source text.
   * @param {"markdown" | "css"} languageType - Document language.
   * @returns {EditorState} Editor state for the tab.
   */
  function createEditorState(documentText, languageType) {
    return EditorState.create({
      doc: documentText,
      extensions: [
        editorHighlightSupport,
        searchMatchField,
        languageType === "markdown" ? markdownLanguageSupport : css(),
        history({ newGroupDelay: 400 }),
        indentUnit.of("  "),
        lineNumbers(),
        wrapCompartment.of(createLineWrapExtension()),
        fontThemeCompartment.of(createFontMetricsTheme(editorFontSize)),
        EditorView.updateListener.of(handleViewUpdate),
        keymap.of([
          ...historyKeymap,
          { key: "Mod-y", run: redo },
          {
            key: "Enter",
            run: (editorView) => {
              editorView.dispatch({
                ...editorView.state.replaceSelection("\n"),
                userEvent: "input.type",
              });
              return true;
            },
          },
          ...defaultKeymap,
          indentWithTab,
          {
            key: "Shift-Alt-f",
            run: () => {
              formatActiveDocument();
              return true;
            },
          },
        ]),
      ],
    });
  }

  /**
   * Bridges editor state updates into buffers, autosave, search, TOC, and menu state.
   * @param {import("../../../assets/vendor/codemirror.mjs").ViewUpdate} viewUpdate - Transaction update descriptor.
   * @returns {void}
   */
  function handleViewUpdate(viewUpdate) {
    if (viewUpdate.docChanged) {
      const updatedContent = viewUpdate.state.doc.toString();
      if (activeFileType === "markdown") {
        markdownBuffer = updatedContent;
      } else {
        cssBuffer = updatedContent;
      }

      if (searchController && searchController.isDialogOpen()) {
        searchController.refreshSearch();
      }
      if (tocController) {
        tocController.refreshIfOpen();
      }
      scheduleAutosave();
      scheduleContentWidthSync();
      synchronizeGutterWidth();
    }

    if (viewUpdate.docChanged || viewUpdate.selectionSet) {
      updateMenuState();
    }
  }

  /**
   * Editor access surface shared with the search and TOC controllers.
   */
  const editorAccessor = {
    view: null,
    getDocumentText() {
      return view.state.doc.toString();
    },
    hasFocus() {
      return view.hasFocus;
    },
    focus() {
      view.focus();
    },
    /**
     * Places the caret at a document position and focuses the editor.
     * @param {number} documentPosition - Document offset.
     * @returns {void}
     */
    selectDocumentPosition(documentPosition) {
      view.dispatch({ selection: EditorSelection.cursor(documentPosition) });
      view.focus();
    },
  };

  const view = new EditorView({
    parent: mountElement,
    state: createEditorState("", "markdown"),
  });
  editorAccessor.view = view;

  searchController = createEditorSearch(editorAccessor, () => {
    if (tocController) {
      tocController.closeDialog();
    }
  });

  tocController = createEditorToc(editorAccessor, searchController);

  if (undoMenuItem) {
    undoMenuItem.addEventListener("click", () => {
      undo(view);
      if (optionsDropdown) {
        optionsDropdown.hidden = true;
      }
    });
  }

  if (redoMenuItem) {
    redoMenuItem.addEventListener("click", () => {
      redo(view);
      if (optionsDropdown) {
        optionsDropdown.hidden = true;
      }
    });
  }

  if (formatMenuItem) {
    formatMenuItem.addEventListener("click", () => {
      formatActiveDocument();
      if (optionsDropdown) {
        optionsDropdown.hidden = true;
      }
    });
  }

  /**
   * Animates the editor scroll position with an ease curve.
   * @param {EditorView} editorView - Editor view instance.
   * @param {number} targetScrollTop - Final scroll offset in pixels.
   * @returns {void}
   */
  function scrollToScrollTopSmoothly(editorView, targetScrollTop) {
    const scrollElement = editorView.scrollDOM;
    const startScrollTop = scrollElement.scrollTop;
    const scrollDistance = targetScrollTop - startScrollTop;
    if (scrollDistance === 0) {
      return;
    }

    const scrollDurationMilliseconds = 300;
    const startTime = performance.now();

    function animateScrollStep(currentTime) {
      const linearProgress = Math.min(
        1,
        (currentTime - startTime) / scrollDurationMilliseconds,
      );
      const easedProgress =
        linearProgress < 0.5
          ? 2 * linearProgress * linearProgress
          : 1 - Math.pow(-2 * linearProgress + 2, 2) / 2;
      scrollElement.scrollTop = startScrollTop + scrollDistance * easedProgress;
      if (linearProgress < 1) {
        requestAnimationFrame(animateScrollStep);
      }
    }

    requestAnimationFrame(animateScrollStep);
  }

  /**
   * Synchronizes the enabled states of the dropdown undo and redo buttons.
   * @returns {void}
   */
  function updateMenuState() {
    const historyState = view.state.field(historyField, false);
    const canUndoState = historyState ? historyState.done.length > 0 : false;
    const canRedoState = historyState ? historyState.undone.length > 0 : false;

    if (undoMenuItem) {
      undoMenuItem.disabled = !canUndoState;
    }
    if (redoMenuItem) {
      redoMenuItem.disabled = !canRedoState;
    }
  }

  /**
   * Displays the transient save status indicator.
   * @param {"saving" | "saved"} statusState - Status type.
   * @param {string} statusText - Indicator display message.
   * @returns {void}
   */
  function displaySaveIndicator(statusState, statusText) {
    clearTimeout(saveIndicatorHideTimerIdentifier);
    saveIndicatorElement.className = `save-indicator visible ${statusState}`;
    saveIndicatorElement.textContent = statusText;

    if (statusState === "saved") {
      saveIndicatorHideTimerIdentifier = setTimeout(() => {
        saveIndicatorElement.className = "save-indicator";
      }, 1500);
    }
  }

  /**
   * Persists the active document without modifying editor content.
   * @returns {Promise<void>}
   */
  async function performAutosave() {
    autosaveTimerIdentifier = null;
    displaySaveIndicator("saving", "Saving...");

    const fileTypeToSave = activeFileType;
    const fileNameToSave =
      fileTypeToSave === "markdown" ? activeMarkdownFileName : activeCssFileName;
    const contentToSave =
      fileTypeToSave === "markdown" ? markdownBuffer : cssBuffer;

    try {
      const saveResponse = await window.atarashiiApi.saveProjectDocument({
        projectPath: currentProjectPath,
        fileName: fileNameToSave,
        content: contentToSave,
        fileType: fileTypeToSave,
      });

      if (!saveResponse.ok) {
        displaySaveIndicator("saving", "Save error");
        errorModal.show({
          title: "Save Failure",
          message: saveResponse.error.message,
          stack: saveResponse.error.stack,
        });
        return;
      }

      displaySaveIndicator("saved", "Saved");
    } catch (saveError) {
      displaySaveIndicator("saving", "Save error");
      errorModal.show({
        title: "Unexpected Save Error",
        message: saveError.message,
        stack: saveError.stack,
      });
    }
  }

  /**
   * Schedules a debounced autosave operation.
   * @returns {void}
   */
  function scheduleAutosave() {
    if (!currentProjectPath) {
      return;
    }
    clearTimeout(autosaveTimerIdentifier);
    displaySaveIndicator("saving", "Saving...");
    autosaveTimerIdentifier = setTimeout(() => {
      performAutosave();
    }, AUTOSAVE_DEBOUNCE_MILLISECONDS);
  }

  /**
   * Immediately flushes any pending autosave operation.
   * @returns {Promise<void>}
   */
  async function flushPendingSave() {
    if (autosaveTimerIdentifier) {
      clearTimeout(autosaveTimerIdentifier);
      await performAutosave();
    }
  }

  /**
   * Manually formats the active document and records undo history.
   * @returns {Promise<void>}
   */
  async function formatActiveDocument() {
    if (!currentProjectPath) {
      return;
    }

    const unformattedContent = view.state.doc.toString();
    try {
      const formatResponse = await window.atarashiiApi.formatDocument({
        content: unformattedContent,
        fileType: activeFileType,
      });

      if (!formatResponse.ok) {
        errorModal.show({
          title: "Format Failure",
          message: formatResponse.error.message,
          stack: formatResponse.error.stack,
        });
        return;
      }

      const formattedContent = formatResponse.formattedContent;
      if (formattedContent !== unformattedContent) {
        const previousAnchor = view.state.selection.main.anchor;
        const previousHead = view.state.selection.main.head;
        const formattedLength = formattedContent.length;

        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: formattedContent },
          selection: EditorSelection.range(
            Math.min(previousAnchor, formattedLength),
            Math.min(previousHead, formattedLength),
          ),
        });
      }
    } catch (formatError) {
      errorModal.show({
        title: "Unexpected Format Error",
        message: formatError.message,
        stack: formatError.stack,
      });
    }
  }

  /**
   * Switches the active document tab between Markdown and CSS.
   * @param {"markdown" | "css"} nextFileType - Destination document type.
   * @returns {Promise<void>}
   */
  async function switchTab(nextFileType) {
    if (activeFileType === nextFileType || !storedEditorStates) {
      return;
    }

    await flushPendingSave();

    storedEditorStates[activeFileType] = view.state;
    activeFileType = nextFileType;

    if (activeFileType === "markdown") {
      markdownTabButton.classList.add("active-tab");
      cssTabButton.classList.remove("active-tab");
    } else {
      cssTabButton.classList.add("active-tab");
      markdownTabButton.classList.remove("active-tab");
    }

    view.setState(storedEditorStates[nextFileType]);
    view.dispatch({
      effects: [
        wrapCompartment.reconfigure(createLineWrapExtension()),
        fontThemeCompartment.reconfigure(createFontMetricsTheme(editorFontSize)),
      ],
    });
    synchronizeContentWidth();
    synchronizeGutterWidth();

    if (searchController.isDialogOpen()) {
      searchController.refreshSearch();
    }
    tocController.setVisible(activeFileType === "markdown");
    updateMenuState();
    view.focus();
  }

  if (zoomInButton) {
    zoomInButton.addEventListener("click", () => {
      editorFontSize = Math.min(editorFontSize + 1, MAX_EDITOR_FONT_SIZE);
      applyEditorFontSize();
    });
  }

  if (zoomOutButton) {
    zoomOutButton.addEventListener("click", () => {
      editorFontSize = Math.max(editorFontSize - 1, MIN_EDITOR_FONT_SIZE);
      applyEditorFontSize();
    });
  }

  /**
   * Propagates the current font size into the editor theme.
   * @returns {void}
   */
  function applyEditorFontSize() {
    view.dispatch({
      effects: fontThemeCompartment.reconfigure(
        createFontMetricsTheme(editorFontSize),
      ),
    });
    synchronizeContentWidth();
    synchronizeGutterWidth();
  }

  if (optionsMenuButton && optionsDropdown) {
    optionsMenuButton.addEventListener("click", (clickEvent) => {
      clickEvent.stopPropagation();
      updateMenuState();
      optionsDropdown.hidden = !optionsDropdown.hidden;
    });

    window.addEventListener("click", (windowClickEvent) => {
      if (
        !optionsDropdown.hidden &&
        !optionsDropdown.contains(windowClickEvent.target)
      ) {
        optionsDropdown.hidden = true;
      }
    });
  }

  if (toggleLineWrapButton) {
    toggleLineWrapButton.addEventListener("click", () => {
      isLineWrapEnabled = !isLineWrapEnabled;
      applyLineWrapMode();
    });
  }

  /**
   * Propagates the current line wrap mode into the editor state.
   * @returns {void}
   */
  function applyLineWrapMode() {
    view.dispatch({
      effects: wrapCompartment.reconfigure(createLineWrapExtension()),
    });
    if (toggleLineWrapButton) {
      toggleLineWrapButton.classList.toggle("checked-item", isLineWrapEnabled);
    }
    synchronizeContentWidth();
  }

  markdownTabButton.addEventListener("click", () => {
    switchTab("markdown");
  });

  cssTabButton.addEventListener("click", () => {
    switchTab("css");
  });

  openAssetsButton.addEventListener("click", () => {
    if (currentAssetsDirectoryPath) {
      window.atarashiiApi.openAssetsFolder(currentAssetsDirectoryPath);
    }
  });

  applyLineWrapMode();

  return {
    /**
     * Initializes the editor with project metadata and initial document contents.
     * @param {{projectPath: string, markdownFileName: string, cssFileName: string, assetsPath: string}} projectMetadata - Project description.
     * @param {{markdownContent: string, cssContent: string}} documents - File contents.
     * @returns {void}
     */
    setProject(projectMetadata, documents) {
      currentProjectPath = projectMetadata.projectPath;
      activeMarkdownFileName = projectMetadata.markdownFileName;
      activeCssFileName = projectMetadata.cssFileName;
      currentAssetsDirectoryPath = projectMetadata.assetsPath;

      markdownTabButton.textContent = activeMarkdownFileName;
      cssTabButton.textContent = activeCssFileName;

      markdownBuffer = documents.markdownContent;
      cssBuffer = documents.cssContent;

      activeFileType = "markdown";
      markdownTabButton.classList.add("active-tab");
      cssTabButton.classList.remove("active-tab");

      storedEditorStates = {
        markdown: createEditorState(markdownBuffer, "markdown"),
        css: createEditorState(cssBuffer, "css"),
      };
      view.setState(storedEditorStates.markdown);

      searchController.refreshSearch();
      synchronizeContentWidth();
      synchronizeGutterWidth();
      tocController.setVisible(true);
      updateMenuState();
      displaySaveIndicator("saved", "Saved");
    },
    flushPendingSave,
    formatDocument: formatActiveDocument,
    focus() {
      view.focus();
    },
    /**
     * Direct access to the CodeMirror view for tests and advanced integration.
     * @returns {EditorView} Editor view instance.
     */
    get view() {
      return view;
    },
    tocController,
    searchController,
  };
}
