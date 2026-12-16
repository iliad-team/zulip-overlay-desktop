// The check that holds pull requests to the feature register
// (tools/check-features.mjs): node --test tests/features.test.mjs

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import {
  changedEntries,
  fields,
  isFeatureCode,
  isVersionOnly,
  overlayFeatures,
  overlayProblems,
  parseRegister,
  registerProblems,
  stepVerdict,
  unchangedReason,
} from "../tools/check-features.mjs";

const entry = (id, name, change = {}) => {
  const values = {
    Does: "Something a person can see.",
    Where: "Desktop app.",
    Switch: "None.",
    Data: "Nothing leaves the computer.",
    Meets: "Nothing else.",
    Code: "`app/x.ts`",
    "Checked by": "Nothing automated.",
    Since: "Not released.",
    ...change,
  };
  return [
    `### ${id} · ${name}`,
    "",
    ...Object.entries(values)
      .filter(([, text]) => text !== undefined)
      .map(([field, text]) => `- **${field}:** ${text}`),
    "",
  ].join("\n");
};

test("an entry is read with all its items, over several lines too", () => {
  const [read] = parseRegister(
    [
      "# Register",
      "",
      "- **Does:** not part of an entry",
      "",
      "### F1 · Votes",
      "",
      "- **Does:** Arrows and a score",
      "  on each topic.",
      "- **Where:** Both.",
      "",
      "A paragraph between items belongs to none.",
      "",
      "## Next part",
      "",
      "- **Switch:** not part of F1",
    ].join("\n"),
  );
  assert.equal(read.id, "F1");
  assert.equal(read.name, "Votes");
  assert.deepEqual(
    [...read.fields],
    [
      ["Does", "Arrows and a score on each topic."],
      ["Where", "Both."],
    ],
  );
});

test("a complete entry has nothing wrong with it", () => {
  assert.deepEqual(registerProblems(parseRegister(entry("S1", "Thing"))), []);
});

test("an entry must have every item, filled in", () => {
  for (const field of fields) {
    const missing = registerProblems(
      parseRegister(entry("S1", "Thing", {[field]: undefined})),
    );
    assert.equal(missing.length, 1, field);
    assert.match(missing[0], new RegExp(`has no "${field}"`));
    for (const empty of ["", "TODO", "tbd.", "?", "..."]) {
      const unfilled = registerProblems(
        parseRegister(entry("S1", "Thing", {[field]: empty})),
      );
      assert.equal(unfilled.length, 1, `${field}: ${empty}`);
      assert.match(unfilled[0], /not filled in/);
    }
  }
});

test("an item that is not of the form is refused", () => {
  const problems = registerProblems(
    parseRegister(`${entry("S1", "Thing")}- **Notes:** more\n`),
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0], /"Notes", which is not one of/);
});

test("an id is used once, and Meets names entries that exist", () => {
  const twice = registerProblems(
    parseRegister(entry("S1", "One") + entry("S1", "Two")),
  );
  assert.ok(twice.some((problem) => /two entries/.test(problem)));
  const register = parseRegister(
    entry("S1", "One", {Meets: "S2 and F9."}) + entry("S2", "Two"),
  );
  assert.deepEqual(registerProblems(register), [
    "S1 (One) says it meets F9, which has no entry.",
  ]);
});

const script = [
  "// Overlay.",
  "//   F1 votes            arrows",
  "//                       more about F1",
  "//   F2 replies          a button",
  "(() => {",
  "  const features = [",
  '    ["votes", "Votes and vote sorting"],',
  '    ["replies", "Replies"],',
  "  ];",
  '  const VERSION = "0.3.6-alpha";',
  "})();",
].join("\n");

test("the overlay script's own list of features is read", () => {
  assert.deepEqual(overlayFeatures(script), {
    ids: ["F1", "F2"],
    switches: ["votes", "replies"],
  });
});

