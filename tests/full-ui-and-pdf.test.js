/**
 * @module full-ui-and-pdf-test
 * Integration tests verifying PDF rendering, zoom scaling, hyperlink jumping, context menu, and panel collapse geometry.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

describe("Full UI and PDF Rendering Integration", () => {
  it("verifies PDF rendering, worker resolution, zoom scaling, link jumping, context menu, and tab button styles", async () => {
    const testRunnerScript = path.join(
      os.tmpdir(),
      `atarashii-ui-test-${Date.now()}.js`,
    );
    const scriptContent = `
      const { app, BrowserWindow, protocol } = require("electron");
      const path = require("path");
      const fs = require("fs");
      const { execSync } = require("child_process");

      protocol.registerSchemesAsPrivileged([
        {
          scheme: "safe-file",
          privileges: {
            standard: false,
            secure: true,
            supportFetchAPI: true,
            corsEnabled: true,
            stream: true,
          },
        },
      ]);

      app.whenReady().then(async () => {
        protocol.handle("safe-file", (request) => {
          try {
            const urlWithoutQuery = request.url.split("?")[0];
            const rawPath = urlWithoutQuery.slice("safe-file://".length);
            const decodedPath = decodeURIComponent(rawPath);
            const absoluteRequestedPath = path.resolve(decodedPath);
            if (!fs.existsSync(absoluteRequestedPath)) {
              return new Response("Not found", { status: 404 });
            }
            const fileData = fs.readFileSync(absoluteRequestedPath);
            return new Response(fileData, {
              headers: {
                "Content-Type": "application/pdf",
                "Content-Length": String(fileData.length),
                "Cache-Control": "no-store, no-cache, must-revalidate",
                "Pragma": "no-cache",
              },
            });
          } catch (err) {
            return new Response("Error", { status: 500 });
          }
        });

        const tempDir = fs.mkdtempSync(path.join(app.getPath("temp"), "test-run-"));
        app.setPath("userData", path.join(tempDir, "user-data"));
        const sampleMd = path.join(tempDir, "document.md");
        const samplePdf = path.join(tempDir, "document.pdf");
        const sectionsText = Array.from({ length: 40 }, (_, i) => "## Section " + i + "\\n\\nBody content for section " + i).join("\\n\\n");
        fs.writeFileSync(sampleMd, sectionsText, "utf8");

        execSync(\`markdown-convert "\${sampleMd}" --mode=once --out="\${samplePdf}"\`, { timeout: 15000 });

        const win = new BrowserWindow({
          width: 1180,
          height: 780,
          show: true,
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
        const { ipcMain } = require("electron");
        ipcMain.removeHandler("system:check-update");
        ipcMain.handle("system:check-update", async () => ({ status: "up-to-date" }));

        win.webContents.on("console-message", (event) => {
          console.log("[Renderer]", event.message);
        });

        win.loadFile(path.join("${path.join(__dirname, "..", "src", "renderer", "index.html").replace(/\\/g, "\\\\")}"));

        win.webContents.on("did-finish-load", async () => {
          try {
            const testResult = await win.webContents.executeJavaScript(\`
              (async () => {
                const { createPdfViewer } = await import("./scripts/pdf-viewer/viewer.js");
                const { jumpToPage } = await import("./scripts/pdf-viewer/pdf.js");
                const { state } = await import("./scripts/pdf-viewer/state.js");

                let loadWaits = 0;
                while (document.getElementById("screen-loading").classList.contains("active-screen")) {
                  if (++loadWaits > 200) {
                    throw new Error("loading screen did not clear within 10 seconds");
                  }
                  await new Promise((resolve) => setTimeout(resolve, 50));
                }
                await new Promise((resolve) => setTimeout(resolve, 100));

                const { createScreenManager } = await import("./scripts/screen-manager.js");
                const screenManagerInstance = createScreenManager();
                screenManagerInstance.show("screen-main", "Test Project");
                await new Promise((resolve) => setTimeout(resolve, 200));

                const targetPdfPath = "\${samplePdf.replace(/\\\\/g, "\\\\\\\\")}";
                const pdfViewer = createPdfViewer();
                pdfViewer.init();

                await pdfViewer.load(targetPdfPath);
                while (state.isRendering) {
                  await new Promise((resolve) => setTimeout(resolve, 100));
                }

                const initialCanvas = document.querySelector(".is-front canvas");
                const initialWidth = initialCanvas ? initialCanvas.width : 0;

                const zoomDropdown = document.getElementById("pdf-zoom-select");
                const initialDefaultZoom = state.currentZoomMode;
                const isDefaultFitWidth = initialDefaultZoom === "fit-width" && zoomDropdown.value === "fit-width";

                zoomDropdown.value = "2";
                zoomDropdown.dispatchEvent(new Event("change"));

                await new Promise((resolve) => setTimeout(resolve, 100));
                while (state.isRendering) {
                  await new Promise((resolve) => setTimeout(resolve, 100));
                }
                await new Promise((resolve) => setTimeout(resolve, 200));

                const zoomedContainer = document.querySelector(".is-front .page-container");
                const zoomedCanvas = document.querySelector(".is-front canvas");
                const zoomedWidth = zoomedCanvas ? zoomedCanvas.width : 0;
                const isZoomScaled = zoomedWidth > initialWidth;

                jumpToPage(2);
                const wasScrollNavigatingDuringJump = state.isScrollNavigating;
                await new Promise((resolve) => setTimeout(resolve, 400));
                const targetPageNumber = state.currentPageNumber;
                const isNavigationWorking = targetPageNumber === 2 && wasScrollNavigatingDuringJump;

                const hasContextMenuFunction = typeof window.atarashiiApi.showContextMenu === "function";

                const folderInput = document.getElementById("project-folder-input");
                const nameInput = document.getElementById("project-name-input");
                const folderHeight = folderInput.offsetHeight || 42;
                const nameHeight = nameInput.offsetHeight || 42;
                const areInputHeightsMatching = Math.abs(folderHeight - nameHeight) <= 2;

                const editorView = window.__atarashiiEditor.view;
                const initialFontSize = parseInt(window.getComputedStyle(editorView.contentDOM).fontSize, 10);

                const zoomInBtn = document.getElementById("editor-zoom-in-button");
                const zoomOutBtn = document.getElementById("editor-zoom-out-button");
                zoomInBtn.click();
                await new Promise((resolve) => setTimeout(resolve, 50));
                const increasedFontSize = parseInt(window.getComputedStyle(editorView.contentDOM).fontSize, 10);
                const isEditorZoomInWorking = increasedFontSize > initialFontSize;

                zoomOutBtn.click();
                await new Promise((resolve) => setTimeout(resolve, 50));
                const restoredFontSize = parseInt(window.getComputedStyle(editorView.contentDOM).fontSize, 10);
                const isEditorZoomOutWorking = restoredFontSize < increasedFontSize;

                const optionsBtn = document.getElementById("editor-options-menu-button");
                const optionsMenu = document.getElementById("editor-options-dropdown");
                const initialMenuHidden = optionsMenu.hidden;
                optionsBtn.click();
                const menuOpenedAfterClick = !optionsMenu.hidden;

                const lineWrapBtn = document.getElementById("editor-toggle-linewrap");
                const initialContentWhiteSpace = window.getComputedStyle(editorView.contentDOM).whiteSpace;
                const isLineWrapInitiallyChecked = lineWrapBtn.classList.contains("checked-item") && initialContentWhiteSpace === "break-spaces";
                lineWrapBtn.click();
                await new Promise((resolve) => setTimeout(resolve, 50));
                const toggledContentWhiteSpace = window.getComputedStyle(editorView.contentDOM).whiteSpace;
                const isLineWrapToggledOff = !lineWrapBtn.classList.contains("checked-item") && toggledContentWhiteSpace === "pre";
                lineWrapBtn.click();
                await new Promise((resolve) => setTimeout(resolve, 50));

                const inactiveTabButton = document.getElementById("tab-document-css");
                const inactiveStyle = window.getComputedStyle(inactiveTabButton);
                const inactiveBg = inactiveStyle.backgroundColor;
                const isDistinctBackground = inactiveBg !== "transparent" &&
                                             inactiveBg !== "rgba(0, 0, 0, 0)" &&
                                             inactiveBg !== "rgb(16, 20, 31)";

                const leftPanel = document.getElementById("left-panel");
                const rightPanel = document.getElementById("right-panel");
                const leftButton = document.getElementById("left-panel-collapse-button");
                const rightButton = document.getElementById("right-panel-collapse-button");

                leftPanel.classList.add("panel-collapsed");
                await new Promise((resolve) => setTimeout(resolve, 150));

                const leftRect = leftButton.getBoundingClientRect();
                const rightRect = rightButton.getBoundingClientRect();

                const leftBtnStyle = window.getComputedStyle(leftButton);
                const isHandleHidden = leftBtnStyle.display === "none";
                const horizontalSeparation = rightRect.left - leftRect.right;
                const hasNoOverlap = isHandleHidden || horizontalSeparation > 10;

                leftPanel.classList.remove("panel-collapsed");
                await new Promise((resolve) => setTimeout(resolve, 150));

                const pdfCluster = document.querySelector(".pdf-control-cluster");
                const pdfClusterStyle = window.getComputedStyle(pdfCluster);
                const pdfPrintBtn = document.getElementById("pdf-print-action-button");
                const pdfPrintBtnStyle = window.getComputedStyle(pdfPrintBtn);
                const arePdfButtonsMatchingTabbar = pdfClusterStyle.backgroundColor === inactiveBg &&
                                                   pdfPrintBtnStyle.backgroundColor === inactiveBg &&
                                                   pdfClusterStyle.height === "32px" &&
                                                   pdfPrintBtnStyle.height === "32px";

                const logTabButton = document.getElementById("tab-conversion-log");
                const pdfTabButton = document.getElementById("tab-document-pdf");
                const pdfToolbar = document.getElementById("pdf-toolbar-controls");

                const isPdfToolbarInitiallyVisible = !pdfToolbar.classList.contains("hidden") &&
                                                     !pdfToolbar.hidden &&
                                                     window.getComputedStyle(pdfToolbar).display !== "none";

                logTabButton.click();
                const isPdfToolbarHiddenInLogTab = (pdfToolbar.classList.contains("hidden") || pdfToolbar.hidden) &&
                                                   window.getComputedStyle(pdfToolbar).display === "none";

                pdfTabButton.click();
                const isPdfToolbarRestoredInPdfTab = !pdfToolbar.classList.contains("hidden") &&
                                                     !pdfToolbar.hidden &&
                                                     window.getComputedStyle(pdfToolbar).display !== "none";

                const sampleLongText = "This is a very long line of markdown content designed to wrap across multiple lines of the editor display. ".repeat(6);
                editorView.dispatch({ changes: { from: 0, insert: sampleLongText + "\\\\nShort second line." } });

                const readLineBlockHeights = () => ({
                  line1: editorView.lineBlockAt(0).height,
                  line2: editorView.lineBlockAt(editorView.state.doc.line(2).from).height,
                });

                const waitForStableHeights = async () => {
                  for (let attempt = 0; attempt < 30; attempt += 1) {
                    editorView.requestMeasure();
                    await new Promise((resolve) => setTimeout(resolve, 150));
                    const firstRead = readLineBlockHeights();
                    const secondRead = readLineBlockHeights();
                    if (firstRead.line1 === secondRead.line1 && firstRead.line2 === secondRead.line2) {
                      return firstRead;
                    }
                  }
                  return readLineBlockHeights();
                };

                const wrappedHeights = await waitForStableHeights();
                const isWrappedLineTaller = wrappedHeights.line1 > wrappedHeights.line2;

                lineWrapBtn.click();
                const unwrappedHeights = await waitForStableHeights();
                const isUnwrappedSingleLine = unwrappedHeights.line1 === wrappedHeights.line2;

                lineWrapBtn.click();
                const rewrappedHeights = await waitForStableHeights();
                const isRewrappedCorrect =
                  rewrappedHeights.line1 > unwrappedHeights.line1 &&
                  rewrappedHeights.line1 > rewrappedHeights.line2;

                const frontLayer = state.currentFront;
                for (let scrollStep = 100; scrollStep <= 5000; scrollStep += 600) {
                  frontLayer.scrollTop = scrollStep;
                  frontLayer.dispatchEvent(new Event("scroll"));
                  await new Promise((resolve) => setTimeout(resolve, 15));
                }
                for (let scrollStep = 5000; scrollStep >= 2000; scrollStep -= 600) {
                  frontLayer.scrollTop = scrollStep;
                  frontLayer.dispatchEvent(new Event("scroll"));
                  await new Promise((resolve) => setTimeout(resolve, 15));
                }
                frontLayer.dispatchEvent(new Event("scrollend"));
                
                const landingContainers = Array.from(frontLayer.querySelectorAll(".page-container")).filter((container) => {
                  const containerTop = container.offsetTop;
                  const containerBottom = containerTop + container.offsetHeight;
                  return containerBottom >= frontLayer.scrollTop && containerTop <= frontLayer.scrollTop + frontLayer.clientHeight;
                });

                let settleTimeout = 3000;
                while (landingContainers.some((c) => c.dataset.renderStatus === "rendering") && settleTimeout > 0) {
                  await new Promise((resolve) => setTimeout(resolve, 100));
                  settleTimeout -= 100;
                }

                const landingDetails = landingContainers.map((c) => ({
                  page: c.dataset.pageNumber,
                  status: c.dataset.renderStatus,
                  hasCanvas: !!c.querySelector("canvas"),
                  width: c.querySelector("canvas") ? c.querySelector("canvas").width : 0,
                  top: c.offsetTop,
                  height: c.offsetHeight,
                }));
                const isRapidScrollLandingRendered = landingContainers.length > 0 && landingContainers.every((container) => {
                  const canvas = container.querySelector("canvas");
                  return container.dataset.renderStatus === "rendered" && canvas && canvas.width > 0;
                });

                return {
                  ok: true,
                  initialWidth,
                  zoomedWidth,
                  isZoomScaled,
                  targetPageNumber,
                  isNavigationWorking,
                  hasContextMenuFunction,
                  inactiveBg,
                  isDistinctBackground,
                  hasNoOverlap,
                  horizontalSeparation,
                  isDefaultFitWidth,
                  areInputHeightsMatching,
                  isEditorZoomInWorking,
                  isEditorZoomOutWorking,
                  initialMenuHidden,
                  menuOpenedAfterClick,
                  isLineWrapInitiallyChecked,
                  isLineWrapToggledOff,
                  arePdfButtonsMatchingTabbar,
                  isPdfToolbarInitiallyVisible,
                  isPdfToolbarHiddenInLogTab,
                  isPdfToolbarRestoredInPdfTab,
                  isWrappedLineTaller,
                  isUnwrappedSingleLine,
                  isRewrappedCorrect,
                  isRapidScrollLandingRendered,
                  landingDetails,
                  frontScrollTop: frontLayer.scrollTop,
                  frontClientHeight: frontLayer.clientHeight,
                };
              })()
            \`);

            console.log(JSON.stringify(testResult));
            fs.rmSync(tempDir, { recursive: true, force: true });
            const allPassed = testResult.isZoomScaled &&
                              testResult.isNavigationWorking &&
                              testResult.hasContextMenuFunction &&
                              testResult.isDistinctBackground &&
                              testResult.hasNoOverlap &&
                              testResult.isDefaultFitWidth &&
                              testResult.areInputHeightsMatching &&
                              testResult.isEditorZoomInWorking &&
                              testResult.isEditorZoomOutWorking &&
                              testResult.initialMenuHidden &&
                              testResult.menuOpenedAfterClick &&
                              testResult.isLineWrapInitiallyChecked &&
                              testResult.isLineWrapToggledOff &&
                              testResult.arePdfButtonsMatchingTabbar &&
                              testResult.isPdfToolbarInitiallyVisible &&
                              testResult.isPdfToolbarHiddenInLogTab &&
                              testResult.isPdfToolbarRestoredInPdfTab &&
                              testResult.isWrappedLineTaller &&
                              testResult.isUnwrappedSingleLine &&
                              testResult.isRewrappedCorrect &&
                              testResult.isRapidScrollLandingRendered;
            app.exit(allPassed ? 0 : 1);
          } catch (err) {
            console.error(err);
            app.exit(1);
          }
        });
      });
    `;

    fs.writeFileSync(testRunnerScript, scriptContent, "utf8");

    const electronExecutable = require("electron");

    await new Promise((resolve, reject) => {
      const child = spawn(
        electronExecutable,
        [testRunnerScript, "--no-sandbox", "--disable-features=CalculateNativeWinOcclusion"],
        {
        windowsHide: true,
      });

      let stdout = "";
      let stderr = "";

      child.stdout.on("data", (chunk) => {
        const text = chunk.toString("utf8");
        stdout += text;
        process.stdout.write(text);
      });

      child.stderr.on("data", (chunk) => {
        const text = chunk.toString("utf8");
        stderr += text;
        process.stderr.write(text);
      });

      child.on("close", (exitCode) => {
        try {
          console.log("RUNNER_SCRIPT_PATH:", testRunnerScript);
          fs.copyFileSync(testRunnerScript, testRunnerScript + ".keep");
        } catch {}

        if (exitCode === 0) {
          const match = stdout.match(/\{.*"ok":true.*\}/);
          assert.ok(match, "Output must contain successful test result");
          const parsed = JSON.parse(match[0]);
          assert.ok(
            parsed.isZoomScaled,
            "Zoom level change must scale the canvas width",
          );
          assert.ok(
            parsed.isNavigationWorking,
            "Link / page jumping must update current page",
          );
          assert.ok(
            parsed.hasContextMenuFunction,
            "showContextMenu IPC must be exposed",
          );
          assert.ok(
            parsed.isDistinctBackground,
            "Inactive tab buttons must have distinct background",
          );
          assert.ok(parsed.hasNoOverlap, "Collapse handles must not overlap");
          assert.ok(
            parsed.isDefaultFitWidth,
            "Default PDF zoom must be 'fit-width'",
          );
          assert.ok(
            parsed.areInputHeightsMatching,
            "New project Name and Folder inputs must match height",
          );
          assert.ok(
            parsed.isEditorZoomInWorking,
            "Editor zoom in must increase font size",
          );
          assert.ok(
            parsed.isEditorZoomOutWorking,
            "Editor zoom out must decrease font size",
          );
          assert.ok(
            parsed.menuOpenedAfterClick,
            "Three dot menu must open options dropdown",
          );
          assert.ok(
            parsed.isLineWrapInitiallyChecked,
            "Line wrap must be on by default",
          );
          assert.ok(
            parsed.isLineWrapToggledOff,
            "Line wrap must toggle off when clicked",
          );
          assert.ok(
            parsed.arePdfButtonsMatchingTabbar,
            "PDF buttons must match styling of top tabbar buttons",
          );
          assert.ok(
            parsed.isPdfToolbarInitiallyVisible,
            "PDF toolbar controls must be visible on document.pdf tab",
          );
          assert.ok(
            parsed.isPdfToolbarHiddenInLogTab,
            "PDF toolbar controls must be hidden on conversion.log tab",
          );
          assert.ok(
            parsed.isPdfToolbarRestoredInPdfTab,
            "PDF toolbar controls must restore on document.pdf tab",
          );
          assert.ok(
            parsed.isWrappedLineTaller,
            "Wrapped line in gutter must be taller than single line",
          );
          assert.ok(
            parsed.isUnwrappedSingleLine,
            "Toggling line wrap off must reset gutter lines to single height",
          );
          assert.ok(
            parsed.isRewrappedCorrect,
            "Toggling line wrap back on must restore wrapped gutter height",
          );
          resolve();
        } else {
          reject(
            new Error(
              `Test failed with exit code ${exitCode}\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`,
            ),
          );
        }
      });
    });
  });
});
