/**
 * Change the shared password of the scheduled jobs: Vercel (CRON_SECRET) and the
 * database functions that send it. A PERSON runs this, never an agent on its own.
 *
 *   node scripts/rotate-cron-secret.mjs          look only: is everything ready?
 *   node scripts/rotate-cron-secret.mjs --yes    change it
 *
 * Needs: `vercel` logged in and linked to this project, `npx supabase` logged in.
 * The new value is made here and is never printed, never an argument, never in the repo.
 *
 * Order: Vercel value -> redeploy -> live site accepts it -> database -> check.
 * If a step fails it puts the old value back, so the jobs go on as before. If it was
 * killed halfway (jobs refused with 401), run it again: it starts over with a fresh value.
 */
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PROJECT = "drinkbring-dashboard";
const SITE = process.env.ROTATE_SITE || "https://drinkbring-dashboard.vercel.app";
const DB = process.env.ROTATE_DB || "aiyosscshyvsozookfeb";
// Reads open posts in Buffer and nothing else, so it is the safe job to test with.
const TEST_JOB = `${SITE}/api/cron/social-sync`;
const GO = process.argv.includes("--yes");
const ANY_TIME = process.argv.includes("--any-time");
const FAST = process.env.ROTATE_FAST === "1"; // tests only: no waiting

const TMP = "drinkbring-rotate-";

const sleep = (ms) => new Promise((r) => setTimeout(r, FAST ? 5 : ms));
const md5 = (s) => createHash("md5").update(s).digest("hex");
const say = (s) => console.log(s);

class Stop extends Error {}

function run(cmd, args, input) {
  const line = [cmd, ...args].map((a) => (/[\s"]/.test(a) ? `"${a}"` : a)).join(" ");
  const r = spawnSync(line, {
    cwd: ROOT, input: input ?? "", encoding: "utf8", shell: true, timeout: 900_000, maxBuffer: 2e7,
  });
  return { ok: r.status === 0, out: r.stdout ?? "", err: r.stderr ?? "" };
}

async function retry(what, fn, times = 4) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof Stop || i >= times) throw e instanceof Stop ? e : new Stop(`${what}: ${e.message}`);
      await sleep(4000);
    }
  }
}

/** The first JSON object in a command's output. */
function json(text) {
  const at = text.indexOf("{");
  if (at < 0) throw new Error("no answer");
  return JSON.parse(text.slice(at, text.lastIndexOf("}") + 1));
}

/** What a run that was killed may have left behind. */
function sweep() {
  for (const d of readdirSync(tmpdir())) {
    if (d.startsWith(TMP)) rmSync(join(tmpdir(), d), { recursive: true, force: true });
  }
  rmSync(join(ROOT, "supabase", ".temp"), { recursive: true, force: true });
}

/** Run SQL from a temp file outside the repo, so nothing secret is an argument. */
function sql(text, { write = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), TMP));
  const file = join(dir, "q.sql").replaceAll("\\", "/");
  try {
    writeFileSync(file, text, { mode: 0o600 });
    const r = run("npx", ["--yes", "supabase@latest", "db", "query", `--remote=${DB}`, write ? "--yes" : "--read-only", "--file", file]);
    // Never pass the tool's own words on: an SQL error can quote the statement.
    if (!r.ok) throw new Error("the database tool refused or did not answer");
    return json(r.out).rows ?? [];
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(join(ROOT, "supabase", ".temp"), { recursive: true, force: true });
  }
}

const jobs = () => retry("Database", async () => sql(`
  select p.proname as name,
         regexp_count(p.prosrc, '''([0-9a-f]{64}|<CRON_SECRET>)''') as hits,
         md5(substring(p.prosrc from '''([0-9a-f]{64})''')) as print
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prokind = 'f' and p.prosrc like '%X-Cron-Secret%'
   order by 1`));

/** The password the database holds now. Kept in memory only. */
async function databaseSecret() {
  const rows = await retry("Database", async () => sql(`
    select distinct substring(p.prosrc from '''([0-9a-f]{64})''') as s
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prokind = 'f' and p.prosrc like '%X-Cron-Secret%'`));
  const found = rows.map((x) => x.s).filter(Boolean);
  return found.length === 1 ? found[0] : null;
}

const saveInVercel = (secret) => retry("Vercel", async () => {
  const r = run("vercel", ["env", "add", "CRON_SECRET", "production", "--force", "--yes", "--sensitive"], secret);
  if (!r.ok) throw new Error("the password was not saved");
});

const restart = (url) => retry("Vercel", async () => {
  const r = run("vercel", ["redeploy", url, "--target", "production"]);
  if (!r.ok) throw new Error("the restart did not finish");
}, 2);

async function liveAccepts(secret) {
  let status = 0;
  for (let i = 0; i < 40; i++) {
    status = await knock(secret);
    if (status === 200) return 200;
    await sleep(8000);
  }
  return status;
}