test("every overlay feature and switch has an entry, and no entry names a switch that is gone", () => {
  const both =
    entry("F1", "Votes", {Switch: "`votes`, in the settings."}) +
    entry("F2", "Replies", {Switch: "`replies`."});
  assert.deepEqual(overlayProblems(parseRegister(both), script), []);
  assert.deepEqual(
    overlayProblems(
      parseRegister(entry("F1", "Votes", {Switch: "`votes`."})),
      script,
    ),
    [
      "app/overlay/overlay.js names feature F2, which has no entry.",
      'The overlay\'s settings have a switch `replies`, which no entry names under "Switch".',
    ],
  );
  const gone = overlayProblems(
    parseRegister(both + entry("F3", "Threads", {Switch: "`threads`."})),
    script,
  );
  assert.equal(gone.length, 1);
  assert.match(gone[0], /`threads`, which the overlay's settings do not have/);
  // Other parts of the app may write what they like in backticks.
  assert.deepEqual(
    overlayProblems(
      parseRegister(both + entry("S1", "Thing", {Switch: "The box `skin`."})),
      script,
    ),
    [],
  );
});

test("a script whose list has moved is reported, not passed", () => {
  const problems = overlayProblems(parseRegister(entry("F1", "Votes")), "");
  assert.equal(problems.length, 1);
  assert.match(problems[0], /no longer lists its features/);
});

test("which files count as code of the app or the extension", () => {
  for (const file of [
    "app/overlay/overlay.js",
    "app/overlay/overlay.css",
    "app/main/sri.ts",
    "app/renderer/main.html",
    "extension/background.js",
    "extension/build.mjs",
  ]) {
    assert.equal(isFeatureCode(file), true, file);
  }

  for (const file of [
    "features.md",
    "development.md",
    "package.json",
    "tests/sri-ui.test.mjs",
    "tools/check-features.mjs",
    ".github/workflows/overlay-build.yml",
    "extension/README.md",
    "extension/test-muse.mjs",
    "extension/spectator-shim.js",
  ]) {
    assert.equal(isFeatureCode(file), false, file);
  }
});

test("a release's version line is not a change to document", () => {
  const version = [
    '  const VERSION = "0.3.6-alpha";',
    '  const VERSION = "0.3.7";',
  ];
  assert.equal(isVersionOnly("app/overlay/overlay.js", version), true);
  assert.equal(
    isVersionOnly("app/overlay/overlay.js", [...version, "  const x = 1;"]),
    false,
  );
  assert.equal(isVersionOnly("app/overlay/overlay.js", []), false);
  assert.equal(isVersionOnly("app/main/sri.ts", version), false);
});

test("the line that says the register is still true needs a reason", () => {
  assert.equal(
    unchangedReason(
      "Fix a crash\n\nFeatures: unchanged, because the vote button did this already\n",
    ),
    "the vote button did this already",
  );
  assert.equal(
    unchangedReason("features: Unchanged — only moves code between files"),
    "only moves code between files",
  );
  assert.equal(
    unchangedReason("Features: unchanged (renames two functions)"),
    "renames two functions",
  );
  for (const none of [
    "Fix a crash",
    "Features: unchanged",
    "Features: unchanged, because",
    "Features: unchanged, because refactor",
    "Features: unchanged.",
    "The Features: unchanged line is missing a reason here too",
    "Features: changed, see the register",
  ]) {
    assert.equal(unchangedReason(none), undefined, none);
  }

  // The pull request template's line, left as it comes, gives no reason.
  assert.equal(
    unchangedReason(
      fs.readFileSync(".github/PULL_REQUEST_TEMPLATE.md", "utf8"),
    ),
    undefined,
  );
  assert.equal(
    unchangedReason(
      "Features: unchanged, because <!-- the reason --> it only renames a file",
    ),
    "it only renames a file",
  );

  // Nor does a comment made of the pieces around another, or one left open.
  for (const none of [
    "Features: unchanged, because <!<!-- a -->-- the reason goes here -->",
    "Features: unchanged, because <!-- the reason goes here",
    "<!--\nFeatures: unchanged, because it only renames a file\n",
  ]) {
    assert.equal(unchangedReason(none), undefined, none);
  }

  // A line without a reason does not hide a later one that has it.
  assert.equal(
    unchangedReason(
      "Features: unchanged\n\nFeatures: unchanged, because it is a fix",
    ),
    "it is a fix",
  );
});

test("the step: nothing to do, the register changed, a reason given, or not taken", () => {
  assert.equal(
    stepVerdict({code: [], registerChanged: false, messages: ""}).ok,
    true,
  );
  assert.equal(
    stepVerdict({
      code: ["app/main/sri.ts"],
      registerChanged: true,
      messages: "",
    }).ok,
    true,
  );
  const reasoned = stepVerdict({
    code: ["app/main/sri.ts"],
    registerChanged: false,
    messages: "Features: unchanged, because it only fixes a typo",
  });
  assert.equal(reasoned.ok, true);
  assert.match(reasoned.why, /it only fixes a typo/);
  assert.equal(
    stepVerdict({
      code: ["app/main/sri.ts"],
      registerChanged: false,
      messages: "SRI: a new panel",
    }).ok,
    false,
  );
});

test("which entries a change to the register touches", () => {
  const before = parseRegister(entry("S1", "One") + entry("S2", "Two"));
  const after = parseRegister(
    entry("S1", "One", {Data: "Sends the title to a service."}) +
      entry("S3", "Three"),
  );
  assert.deepEqual(changedEntries(before, after), {
    added: ["S3"],
    removed: ["S2"],
    changed: ["S1"],
  });
});

test("the register in this repository is in order", () => {
  const entries = parseRegister(fs.readFileSync("features.md", "utf8"));
  assert.ok(entries.length > 0);
  assert.deepEqual(registerProblems(entries), []);
  assert.deepEqual(
    overlayProblems(entries, fs.readFileSync("app/overlay/overlay.js", "utf8")),
    [],
  );
});
