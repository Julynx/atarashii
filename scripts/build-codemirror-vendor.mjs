/**
 * @module build-codemirror-vendor
 * One-off bundler producing assets/vendor/codemirror.mjs from the entry manifest.
 * Run via `npm run build:vendor`. The output is committed, so the packaged app
 * never resolves node_modules at runtime (same pattern as prism.mjs / pdf.mjs).
 */

import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { stat } from "node:fs/promises";

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(moduleDirectory, "..");

async function main() {
  await build({
    banner: {
      js: [
        "/*!",
        " * codemirror.mjs - prebuilt CodeMirror 6 bundle for Atarashii.",
        " *",
        " * Bundles the packages imported by scripts/codemirror-entry.mjs.",
        " * CodeMirror 6 and Lezer components are MIT-licensed:",
        " * Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others.",
        " * License texts: https://github.com/codemirror/dev/blob/main/LICENSE",
        " */",
      ].join("\n"),
    },
    bundle: true,
    entryPoints: [path.join(repositoryRoot, "scripts", "codemirror-entry.mjs")],
    format: "esm",
    legalComments: "inline",
    logLevel: "info",
    minify: true,
    outfile: path.join(repositoryRoot, "assets", "vendor", "codemirror.mjs"),
    platform: "browser",
    target: "es2022",
  });

  const { size } = await stat(
    path.join(repositoryRoot, "assets", "vendor", "codemirror.mjs"),
  );
  console.log(`codemirror.mjs written (${(size / 1024).toFixed(0)} KB)`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