/** The database still has `old`: make the hosting agree with it again. */
async function putBack(old, url) {
  say("    Putting the old password back...");
  try {
    await saveInVercel(old);
    if ((await knock(old)) !== 200) {
      await restart(url);
      if ((await liveAccepts(old)) !== 200) return false;
    }
    return true;
  } catch {
    return false;
  }
}

const deployments = () => retry("Vercel", async () => {
  const r = run("vercel", ["ls", PROJECT, "--prod", "--format", "json"]);
  if (!r.ok) throw new Error("no answer");
  return json(r.out).deployments;
});

async function knock(secret) {
  return retry("Live site", async () => {
    const res = await fetch(TEST_JOB, {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(60_000),
      headers: { "Content-Type": "application/json", "X-Cron-Secret": secret }, body: "{}",
    });
    await res.arrayBuffer();
    return res.status;
  });
}

/** Wait until no production build is running, so none can finish late with the old value. */
async function quietDeployments() {
  for (let i = 0, calm = 0; i < 60; i++) {
    const list = await deployments();
    calm = list.some((d) => ["BUILDING", "QUEUED", "INITIALIZING"].includes(d.state)) ? 0 : calm + 1;
    if (calm >= 2) return list.find((d) => d.state === "READY");
    await sleep(15_000);
  }
  throw new Stop("A build is still running after 15 minutes. Nothing was changed.");
}

async function main() {
  sweep();
  const now = new Date();
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
  if (GO && !ANY_TIME && minute >= 90 && minute <= 390) {
    throw new Stop("The nightly jobs run 02:00 to 06:00 UTC. Run this after 06:30 UTC (or add --any-time). Nothing was changed.");
  }

  say("1/6 Looking at the hosting and the database...");
  const link = JSON.parse(readFileSync(join(ROOT, ".vercel", "project.json"), "utf8"));
  if (link.projectName !== PROJECT) throw new Stop(`This folder is linked to ${link.projectName}. Nothing was changed.`);
  const before = await jobs();
  const odd = before.filter((j) => Number(j.hits) !== 1);
  if (before.length < 7 || odd.length) {
    throw new Stop(`Expected 7 or more jobs with one password each, found ${before.length}, odd: ${odd.map((j) => j.name).join(", ") || "none"}. Nothing was changed.`);
  }
  const live = await quietDeployments();
  if (!live) throw new Stop("No live build found. Nothing was changed.");
  say(`    ${before.length} jobs, live build found.`);
  if (!GO) return say("Ready. Nothing was changed (add --yes to change the password).");

  const secret = randomBytes(32).toString("hex");
  const migration = readFileSync(join(ROOT, "db", "061_cron_secret_change.sql"), "utf8");
  if (migration.split("'<CRON_SECRET>'").length !== 2) throw new Stop("db/061 has changed. Nothing was changed.");

  const old = await databaseSecret();
  if (!old) throw new Stop("The jobs do not share one password. Nothing was changed.");

  try {
    say("2/6 Saving the new password in Vercel...");
    await saveInVercel(secret);
    say("3/6 Restarting the live site with it (2 to 4 minutes)...");
    await restart(live.url);
    say("4/6 Waiting until the live site accepts it...");
    const status = await liveAccepts(secret);
    if (status !== 200) throw new Stop(`The live site still answers ${status}`);
    say("5/6 Giving the jobs the new password...");
    await retry("Database", async () => sql(migration.replace("<CRON_SECRET>", secret), { write: true }));
    if (!(await jobs()).every((j) => j.print === md5(secret))) throw new Stop("The jobs did not get it");
  } catch (e) {
    const why = e instanceof Stop ? e.message : "unexpected problem";
    // The database change is all or nothing, so it holds either the new value or the old one.
    const held = await jobs().then((all) => all.every((j) => j.print === md5(secret)), () => null);
    if (held === null) throw new Stop(`${why}. Could not see what the database holds: jobs may be refused. Run this again soon.`);
    if (!held) {
      const back = await putBack(old, live.url);
      throw new Stop(`${why}. ${back ? "The old password is back, the jobs work as before." : "Could NOT put the old password back: jobs may be refused. Run this again soon."}`);
    }
  }

  say("6/6 Checking...");
  let oldStatus = await knock(old);
  for (let i = 0; i < 6 && oldStatus !== 401; i++) {
    await sleep(8000);
    oldStatus = await knock(old);
  }
  if (oldStatus !== 401) throw new Stop(`The OLD password still gets ${oldStatus}, expected 401. Run this again.`);
  say(`Done. ${before.length} jobs use the new password, the live site accepts it and refuses the old one.`);
}

main().catch((e) => {
  console.error(`STOPPED: ${e instanceof Stop ? e.message : "unexpected problem: " + e.name}`);
  process.exitCode = 1;
});
