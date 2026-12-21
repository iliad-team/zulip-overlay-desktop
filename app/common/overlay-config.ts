import fs from "node:fs";
import path from "node:path";
import process from "node:process";

// The overlay script is injected only into these Zulip organizations.
// Every other organization added to the app renders as stock Zulip.
export const overlayHosts = (
  process.env.ZULIP_OVERLAY_HOSTS ?? "alignment-theory.zulipchat.com"
).split(",");

// Where test builds that update themselves find newer ones: the assets of
// the pre-release "Test builds", which no release looks at.
const overlayTestUpdates =
  "https://github.com/iliad-team/zulip-overlay-desktop/releases/download/overlay-test-builds";

// A test build is a copy of the app made to try a branch with real people
// before it is released (development.md, "Test builds"). It knows itself by
// a file among its resources, which only the build started by hand with
// "test" ticked puts there (tools/overlay-test-build.mjs) and a release
// never has. It talks to the test copy of the overlay service, says so in
// its window, and never updates itself to a release: either not at all,
// or, where its mark says so, to newer test builds only.
// ILIAD_OVERLAY_TEST_MARK names such a file for trying this from source.
function testBuild():
  {branch: string; commit: string; updates: string} | undefined {
  try {
    const mark: unknown = JSON.parse(
      fs.readFileSync(
        process.env.ILIAD_OVERLAY_TEST_MARK ??
          path.join(process.resourcesPath, "test-build.json"),
        "utf8",
      ),
    );
    const {branch, commit, updates} = mark as {
      branch?: unknown;
      commit?: unknown;
      updates?: unknown;
    };
    return {
      branch: typeof branch === "string" ? branch : "",
      commit: typeof commit === "string" ? commit : "",
      // Where it finds newer test builds, if it follows them: never where
      // releases are. "" for one that does not update itself.
      updates:
        typeof updates === "string" && updates.startsWith(overlayTestUpdates)
          ? updates
          : "",
    };
  } catch {
    return undefined;
  }
}

export const overlayTestBuild = testBuild();
export const overlayTestServiceUrl = "https://mcp.iliad.ac/overlay-test";

// Where the overlay service (votes, scores, inline reactions, shared
// projects) lives: the test copy for a test build. Set
// ZULIP_OVERLAY_SERVICE to use one running on this machine for development.
export const overlayServiceUrl =
  process.env.ZULIP_OVERLAY_SERVICE ??
  (overlayTestBuild ? overlayTestServiceUrl : "https://mcp.iliad.ac/overlay");

// Where Muse's compose API (Ask Muse, edits of Muse's replies) lives.
export const museComposeUrl =
  process.env.ZULIP_OVERLAY_MUSE ?? "https://mcp.iliad.ac/muse/compose";

// The zulip-desktop release this fork is based on. Change it when merging a
// newer upstream release.
export const upstreamVersion = "5.14.2";

// Where people download this app. The updater's own address is the `publish`
// setting in package.json.
export const overlayDownloadUrl =
  "https://github.com/iliad-team/zulip-overlay-desktop/releases";

// Where the macOS updater looks for mac-update.json and the zip it names:
// the newest release that is not a pre-release. Must match the `publish`
// address in package.json, which the Windows and Linux updater uses.
// ILIAD_OVERLAY_UPDATE_URL points it elsewhere for the update test.
// A test build that follows the test builds looks there instead, and a
// test build that does not never looks anywhere (autoupdater.ts).
export const overlayUpdateUrl =
  process.env.ILIAD_OVERLAY_UPDATE_URL ??
  (overlayTestBuild && overlayTestBuild.updates !== ""
    ? overlayTestBuild.updates
    : "https://github.com/iliad-team/zulip-overlay-desktop/releases/latest/download");

export function isOverlayUrl(url: string): boolean {
  return URL.canParse(url) && overlayHosts.includes(new URL(url).host);
}
