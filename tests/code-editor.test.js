/**
 * @module code-editor-test
 * Electron integration tests verifying CodeMirror editor token highlighting,
 * math spans, tab switching, search dialog behavior, and undo menu state.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

describe("CodeMirror Editor Electron Integration", () => {
  it("verifies live token highlighting, math spans, CSS tokens, search dialog, and undo state in Electron", async () => {
    const testRunnerScript = path.join(
      os.tmpdir(),
      `atarashii-code-editor-test-${Date.now()}.js`,
    );

    const scriptContent = `
      const { app, BrowserWindow } = require("electron");
      const path = require("path");
      const fs = require("fs");

      app.whenReady().then(async () => {
        process.on("uncaughtException", (err) => {
          console.error("Uncaught exception in test runner:", err);
          app.exit(1);
        });

        const win = new BrowserWindow({
          width: 1180,
          height: 780,
          show: false,
          webPreferences: {
            preload: path.join("${path.join(__dirname, "..", "src", "preload", "preload.js").replace(/\\/g, "\\\\")}"),
            contextIsolation: true,
            nodeIntegration: false,
            backgroundThrottling: false,
          },
        });

        const { registerIpcHandlers } = require("${path.join(__dirname, "..", "src", "main", "ipc-handlers.js").replace(/\\/g, "\\\\")}");
        const dummyLogger = { info() {}, warn() {}, error() {} };
        const dummyConsent = { hasConsent: () => true, grantConsent() {}, clearConsent() {} };
        const dummyConverter = { startLiveConversion: async () => {}, stopLiveConversion: async () => {} };
        registerIpcHandlers(win, dummyLogger, dummyConsent, dummyConverter);

        const tempDir = fs.mkdtempSync(path.join(app.getPath("temp"), "test-code-editor-run-"));
        app.setPath("userData", path.join(tempDir, "user-data"));

        win.loadFile(path.join("${path.join(__dirname, "..", "src", "renderer", "index.html").replace(/\\/g, "\\\\")}"));

        win.webContents.on("did-finish-load", async () => {
          try {
            const testResult = await win.webContents.executeJavaScript(\`
              (async () => {
                let loadWaits = 0;
                while (document.getElementById("screen-loading").classList.contains("active-screen")) {
                  if (++loadWaits > 200) {
                    throw new Error("loading screen did not clear within 10 seconds");
                  }
                  await new Promise((resolve) => setTimeout(resolve, 50));
                }
                const { createScreenManager } = await import("./scripts/screen-manager.js");
                const screenManagerInstance = createScreenManager();
                screenManagerInstance.show("screen-main", "Test Code Editor Project");
                await new Promise((resolve) => setTimeout(resolve, 200));

                const textEditorInstance = window.__atarashiiEditor;
                const sampleMarkdown = "# Main Heading\\\\n\\\\nParagraph with **bold text** and \\\\x60inline code\\\\x60.\\\\n\\\\n$$e=mc^2$$ filler.";
                const sampleCss = "body { margin: 0; color: #ffffff; }";

                textEditorInstance.setProject(
                  {
                    projectPath: "\${tempDir.replace(/\\\\/g, "\\\\\\\\")}",
                    markdownFileName: "document.md",
                    cssFileName: "style.css",
                    assetsPath: "\${path.join(tempDir, "assets").replace(/\\\\/g, "\\\\\\\\")}",
                  },
                  {
                    markdownContent: sampleMarkdown,
                    cssContent: sampleCss,
                  }
                );

                await new Promise((resolve) => setTimeout(resolve, 150));

                const content = document.querySelector(".cm-content");

                const initialHasHeading = content.querySelectorAll(".cm-token-heading").length > 0;
                const initialHasBold = content.querySelectorAll(".cm-token-bold").length > 0;
                const initialHasCodeInline = content.querySelectorAll(".cm-token-code-inline").length > 0;
                const initialHasMath = content.querySelectorAll(".cm-token-math").length > 0;

                const undoMenuBefore = document.getElementById("editor-menu-undo");
                const isUndoDisabledBefore = undoMenuBefore.disabled;

                const editorView = textEditorInstance.view;
                const fence = "\\\\x60\\\\x60\\\\x60";
                editorView.dispatch({
                  changes: { from: editorView.state.doc.length, insert: "\\\\n\\\\n*italic emphasis*\\\\n\\\\n" + fence + "python\\\\ndef main():\\\\n    pass\\\\n" + fence },
                });
                await new Promise((resolve) => setTimeout(resolve, 150));

                const updatedHasItalic = content.querySelectorAll(".cm-token-italic").length > 0;
                const updatedHasFencePunctuation = content.querySelectorAll(".cm-token-punctuation").length > 0;
                const updatedHasPythonKeyword = Array.from(content.querySelectorAll(".cm-token-keyword")).some((element) => element.textContent === "def");
                const isUndoEnabledAfterEdit = !undoMenuBefore.disabled;

                const searchToggleButton = document.getElementById("editor-search-toggle-button");
                const searchDialog = document.getElementById("editor-search-dialog");
                const searchInput = document.getElementById("editor-search-input");
                const counterLabel = document.getElementById("editor-search-counter");

                searchToggleButton.click();
                const isSearchOpened = !searchDialog.hidden;

                searchInput.value = "main";
                searchInput.dispatchEvent(new Event("input"));
                await new Promise((resolve) => setTimeout(resolve, 100));

                const counterText = counterLabel.textContent;
                const matchDecorations = content.querySelectorAll(".cm-search-match").length;
                const hasActiveMatch = content.querySelectorAll(".cm-search-match-active").length > 0;

                const nextButton = document.getElementById("editor-search-next-button");
                nextButton.click();
                await new Promise((resolve) => setTimeout(resolve, 50));
                const counterAfterNext = counterLabel.textContent;

                const closeButton = document.getElementById("editor-search-close-button");
                closeButton.click();
                await new Promise((resolve) => setTimeout(resolve, 50));
                const isSearchClosed = searchDialog.hidden;
                const decorationsAfterClose = content.querySelectorAll(".cm-search-match").length;

                const cssTabButton = document.getElementById("tab-document-css");
                cssTabButton.click();
                while (!cssTabButton.classList.contains("active-tab")) {
                  await new Promise((resolve) => setTimeout(resolve, 50));
                }
                await new Promise((resolve) => setTimeout(resolve, 150));

                const cssContent = document.querySelector(".cm-content");
                const cssHasSelector = cssContent.querySelectorAll(".cm-token-selector").length > 0;
                const cssHasProperty = cssContent.querySelectorAll(".cm-token-property").length > 0;
                const cssHasNumber = cssContent.querySelectorAll(".cm-token-number").length > 0;

                const markdownTabButton = document.getElementById("tab-document-markdown");
                markdownTabButton.click();
                while (!markdownTabButton.classList.contains("active-tab")) {
                  await new Promise((resolve) => setTimeout(resolve, 50));
                }
                await new Promise((resolve) => setTimeout(resolve, 150));

                const markdownContent = document.querySelector(".cm-content");
                const markdownHasHeadingAfterSwitch = markdownContent.querySelectorAll(".cm-token-heading").length > 0;

                return {
                  ok: true,
                  initialHasHeading,
                  initialHasBold,
                  initialHasCodeInline,
                  initialHasMath,
                  isUndoDisabledBefore,
                  updatedHasItalic,
                  updatedHasFencePunctuation,
                  updatedHasPythonKeyword,
                  isUndoEnabledAfterEdit,
                  isSearchOpened,
                  counterText,
                  matchDecorations,
                  hasActiveMatch,
                  counterAfterNext,
                  isSearchClosed,
                  decorationsAfterClose,
                  cssHasSelector,
                  cssHasProperty,
                  cssHasNumber,
                  markdownHasHeadingAfterSwitch,
                };
              })()
            \`);

            console.log("CODE_EDITOR_TEST_RESULT:" + JSON.stringify(testResult));

            // Phase 2: options menu buttons and search focus retention
            // (regressions found during the adversarial review).
            const menuResult = await win.webContents.executeJavaScript(\`
              (async () => {
                const editor = window.__atarashiiEditor;
                const view = editor.view;
                const optionsDropdown = document.getElementById("editor-options-dropdown");
                const undoMenuItem = document.getElementById("editor-menu-undo");
                const lengthBefore = view.state.doc.length;

                undoMenuItem.click();
                await new Promise((resolve) => setTimeout(resolve, 150));
                const lengthAfterUndo = view.state.doc.length;
                const isUndoDisabledAfterUndo = undoMenuItem.disabled;

                document.getElementById("editor-menu-redo").click();
                await new Promise((resolve) => setTimeout(resolve, 150));
                const lengthAfterRedo = view.state.doc.length;

                document.getElementById("editor-menu-format").click();
                await new Promise((resolve) => setTimeout(resolve, 500));
                const isDropdownClosedAfterFormat = optionsDropdown.hidden;
                const lengthAfterFormat = view.state.doc.length;

                document.getElementById("editor-search-toggle-button").click();
                await new Promise((resolve) => setTimeout(resolve, 150));
                const searchInput = document.getElementById("editor-search-input");
                return {
                  lengthBefore,
                  lengthAfterUndo,
                  isUndoDisabledAfterUndo,
                  lengthAfterRedo,
                  isDropdownClosedAfterFormat,
                  lengthAfterFormat,
                  isInputFocusedAfterOpen: document.activeElement === searchInput,
                  isDialogOpenAfterOpen: !document.getElementById("editor-search-dialog").hidden,
                };
              })()
            \`);
            console.log("CODE_EDITOR_TEST_RESULT2:" + JSON.stringify(menuResult));

            const typedCharacters = ["t", "e", "s", "t"];
            for (const character of typedCharacters) {
              win.webContents.sendInputEvent({ type: "char", keyCode: character });
              await new Promise((resolve) => setTimeout(resolve, 80));
            }
            const focusResult = await win.webContents.executeJavaScript(\`
              (() => {
                const editor = window.__atarashiiEditor;
                const searchInput = document.getElementById("editor-search-input");
                return {
                  inputValue: searchInput.value,
                  isInputStillFocused: document.activeElement === searchInput,
                  documentLength: editor.view.state.doc.length,
                  counter: document.getElementById("editor-search-counter").textContent,
                };
              })()
            \`);
            console.log("CODE_EDITOR_TEST_RESULT3:" + JSON.stringify(focusResult));

            // Paste a newline from the clipboard: newline insertion + no list continuation.
            const { clipboard } = require("electron");
            clipboard.writeText("\\n");
            await win.webContents.executeJavaScript(\`
              (() => {
                const view = window.__atarashiiEditor.view;
                view.dispatch({
                  changes: { from: view.state.doc.length, insert: "\\\\n- item" },
                });
                view.dispatch({ selection: { anchor: view.state.doc.length } });
                view.focus();
                return view.state.doc.length;
              })()
            \`);
            await new Promise((resolve) => setTimeout(resolve, 100));
            await win.webContents.paste();
            await new Promise((resolve) => setTimeout(resolve, 200));
            const enterResult = await win.webContents.executeJavaScript(\`
              window.__atarashiiEditor.view.state.doc.toString().slice(-10)
            \`);
            console.log("CODE_EDITOR_TEST_RESULT4:" + JSON.stringify(enterResult));

            await new Promise((resolve) => setTimeout(resolve, 300));
            app.exit(0);
          } catch (evalError) {
            console.error("CODE_EDITOR_TEST_ERROR:", evalError);
            app.exit(1);
          }
        });
      });
    `;

    fs.writeFileSync(testRunnerScript, scriptContent, "utf8");

    const electronBinaryPath = require("electron");
    const childProcess = spawn(
      electronBinaryPath,
      [testRunnerScript, "--no-sandbox", "--disable-features=CalculateNativeWinOcclusion"],
      {
        env: {
          ...process.env,
          ELECTRON_ENABLE_LOGGING: "true",
        },
      },
    );

    let stdoutData = "";
    let stderrData = "";

    childProcess.stdout.on("data", (chunk) => {
      stdoutData += chunk.toString();
    });

    childProcess.stderr.on("data", (chunk) => {
      stderrData += chunk.toString();
    });

    const exitCode = await new Promise((resolve) => {
      childProcess.on("close", resolve);
    });

    try {
      fs.unlinkSync(testRunnerScript);
    } catch {
      // Ignore cleanup error
    }

    assert.equal(exitCode, 0, `Electron process failed with stderr: ${stderrData} stdout: ${stdoutData}`);

    const marker = "CODE_EDITOR_TEST_RESULT:";
    const marker2 = "CODE_EDITOR_TEST_RESULT2:";
    const marker3 = "CODE_EDITOR_TEST_RESULT3:";
    const marker4 = "CODE_EDITOR_TEST_RESULT4:";
    const markerIndex = stdoutData.indexOf(marker);
    const marker2Index = stdoutData.indexOf(marker2);
    const marker3Index = stdoutData.indexOf(marker3);
    const marker4Index = stdoutData.indexOf(marker4);
    assert.ok(markerIndex !== -1, `No result marker in stdout: ${stdoutData}`);
    assert.ok(marker2Index !== -1, `No menu result marker in stdout: ${stdoutData}`);
    assert.ok(marker3Index !== -1, `No focus result marker in stdout: ${stdoutData}`);
    assert.ok(marker4Index !== -1, `No enter result marker in stdout: ${stdoutData}`);
    const result = JSON.parse(
      stdoutData.substring(markerIndex + marker.length, marker2Index).trim(),
    );
    const menuResult = JSON.parse(
      stdoutData.substring(marker2Index + marker2.length, marker3Index).trim(),
    );
    const focusResult = JSON.parse(
      stdoutData.substring(marker3Index + marker3.length, marker4Index).trim(),
    );
    const enterResult = JSON.parse(
      stdoutData.substring(marker4Index + marker4.length).trim(),
    );

    assert.equal(result.ok, true);
    assert.equal(result.initialHasHeading, true);
    assert.equal(result.initialHasBold, true);
    assert.equal(result.initialHasCodeInline, true);
    assert.equal(result.initialHasMath, true);
    assert.equal(result.isUndoDisabledBefore, true);
    assert.equal(result.updatedHasItalic, true);
    assert.equal(result.updatedHasFencePunctuation, true);
    assert.equal(result.updatedHasPythonKeyword, true);
    assert.equal(result.isUndoEnabledAfterEdit, true);
    assert.equal(result.isSearchOpened, true);
    assert.match(result.counterText, /^1 \/ \d+$/);
    assert.ok(result.matchDecorations > 0);
    assert.equal(result.hasActiveMatch, true);
    assert.match(result.counterAfterNext, /^2 \/ \d+$/);
    assert.equal(result.isSearchClosed, true);
    assert.equal(result.decorationsAfterClose, 0);
    assert.equal(result.cssHasSelector, true);
    assert.equal(result.cssHasProperty, true);
    assert.equal(result.cssHasNumber, true);
    assert.equal(result.markdownHasHeadingAfterSwitch, true);

    assert.equal(menuResult.lengthBefore > menuResult.lengthAfterUndo, true);
    assert.equal(menuResult.isUndoDisabledAfterUndo, true);
    assert.equal(menuResult.lengthAfterRedo, menuResult.lengthBefore);
    assert.equal(menuResult.isDropdownClosedAfterFormat, true);
    assert.equal(menuResult.isDialogOpenAfterOpen, true);
    assert.equal(menuResult.isInputFocusedAfterOpen, true);

    assert.equal(focusResult.inputValue, "test");
    assert.equal(focusResult.isInputStillFocused, true);
    assert.equal(focusResult.documentLength, menuResult.lengthAfterFormat);
    assert.equal(focusResult.counter.includes("/"), true);

    assert.ok(enterResult.endsWith("- item\n"), `doc tail after Enter: ${enterResult}`);
    assert.ok(!enterResult.includes("- item\n- "), "Enter must not continue the list marker");
  });
});
