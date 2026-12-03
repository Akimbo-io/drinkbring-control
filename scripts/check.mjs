/**
 * One pass/fail command for every change.
 *
 *   pnpm check         types, lint errors, all tests and the repo rules (under a minute)
 *   pnpm check:full    the same plus the production build (what GitHub runs)
 *
 * Needs no keys and touches nothing outside the repo. Prints one line per step and,
 * for a failed step, its last lines. Exit code 0 = everything passed.
 */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";

const tests = (ext) => readdirSync("scripts").filter((f) => f.startsWith("_") && f.endsWith(`.test.${ext}`)).map((f) => `scripts/${f}`);
const steps = [
  ["types", "pnpm", ["exec", "tsc", "--noEmit"]],
  ["lint", "pnpm", ["exec", "eslint", "src", "--quiet"]],
  ["tests (ts)", "pnpm", ["exec", "tsx", "--test", ...tests("mts")]],
  ["tests (js, repo rules)", "node", ["--test", ...tests("mjs")]],
  ...(process.argv.includes("--full") ? [["build", "pnpm", ["build"]]] : []),
];

let failed = 0;
for (const [name, cmd, args] of steps) {
  const t0 = Date.now();
  // shell: pnpm is a .cmd file on Windows. Every argument here is a fixed word or a repo file name.
  const r = spawnSync([cmd, ...args].join(" "), { shell: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  if (!ok) console.log(`${r.stdout ?? ""}${r.stderr ?? ""}`.trim().split(/\r?\n/).slice(-40).join("\n"));
}
console.log(failed ? `\n${failed} of ${steps.length} steps failed` : `\nAll ${steps.length} steps passed`);
process.exit(failed ? 1 : 0);
