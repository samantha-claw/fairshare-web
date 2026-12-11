// Fails CI when `npm audit --omit=dev` reports an advisory on any package that is
// not allowlisted below.
//
// Why an allowlist and not `--audit-level=high`: every remaining advisory has
// exactly one fix available, `next@16.5.1`. That is a major upgrade (React 19,
// eslint-config-next 16, middleware and i18n review) and it is tracked as its own
// issue. Until it lands, a green run here means "nothing new since the allowlist
// was written", NOT "no advisories". The allowlisted packages are printed on every
// run so the open advisories stay visible instead of being hidden by the gate.
import { readFileSync } from 'node:fs';

const ALLOWED = new Set(['next', 'postcss']);

const reportPath = process.argv[2] ?? 'audit-report.json';

let report;
try {
  report = JSON.parse(readFileSync(reportPath, 'utf8'));
} catch (error) {
  console.error(`audit gate: FAILED - could not read ${reportPath}: ${error.message}`);
  console.error('audit gate: a missing or unparseable report is a failure, not a pass.');
  process.exit(1);
}

if (report.error) {
  console.error(`audit gate: FAILED - npm audit did not complete: ${JSON.stringify(report.error)}`);
  process.exit(1);
}

const vulnerabilities = report.vulnerabilities ?? {};
const names = Object.keys(vulnerabilities).sort();
const allowlisted = names.filter((name) => ALLOWED.has(name));
const unexpected = names.filter((name) => !ALLOWED.has(name));

const counts = report.metadata?.vulnerabilities ?? {};
console.log(
  `audit gate: ${names.length} package(s) with advisories - critical ${counts.critical ?? 0}, high ${counts.high ?? 0}, moderate ${counts.moderate ?? 0}, low ${counts.low ?? 0}`,
);

function advisories(vulnerability) {
  return (vulnerability.via ?? []).map((via) =>
    typeof via === 'string' ? `via ${via}` : `${via.severity}: ${via.title} (${via.url})`,
  );
}

for (const name of allowlisted) {
  const vulnerability = vulnerabilities[name];
  console.log(`  allowlisted ${name} ${vulnerability.severity}, range ${vulnerability.range}`);
  for (const advisory of advisories(vulnerability)) {
    console.log(`    ${advisory}`);
  }
}

if (unexpected.length > 0) {
  console.error('audit gate: FAILED - advisories outside the allowlist:');
  for (const name of unexpected) {
    const vulnerability = vulnerabilities[name];
    console.error(`  ${name} ${vulnerability.severity}, range ${vulnerability.range}`);
    for (const advisory of advisories(vulnerability)) {
      console.error(`    ${advisory}`);
    }
  }
  console.error('audit gate: remove the dependency, bump it, or (with a reason) add it to ALLOWED.');
  process.exit(1);
}

console.log(
  'audit gate: OK - nothing outside the allowlist. This does not mean "no advisories": next and postcss are still open until the Next 16 upgrade.',
);
