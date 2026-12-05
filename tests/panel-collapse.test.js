/**
 * @module panel-collapse-test
 * Integration tests verifying dual-panel collapse handles, screen border docking, and panel restoration.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

describe("Workspace Panel Collapse Handles", () => {
  it("verifies dual dividing line arrows, border docking on collapse, and restoration behavior", async () => {
    const testRunnerScript = path.join(
      os.tmpdir(),
      `atarashii-panel-collapse-test-${Date.now()}.js`,
    );

    const scriptContent = `
      const { app, BrowserWindow } = require("electron");
      const path = require("path");
      const fs = require("fs");

      app.whenReady().then(async () => {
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
        const dummyPrint = { ensurePrintWindow: () => {}, destroyPrintWindow: () => {} };
        registerIpcHandlers(win, dummyLogger, dummyConsent, dummyConverter, dummyPrint);

        const { ipcMain } = require("electron");
        ipcMain.removeHandler("requirements:check");
        ipcMain.handle("requirements:check", () => [
          { id: "uv", found: true },
          { id: "markdown-convert", found: true },
        ]);
        ipcMain.removeHandler("updater:check");
        ipcMain.handle("updater:check", () => ({ isUpToDate: true }));

        const tempDir = fs.mkdtempSync(path.join(app.getPath("temp"), "test-collapse-run-"));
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
                await new Promise((resolve) => setTimeout(resolve, 100));

                const { createScreenManager } = await import("./scripts/screen-manager.js");
                const screenManagerInstance = createScreenManager();
                screenManagerInstance.show("screen-main", "Test Collapse Project");
                await new Promise((resolve) => setTimeout(resolve, 300));

                const leftPanel = document.getElementById("left-panel");
                const rightPanel = document.getElementById("right-panel");
                const leftButton = document.getElementById("left-panel-collapse-button");
                const rightButton = document.getElementById("right-panel-collapse-button");
                const leftArrowIcon = document.getElementById("left-panel-arrow-icon");
                const rightArrowIcon = document.getElementById("right-panel-arrow-icon");
                const leftCollapseButton = leftButton;
                const rightCollapseButton = rightButton;

                const leftStyle = window.getComputedStyle(leftButton);
                const rightStyle = window.getComputedStyle(rightButton);

                const areButtonsVisibleInitially = leftStyle.display === "flex" && rightStyle.display === "flex";
                const isLeftInitialIconPointingLeft = leftArrowIcon.src.endsWith("arrow-left.svg");
                const isRightInitialIconPointingRight = rightArrowIcon.src.endsWith("arrow-right.svg");
                const isLeftInitialTitleCollapse = leftButton.title === "Collapse left panel";
                const isRightInitialTitleCollapse = rightButton.title === "Collapse right panel";

                const initialLeftRect = leftButton.getBoundingClientRect();
                const initialRightRect = rightButton.getBoundingClientRect();
                const initialLeftPanelRect = leftPanel.getBoundingClientRect();
                const initialRightPanelRect = rightPanel.getBoundingClientRect();

                const areButtonsVerticallyAligned = Math.abs(initialLeftRect.top - initialRightRect.top) < 2;
                const isLeftButtonFullyInsidePanel = initialLeftRect.right <= initialLeftPanelRect.right;
                const isRightButtonFullyInsidePanel = initialRightRect.left >= initialRightPanelRect.left;
                const openButtonsClearance = initialRightRect.left - initialLeftRect.right;
                const hasClearanceWhenOpen = openButtonsClearance > 10;

                leftButton.click();
                await new Promise((resolve) => setTimeout(resolve, 350));

                const isLeftPanelCollapsed = leftPanel.classList.contains("panel-collapsed");
                const isLeftIconPointingRightOnCollapse = leftArrowIcon.src.endsWith("arrow-right.svg");
                const isLeftTitleExpandOnCollapse = leftButton.title === "Expand left panel";

                const collapsedLeftRect = leftButton.getBoundingClientRect();
                const activeRightRect = rightButton.getBoundingClientRect();
                const isLeftButtonAtScreenBorder = collapsedLeftRect.left < 50;
                const horizontalClearanceOnLeftCollapse = activeRightRect.left - collapsedLeftRect.right;
                const isNoOverlapOnLeftCollapse = horizontalClearanceOnLeftCollapse > 10;
                const isRightHandleHiddenWhileOnlyLeftCollapsed =
                  window.getComputedStyle(rightButton).visibility === "hidden";
                const isLeftHandleVisibleWhileOnlyLeftCollapsed =
                  window.getComputedStyle(leftButton).visibility === "visible";

                rightButton.click();
                await new Promise((resolve) => setTimeout(resolve, 350));

                const isRightPanelReexpandedByInvariant = !rightPanel.classList.contains("panel-collapsed");
                const isLeftExpandedOnSecondCollapse = !leftPanel.classList.contains("panel-collapsed");
                const areBothPanelsNeverCollapsed = !(leftPanel.classList.contains("panel-collapsed") && rightPanel.classList.contains("panel-collapsed"));
                const collapsedPanelCount = (leftPanel.classList.contains("panel-collapsed") ? 1 : 0) + (rightPanel.classList.contains("panel-collapsed") ? 1 : 0);
                const areBothPanelsExpandedByInvariant = collapsedPanelCount === 0;
                const isRightIconRestoredOnSecondCollapse = rightArrowIcon.src.endsWith("arrow-right.svg");
                const isRightTitleCollapseAfterInvariant = rightButton.title === "Collapse right panel";
                const isRightAriaExpandedAfterInvariant = rightCollapseButton.getAttribute("aria-expanded") === "true";
                const isLeftAriaExpanded = leftCollapseButton.getAttribute("aria-expanded") === "true";

                const rightRectAfterInvariant = rightButton.getBoundingClientRect();
                const isRightHandleBackInsidePanel = rightRectAfterInvariant.right <= window.innerWidth - 50;
                const activeLeftRectAfterInvariant = leftButton.getBoundingClientRect();
                const isNoOverlapAfterInvariant = activeLeftRectAfterInvariant.right < rightRectAfterInvariant.left;
                const areBothHandlesVisibleAfterInvariant =
                  window.getComputedStyle(leftButton).visibility === "visible" &&
                  window.getComputedStyle(rightButton).visibility === "visible";

                leftButton.click();
                await new Promise((resolve) => setTimeout(resolve, 350));

                const isLeftPanelCollapsedAgain = leftPanel.classList.contains("panel-collapsed");
                const isRightAutoExpandedOnThirdToggle = !rightPanel.classList.contains("panel-collapsed");
                const isLeftTitleExpandOnThirdToggle = leftButton.title === "Expand left panel";

                leftButton.click();
                await new Promise((resolve) => setTimeout(resolve, 350));

                const isLeftPanelRestored = !leftPanel.classList.contains("panel-collapsed");
                const isRightPanelRestored = !rightPanel.classList.contains("panel-collapsed");
                const isLeftIconRestoredToLeft = leftArrowIcon.src.endsWith("arrow-left.svg");
                const isRightIconRestoredToRight = rightArrowIcon.src.endsWith("arrow-right.svg");

                return {
                  ok: true,
                  areButtonsVisibleInitially,
                  isLeftInitialIconPointingLeft,
                  isRightInitialIconPointingRight,
                  isLeftInitialTitleCollapse,
                  isRightInitialTitleCollapse,
                  areButtonsVerticallyAligned,
                  isLeftButtonFullyInsidePanel,
                  isRightButtonFullyInsidePanel,
                  hasClearanceWhenOpen,
                  isLeftPanelCollapsed,
                  isLeftIconPointingRightOnCollapse,
                  isLeftTitleExpandOnCollapse,
                  isLeftButtonAtScreenBorder,
                  isNoOverlapOnLeftCollapse,
                  isRightHandleHiddenWhileOnlyLeftCollapsed,
                  isLeftHandleVisibleWhileOnlyLeftCollapsed,
                  isRightPanelReexpandedByInvariant,
                  isLeftExpandedOnSecondCollapse,
                  areBothPanelsNeverCollapsed,
                  areBothPanelsExpandedByInvariant,
                  isRightIconRestoredOnSecondCollapse,
                  isRightTitleCollapseAfterInvariant,
                  isRightAriaExpandedAfterInvariant,
                  isLeftAriaExpanded,
                  isRightHandleBackInsidePanel,
                  isNoOverlapAfterInvariant,
                  areBothHandlesVisibleAfterInvariant,
                  isLeftPanelCollapsedAgain,
                  isRightAutoExpandedOnThirdToggle,
                  isLeftTitleExpandOnThirdToggle,
                  isLeftPanelRestored,
                  isRightPanelRestored,
                  isLeftIconRestoredToLeft,
                  isRightIconRestoredToRight,
                };
              })()
            \`);

            console.log(JSON.stringify(testResult));
            fs.rmSync(tempDir, { recursive: true, force: true });

            const allPassed =
              testResult.areButtonsVisibleInitially &&
              testResult.isLeftInitialIconPointingLeft &&
              testResult.isRightInitialIconPointingRight &&
              testResult.isLeftInitialTitleCollapse &&
              testResult.isRightInitialTitleCollapse &&
              testResult.areButtonsVerticallyAligned &&
              testResult.isLeftButtonFullyInsidePanel &&
              testResult.isRightButtonFullyInsidePanel &&
              testResult.hasClearanceWhenOpen &&
              testResult.isLeftPanelCollapsed &&
              testResult.isLeftIconPointingRightOnCollapse &&
              testResult.isLeftTitleExpandOnCollapse &&
              testResult.isLeftButtonAtScreenBorder &&
              testResult.isNoOverlapOnLeftCollapse &&
              testResult.isRightHandleHiddenWhileOnlyLeftCollapsed &&
              testResult.isLeftHandleVisibleWhileOnlyLeftCollapsed &&
              testResult.isRightPanelReexpandedByInvariant &&
              testResult.isLeftExpandedOnSecondCollapse &&
              testResult.areBothPanelsNeverCollapsed &&
              testResult.areBothPanelsExpandedByInvariant &&
              testResult.isRightIconRestoredOnSecondCollapse &&
              testResult.isRightTitleCollapseAfterInvariant &&
              testResult.isRightAriaExpandedAfterInvariant &&
              testResult.isLeftAriaExpanded &&
              testResult.isRightHandleBackInsidePanel &&
              testResult.isNoOverlapAfterInvariant &&
              testResult.areBothHandlesVisibleAfterInvariant &&
              testResult.isLeftPanelCollapsedAgain &&
              testResult.isRightAutoExpandedOnThirdToggle &&
              testResult.isLeftTitleExpandOnThirdToggle &&
              testResult.isLeftPanelRestored &&
              testResult.isRightPanelRestored &&
              testResult.isLeftIconRestoredToLeft &&
              testResult.isRightIconRestoredToRight;

            app.exit(allPassed ? 0 : 1);
          } catch (executionError) {
            console.error(executionError);
            app.exit(1);
          }
        });
      });
    `;

    fs.writeFileSync(testRunnerScript, scriptContent, "utf8");

    const electronExecutable = require("electron");

    await new Promise((resolve, reject) => {
      const childProcess = spawn(
        electronExecutable,
        [testRunnerScript, "--no-sandbox", "--disable-features=CalculateNativeWinOcclusion"],
        {
          windowsHide: true,
        },
      );

      let capturedStdout = "";
      let capturedStderr = "";

      childProcess.stdout.on("data", (chunk) => {
        const text = chunk.toString("utf8");
        capturedStdout += text;
      });

      childProcess.stderr.on("data", (chunk) => {
        const text = chunk.toString("utf8");
        capturedStderr += text;
      });

      childProcess.on("close", (exitCode) => {
        try {
          fs.unlinkSync(testRunnerScript);
        } catch {}

        if (exitCode === 0) {
          try {
            const parsedResult = JSON.parse(capturedStdout.trim());
            assert.equal(parsedResult.areButtonsVisibleInitially, true, "Both collapse buttons must be visible initially");
            assert.equal(parsedResult.isLeftInitialIconPointingLeft, true, "Left initial arrow must point left");
            assert.equal(parsedResult.isRightInitialIconPointingRight, true, "Right initial arrow must point right");
            assert.equal(parsedResult.areButtonsVerticallyAligned, true, "Buttons must be vertically aligned along dividing line");
            assert.equal(parsedResult.isLeftButtonFullyInsidePanel, true, "Left button must be fully visible inside left panel");
            assert.equal(parsedResult.isRightButtonFullyInsidePanel, true, "Right button must be fully visible inside right panel");
            assert.equal(parsedResult.hasClearanceWhenOpen, true, "Buttons must maintain clearance when both panels are open");
            assert.equal(parsedResult.isLeftPanelCollapsed, true, "Left panel must collapse upon click");
            assert.equal(parsedResult.isLeftButtonAtScreenBorder, true, "Left arrow must live on screen border when collapsed");
            assert.equal(parsedResult.isNoOverlapOnLeftCollapse, true, "Horizontal clearance must exceed 10px when left panel is collapsed");
            assert.equal(parsedResult.isRightHandleHiddenWhileOnlyLeftCollapsed, true, "Right handle must hide while only the left panel is expanded");
            assert.equal(parsedResult.isLeftHandleVisibleWhileOnlyLeftCollapsed, true, "Left handle must stay visible while the right panel is collapsed");
            assert.equal(parsedResult.isRightPanelReexpandedByInvariant, true, "Right panel must re-expand when collapsing the last expanded panel");
            assert.equal(parsedResult.isLeftExpandedOnSecondCollapse, true, "Left panel must stay expanded when the right panel is collapsed last");
            assert.equal(parsedResult.areBothPanelsNeverCollapsed, true, "Both panels must never be collapsed at once");
            assert.equal(parsedResult.areBothPanelsExpandedByInvariant, true, "Both panels must be expanded after the invariant fires");
            assert.equal(parsedResult.isRightIconRestoredOnSecondCollapse, true, "Right arrow must point right after the invariant re-expands it");
            assert.equal(parsedResult.isRightTitleCollapseAfterInvariant, true, "Right title must offer collapse after the invariant re-expands it");
            assert.equal(parsedResult.isRightAriaExpandedAfterInvariant, true, "Right aria-expanded must be true after the invariant re-expands it");
            assert.equal(parsedResult.isLeftAriaExpanded, true, "Left aria-expanded must be true after the invariant");
            assert.equal(parsedResult.isRightHandleBackInsidePanel, true, "Right handle must be back inside the panel after the invariant");
            assert.equal(parsedResult.isNoOverlapAfterInvariant, true, "Handles must not overlap after the invariant re-expands both panels");
            assert.equal(parsedResult.areBothHandlesVisibleAfterInvariant, true, "Both handles must be visible when both panels are expanded");
            assert.equal(parsedResult.isLeftPanelCollapsedAgain, true, "Left panel must collapse again on third toggle");
            assert.equal(parsedResult.isRightAutoExpandedOnThirdToggle, true, "Right panel must stay expanded when the left panel is collapsed last");
            assert.equal(parsedResult.isLeftTitleExpandOnThirdToggle, true, "Left title must offer expand on third toggle");
            assert.equal(parsedResult.isLeftPanelRestored, true, "Left panel must restore upon clicking border arrow");
            assert.equal(parsedResult.isRightPanelRestored, true, "Right panel must restore upon clicking border arrow");
            resolve();
          } catch (parseError) {
            reject(new Error(`Test passed with code 0 but result parsing failed: ${parseError.message}\\nStdout: ${capturedStdout}`));
          }
        } else {
          reject(new Error(`Process exited with code ${exitCode}\\nStderr: ${capturedStderr}\\nStdout: ${capturedStdout}`));
        }
      });
    });
  });
});
