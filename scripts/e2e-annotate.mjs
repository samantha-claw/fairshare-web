#!/usr/bin/env node
// #682: a red E2E run should say where it broke on the run page, not only inside the log.
//
// Reads the output Playwright's `list` reporter wrote, and re-emits each failing test as a GitHub
// error annotation built from the file, line and title Playwright itself printed:
//
//   ::error file=e2e/activity.spec.ts,line=42,title=activity page shows a row::Error: expect(...)
//
// It prints nothing when the run passed, and it always exits 0: the run's status belongs to the
// shell that called this. A parser that could fail the job would turn an unreadable log into a
// second, misleading failure. The status is passed in rather than guessed, because a green log and
// a log from a run that died before printing anything look the same to a text parser.
import { readFileSync } from "node:fs";

// GitHub shows at most 10 error annotations per step; the rest are counted instead of dropped silently.
const MAX_ANNOTATIONS = 10;
const MAX_MESSAGE = 400;

const escapeData = (s) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escapeProperty = (s) => escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

// `  1) [chromium] › e2e/activity.spec.ts:42:5 › activity page shows a row ─────────────`
const HEADER = /^\s*\d+\)\s+(?:\[[^\]]+\]\s*›\s*)?(.+?):(\d+):(\d+)\s*›\s*(.*)$/u;
// The lines of a failure block worth carrying into an annotation; the call log and stack are not.
// `Error Context:` is a path into test-results, which is uploaded and linked; it is not the reason.
const KEEP = /^\s*(Test timeout .*|Error(?! Context:).*|expect\(.*|Locator:.*|Expected:.*|Received:.*|Timed out.*)$/;
// What a run that never reached a test prints instead of a header.
const CRASH = /(Error|Timed out|Timeout|browser has been closed|Executable doesn't exist|net::ERR)/i;

function blocks(lines) {
  const found = [];
  for (const raw of lines) {
    const line = raw.replace(/[\u2500-\u257F]+\s*$/u, "").replace(/\s+$/, "");
    const header = HEADER.exec(line);
    if (header) {
      found.push({ file: header[1], line: header[2], title: header[4], body: [] });
    } else if (found.length) {
      found[found.length - 1].body.push(line);
    }
  }
  return found;
}

function messageFor(block) {
  const kept = block.body.map((l) => l.trim()).filter((l) => l && KEEP.test(l)).slice(0, 3);
  const text = kept.join("\n").slice(0, MAX_MESSAGE);
  return text || `Playwright reported this test as failed; the log above has the detail.`;
}

function main() {
  const path = process.argv[2];
  const status = process.argv[3];
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    console.log(`::error title=E2E::Playwright's output could not be read (${err.code ?? "error"}), so no failing test can be named. The uploaded test-results artifact and the log above are the record.`);
    return;
  }

  // A green run is silent, whatever the log happens to contain.
  if (status === "0") return;

  const lines = text.split(/\r?\n/);
  const failures = blocks(lines);

  if (failures.length) {
    for (const f of failures.slice(0, MAX_ANNOTATIONS)) {
      console.log(`::error file=${escapeProperty(f.file)},line=${escapeProperty(f.line)},title=${escapeProperty(f.title || f.file)}::${escapeData(messageFor(f))}`);
    }
    if (failures.length > MAX_ANNOTATIONS) {
      console.log(`::warning::${failures.length} tests failed; the first ${MAX_ANNOTATIONS} are annotated above. The rest are in the log and in test-results/.`);
    }
    return;
  }

  // No header: the run died before it could name a test (a crash, a timeout, a missing browser).
  const crash = lines.map((l) => l.trim()).filter((l) => l && CRASH.test(l)).slice(-2).join("\n");
  console.log(`::error title=E2E ran no test::${escapeData((crash || "Playwright failed without naming a test.").slice(0, MAX_MESSAGE))}`);
}

main();
