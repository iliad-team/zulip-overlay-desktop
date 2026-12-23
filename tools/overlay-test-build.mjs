#!/usr/bin/env node
// Turns the checkout it is run in into the source of a TEST BUILD of the
// app: one that talks to the test copy of the overlay service, says so in
// its window, installs beside a released copy instead of over it, and never
// updates itself. Run by the workflow "Overlay build" when it is started by
// hand with "test" ticked (development.md, "Test builds"); never for a tag,
// which is how a release is built.
//
//   node tools/overlay-test-build.mjs
//
// It changes package.json in the working copy and writes
// build/test-build.json. Neither change is ever committed: the mark file is
// ignored by git, and this script refuses to run where a release is built.

import fs from "node:fs";
import process from "node:process";

const environment = process.env;
if (
  environment.GITHUB_REF_TYPE === "tag" ||
  (environment.GITHUB_REF ?? "").startsWith("refs/tags/")
) {
  console.error("A tag builds a release, and a release is never a test build.");
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync("package.json", "utf8"));
const number = /^\d+$/.test(environment.GITHUB_RUN_NUMBER ?? "")
  ? environment.GITHUB_RUN_NUMBER
  : "0";
const branch = environment.GITHUB_REF_NAME ?? "a local checkout";
const commit = environment.GITHUB_SHA ?? "";

// Its own name, so its own folder for settings, sign-in and the SRI library,
// and its own place among the installed programs: a released copy on the
// same computer is not touched.
manifest.productName = "Iliad Overlay Test";
// The packager names the folder downloaded updates wait in after this.
manifest.name = "iliad-overlay-test";
manifest.desktopName = "ac.iliad.OverlayTest.desktop";
manifest.build.appId = "ac.iliad.overlay.test";
// Told apart from a release by its version and its file names.
manifest.version = `${manifest.version}-test.${number}`;
for (const target of ["mac", "linux", "nsis"]) {
  manifest.build[target].artifactName = manifest.build[
    target
  ].artifactName.replace("Iliad-Overlay-", "Iliad-Overlay-Test-");
}

// Where it updates from. A test build that is to follow the test builds
// (ILIAD_TEST_FOLLOW=true, set by the workflow when the build is also
// published there) looks at the assets of the pre-release "Test builds",
// and nowhere else: the channel is named, because the packager would
// otherwise name the update files after the "test" in the version. Any
// other test build has nowhere to update from: null, because without the
// setting the packager takes the repository's releases as the place and
// writes that into the app. The app also refuses to look (autoupdater.ts).
const follows = environment.ILIAD_TEST_FOLLOW === "true";
const updates = `https://github.com/${environment.GITHUB_REPOSITORY ?? "iliad-team/zulip-overlay-desktop"}/releases/download/overlay-test-builds`;
manifest.build.publish = follows
  ? {provider: "generic", url: updates, channel: "latest"}
  : null;
fs.writeFileSync("package.json", `${JSON.stringify(manifest, null, 2)}\n`);

// What the app finds among its resources and knows itself by
// (`overlayTestBuild` in app/common/overlay-config.ts).
fs.mkdirSync("build", {recursive: true});
fs.writeFileSync(
  "build/test-build.json",
  `${JSON.stringify(
    {
      branch,
      commit,
      built: new Date().toISOString(),
      ...(follows && {updates}),
    },
    null,
    2,
  )}\n`,
);
console.log(
  `Test build ${manifest.version} of ${branch}${commit === "" ? "" : ` (${commit.slice(0, 7)})`}: "${manifest.productName}", ${manifest.build.appId}; ${follows ? `updates itself from ${updates}` : "does not update itself"}.`,
);
