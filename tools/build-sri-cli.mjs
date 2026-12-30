// Builds the tool for agents, sri-cli/sri.mjs, out of sri-cli/src and the
// app's own code that it runs (the store, the actions, the round with the
// service): one file with everything in it, which an agent fetches and
// runs with Node alone. `node --run build-sri-cli` writes it;
// tests/sri-cli-actions.test.mjs builds it again and fails where the file
// in the repository is not what the sources give.
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import {fileURLToPath} from "node:url";

import {build} from "vite";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function buildSriCli(outDir = path.join(root, "sri-cli")) {
  await build({
    root,
    configFile: false,
    // Nothing of the app's own files goes beside it.
    publicDir: false,
    logLevel: "error",
    build: {
      ssr: path.join(root, "sri-cli/src/main.ts"),
      outDir,
      emptyOutDir: false,
      minify: false,
      sourcemap: false,
      target: "node20",
      rolldownOptions: {
        output: {
          format: "es",
          entryFileNames: "sri.mjs",
          banner:
            "#!/usr/bin/env node\n// Built from sri-cli/src and the app's code by `node --run build-sri-cli`.\n// Do not edit: change the sources and build again.",
        },
      },
    },
    ssr: {noExternal: true},
  });
  // The bundler notes above each module where it came from. Where a
  // dependency sits on the disk differs from one machine to the next, so
  // that note is cut down to the path inside node_modules, and the file is
  // the same wherever it is built.
  const file = path.join(outDir, "sri.mjs");
  const built = fs.readFileSync(file, "utf8");
  fs.writeFileSync(
    file,
    built.replaceAll(
      /^\/\/ \S*node_modules\/(\S+)$/gm,
      (_, inside) => `// node_modules/${inside.split("node_modules/").at(-1)}`,
    ),
  );
  return file;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await buildSriCli();
}
