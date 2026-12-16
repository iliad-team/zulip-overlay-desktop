#!/usr/bin/env node
// Checks the feature register (features.md), and with --base that a branch
// has taken the documentation step: development.md, "Feature register".
//
//   node tools/check-features.mjs
//       The register itself: every entry is filled in, entries that name
//       other entries name ones that exist, and every feature and every
//       switch of app/overlay/overlay.js has an entry.
//   node tools/check-features.mjs --base origin/overlay
//       Also: if the branch changes the app's or the extension's code, it
//       either changes features.md or says why features.md is still true,
//       in a line "Features: unchanged, because ..." of a commit message
//       (or of the pull request's description, which the workflow passes
//       in FEATURES_PR_BODY).

import {execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import {fileURLToPath} from "node:url";

export const registerFile = "features.md";

// What every entry says, in this order.
export const fields = [
  "Does",
  "Where",
  "Switch",
  "Data",
  "Meets",
  "Code",
  "Checked by",
  "Since",
];

const idPattern = /\b[A-Z]\d{1,2}\b/g;

// The entries of the register: {id, name, fields: Map(field -> text)}.
// An entry is a heading "### F1 · Votes" followed by a list with one item
// "- **Field:** text" for each field; an item may run over several lines.
export function parseRegister(markdown) {
  const entries = [];
  let entry;
  let field;
  for (const line of markdown.split("\n")) {
    const heading = /^### ([A-Z]\d{1,2}) · (.+)$/.exec(line);
    if (heading !== null) {
      entry = {id: heading[1], name: heading[2].trim(), fields: new Map()};
      entries.push(entry);
      field = undefined;
      continue;
    }

    if (line.startsWith("#")) {
      entry = undefined;
      field = undefined;
      continue;
    }

    if (entry === undefined) {
      continue;
    }

    const item = /^- \*\*([^*:]+):\*\*\s*(.*)$/.exec(line);
    if (item !== null) {
      field = item[1].trim();
      entry.fields.set(field, item[2].trim());
    } else if (field !== undefined && /^\s+\S/.test(line)) {
      entry.fields.set(
        field,
        `${entry.fields.get(field)} ${line.trim()}`.trim(),
      );
    } else {
      field = undefined;
    }
  }

  return entries;
}

// What is wrong with the register's form, as a list of sentences.
export function registerProblems(entries) {
  const problems = [];
  const ids = new Set();
  for (const entry of entries) {
    if (ids.has(entry.id)) {
      problems.push(`${entry.id} is the id of two entries.`);
    }

    ids.add(entry.id);
  }

  for (const entry of entries) {
    for (const field of fields) {
      const text = entry.fields.get(field);
      if (text === undefined) {
        problems.push(`${entry.id} (${entry.name}) has no "${field}".`);
      } else if (text === "" || /^(todo|tbd|\?+|…|\.\.\.)\.?$/i.test(text)) {
        problems.push(
          `${entry.id} (${entry.name}): "${field}" is not filled in. If there is nothing to say, say so in words ("None", "Nothing leaves the computer").`,
        );
      }
    }

    for (const field of entry.fields.keys()) {
      if (!fields.includes(field)) {
        problems.push(
          `${entry.id} (${entry.name}) has a "${field}", which is not one of: ${fields.join(", ")}.`,
        );
      }
    }

    for (const other of (entry.fields.get("Meets") ?? "").match(idPattern) ??
      []) {
      if (!ids.has(other)) {
        problems.push(
          `${entry.id} (${entry.name}) says it meets ${other}, which has no entry.`,
        );
      }
    }
  }

  return problems;
}

// The features the overlay script itself names: the "F1 votes ..." lines of
// its opening comment, and the switches of its settings panel.
export function overlayFeatures(script) {
  const ids = [...script.matchAll(/^\/\/ {3}(F\d+) /gm)].map(
    (match) => match[1],
  );
  const list = /\n {2}const features = \[\n([\s\S]*?)\n {2}\];/.exec(script);
  const switches =
    list === null
      ? undefined
      : [...list[1].matchAll(/^\s*\["([a-z]+)",/gm)].map((match) => match[1]);
  return {ids, switches};
}

export function overlayProblems(entries, script) {
  const problems = [];
  const {ids, switches} = overlayFeatures(script);
  if (ids.length === 0 || switches === undefined || switches.length === 0) {
    return [
      "app/overlay/overlay.js no longer lists its features where tools/check-features.mjs reads them (the opening comment and `const features`); teach the check the new place.",
    ];
  }

  const known = new Set(entries.map((entry) => entry.id));
  for (const id of ids) {
    if (!known.has(id)) {
      problems.push(
        `app/overlay/overlay.js names feature ${id}, which has no entry.`,
      );
    }
  }

  // An overlay entry (F) names its switches in backticks under "Switch".
  const named = new Set(
    entries
      .filter((entry) => entry.id.startsWith("F"))
      .flatMap((entry) =>
        [...(entry.fields.get("Switch") ?? "").matchAll(/`([a-z]+)`/g)].map(
          (match) => match[1],
        ),
      ),
  );
  for (const name of switches) {
    if (!named.has(name)) {
      problems.push(
        `The overlay's settings have a switch \`${name}\`, which no entry names under "Switch".`,
      );
    }
  }

  for (const name of named) {
    if (!switches.includes(name)) {
      problems.push(
        `An entry names the switch \`${name}\`, which the overlay's settings do not have.`,
      );
    }
  }

  return problems;
}

// Files whose change can change what the app or the extension does.
export function isFeatureCode(file) {
  if (!file.startsWith("app/") && !file.startsWith("extension/")) {
    return false;
  }

  return !(
    file.endsWith(".md") ||
    /^extension\/test-[^/]+\.mjs$/.test(file) ||
    file === "extension/spectator-shim.js"
  );
}

// A release changes only the version the overlay script calls itself.
export function isVersionOnly(file, changedLines) {
  return (
    file === "app/overlay/overlay.js" &&
    changedLines.length > 0 &&
    changedLines.every((line) => /^\s*const VERSION = "[^"]+";$/.test(line))
  );
}

// The reason given for leaving the register as it is, or undefined. The
// line may stand in a commit message or in the pull request's description.
// What a description's template leaves in a comment is no reason.
export function unchangedReason(text) {
  // Taken out until none is left, so that no comment is put together from
  // the pieces around one that was taken out. One that is never closed
  // runs to the end.
  let written = text;
  let before;
  do {
    before = written;
    written = written.replaceAll(/<!--[\s\S]*?(?:-->|$)/g, "");
  } while (written !== before);

  for (const match of written.matchAll(/^\s*Features:\s*unchanged\b(.*)$/gim)) {
    const reason = match[1]
      .replace(/^[\s,;:.()–—-]*(because\b)?[\s,:]*/i, "")
      .replace(/[\s)]+$/, "");
    if (reason.split(/\s+/).filter((word) => /\w/.test(word)).length >= 3) {
      return reason;
    }
  }

  return undefined;
}

// Which entries differ between two versions of the register.
export function changedEntries(before, after) {
  const text = (entry) =>
    JSON.stringify([entry.name, [...entry.fields.entries()]]);
  const old = new Map(before.map((entry) => [entry.id, text(entry)]));
  const now = new Map(after.map((entry) => [entry.id, text(entry)]));
  return {
    added: [...now.keys()].filter((id) => !old.has(id)),
    removed: [...old.keys()].filter((id) => !now.has(id)),
    changed: [...now.keys()].filter(
      (id) => old.has(id) && old.get(id) !== now.get(id),
    ),
  };
}

// Whether the step was taken. `code` is the changed files that count, after
// a release's version line is set aside.
export function stepVerdict({code, registerChanged, messages}) {
  if (code.length === 0) {
    return {ok: true, why: "No code of the app or the extension is changed."};
  }

  if (registerChanged) {
    return {ok: true, why: `${registerFile} is changed with the code.`};
  }

  const reason = unchangedReason(messages);
  if (reason !== undefined) {
    return {
      ok: true,
      why: `${registerFile} is said to be still true: ${reason}`,
    };
  }

  return {
    ok: false,
    why: `${registerFile} is not changed, and nothing says why.`,
  };
}

function git(root, ...parameters) {
  return execFileSync("git", parameters, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    // What git complains of comes with the error it throws, not on screen.
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function main() {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const baseAt = process.argv.indexOf("--base");
  const base = baseAt === -1 ? undefined : process.argv[baseAt + 1];
  if (baseAt !== -1 && base === undefined) {
    console.error("--base needs a commit or branch, e.g. origin/overlay");
    process.exit(2);
  }

  const registerPath = path.join(root, registerFile);
  if (!fs.existsSync(registerPath)) {
    console.error(`${registerFile} is missing.`);
    process.exit(1);
  }

  const entries = parseRegister(fs.readFileSync(registerPath, "utf8"));
  const problems = [
    ...registerProblems(entries),
    ...overlayProblems(
      entries,
      fs.readFileSync(path.join(root, "app/overlay/overlay.js"), "utf8"),
    ),
  ];
  if (entries.length === 0) {
    problems.push(`${registerFile} has no entries.`);
  }

  if (problems.length > 0) {
    console.error(`${registerFile} is not in order:\n`);
    for (const problem of problems) {
      console.error(`  - ${problem}`);
    }

    console.error(`\nThe form of an entry is at the top of ${registerFile}.`);
    process.exit(1);
  }

  console.log(`${registerFile}: ${entries.length} entries, all filled in.`);
  if (base === undefined) {
    return;
  }

  const from = git(root, "merge-base", base, "HEAD").trim();
  const files = git(root, "diff", "--name-only", from, "HEAD")
    .split("\n")
    .filter((file) => file !== "");
  const code = files.filter(isFeatureCode).filter((file) => {
    const lines = git(root, "diff", "-U0", from, "HEAD", "--", file)
      .split("\n")
      .filter((line) => /^[+-](?![+-]{2} )/.test(line))
      .map((line) => line.slice(1));
    return !isVersionOnly(file, lines);
  });
  const registerChanged = files.includes(registerFile);
  const messages = [
    git(root, "log", "--format=%B", `${from}..HEAD`),
    process.env.FEATURES_PR_BODY ?? "",
  ].join("\n");
  const verdict = stepVerdict({code, registerChanged, messages});

  if (registerChanged) {
    let before = [];
    try {
      before = parseRegister(git(root, "show", `${from}:${registerFile}`));
    } catch {
      // The register is new on this branch.
    }

    const {added, removed, changed} = changedEntries(before, entries);
    for (const [what, ids] of [
      ["New entries", added],
      ["Changed entries", changed],
      ["Removed entries", removed],
    ]) {
      if (ids.length > 0) {
        console.log(`${what}: ${ids.join(", ")}`);
      }
    }
  }

  if (verdict.ok) {
    console.log(`Feature documentation step: taken. ${verdict.why}`);
    return;
  }

  console.error(`
Feature documentation step: not taken. ${verdict.why}

This branch changes code of the app or the extension:
${code.map((file) => `  ${file}`).join("\n")}

Before it can be merged, do one of the two:

  1. If it changes what the app does, what it keeps or sends, or what a
     feature needs from Zulip's page or from another feature: change
     ${registerFile} in this branch so that it is true of the app as the
     branch leaves it. A new feature gets an entry of its own; "Meets" is
     the field that matters most.

  2. If ${registerFile} is still true as it stands (a fix that makes the app
     do what its entry already says, a refactoring, a change of looks that
     no entry describes): say so and why, in one line of a commit message
     or of the pull request's description:

         Features: unchanged, because <the reason, in a few words>

     A commit that is already pushed need not be rewritten; an empty one
     will do: git commit --allow-empty -m "..." with that line in it.

development.md, "Feature register", says more.`);
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
