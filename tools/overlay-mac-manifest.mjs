// Writes mac-update.json beside the macOS zips electron-builder produced.
// The app's own macOS updater (app/main/mac-updater.ts) reads it.
//
//   node tools/overlay-mac-manifest.mjs [dist] [version]
//
// The version defaults to package.json's.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const directory = process.argv[2] ?? "dist";
const manifest = JSON.parse(fs.readFileSync("package.json", "utf8"));
const version = process.argv[3] ?? manifest.version;
// The zips are named as the packaging settings name them, which a test
// build changes (tools/overlay-test-build.mjs).
const named = (arch) =>
  manifest.build.mac.artifactName
    .replace("${version}", version)
    .replace("${arch}", arch)
    .replace("${ext}", "zip");
const files = {};
for (const arch of ["arm64", "x64"]) {
  const name = named(arch);
  const file = path.join(directory, name);
  if (!fs.existsSync(file)) {
    continue;
  }

  const sha512 = crypto
    .createHash("sha512")
    .update(fs.readFileSync(file))
    .digest("hex");
  files[arch] = {name, sha512, size: fs.statSync(file).size};
}

if (Object.keys(files).length === 0) {
  throw new Error(`no ${named("<arch>")} in ${directory}`);
}

const target = path.join(directory, "mac-update.json");
fs.writeFileSync(target, `${JSON.stringify({version, files}, undefined, 2)}\n`);
console.log(`${target}: ${version} ${Object.keys(files).join(", ")}`);
