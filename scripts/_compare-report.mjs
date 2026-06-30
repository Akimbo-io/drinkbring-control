/**
 * Build the redesign comparison report from the per-tab findings + screenshots.
 *
 *   findings: docs/redesign/compare/findings/<tab>.json   (written by the audit workflow)
 *   shots:    docs/redesign/compare/shots/{mockup,real}-<tab>.png
 *   output:   docs/redesign/compare/report.html  (open in a browser)
 *
 * The report shows, per tab: side-by-side mockup vs live screenshots, a
 * section-by-section diff table, and a pickable action per section (defaulting
 * to the auditor's recommendation). "Export my choices" collects everything
 * into copy-pasteable markdown so the picks can come straight back to Claude.
 *
 * Run: node scripts/_compare-report.mjs
 */
import fs from "node:fs";

const ROOT = "C:/Users/babas/OneDrive/Documents/Coding/Alcohol";
const DIR = `${ROOT}/docs/redesign/compare`;
const FINDINGS = `${DIR}/findings`;
const SHOTS = "shots"; // relative to report.html

// Display order + Bulgarian labels + which real screenshot to pair with.
const ORDER = [
  ["login", "Вход", "real-login.png"],
  ["pulse", "Пулс · Команден център", "real-pulse.png"],
  ["catalog", "Каталог", "real-catalog.png"],
  ["competitors", "Конкуренти", "real-competitors.png"],
  ["premium-directions", "Premium Directions (мокъп)", "real-competitors.png"],
  ["social", "Социални", "real-social.png"],
  ["studio", "Студио", "real-studio.png"],
  ["digest", "Дайджест", "real-digest.png"],
  ["log", "Дневник", "real-log.png"],
  ["settings", "Настройки", "real-settings.png"],
];

const FIDELITY = {
  match: ["Съвпада", "#2e7d4f", "#e3f2e8"],
  minor: ["Малки разлики", "#a9791c", "#f8eccd"],
  major: ["Големи разлики", "#c1571f", "#f7e0cf"],
  missing: ["Липсва", "#b3322f", "#f7d8d4"],
  extra: ["Само в реалния", "#2c6f8f", "#d8ecf5"],
};
const VERDICT = {
  close: ["Близко до мокъпа", "#2e7d4f"],
  partial: ["Частично", "#a9791c"],
  diverged: ["Разминава се", "#c1571f"],
};
const RECS = [
  ["keep", "Запази както е"],
  ["tweak", "Малка корекция"],
  ["redesign-to-mockup", "Към мокъпа"],
  ["redesign-fresh", "Нов дизайн"],
  ["add-from-mockup", "Добави от мокъпа"],
  ["remove", "Премахни"],
];

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const exists = (rel) => fs.existsSync(`${DIR}/${rel}`);

function fidelityBadge(f) {
  const [label, fg, bg] = FIDELITY[f] ?? [f, "#555", "#eee"];
  return `<span class="badge" style="color:${fg};background:${bg}">${esc(label)}</span>`;
}

function bar(pct) {
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  const hue = Math.round((p / 100) * 130); // red→green
  return `<div class="bar"><div class="bar-fill" style="width:${p}%;background:hsl(${hue} 55% 45%)"></div><span class="bar-num">${p}%</span></div>`;
}

function recControls(id, current) {
  return `<div class="recs" role="radiogroup" aria-label="Избор за секцията">${RECS.map(
    ([val, label]) => {
      const on = val === current;
      return `<label class="rec ${on ? "rec-on" : ""}"><input type="radio" name="${id}" value="${val}" ${on ? "checked" : ""}> ${esc(label)}</label>`;
    },
  ).join("")}</div>`;
}

function tabBlock([tab, label, realShot], data, idx) {
  const mockup = `${SHOTS}/mockup-${tab}.png`;
  const real = `${SHOTS}/${realShot}`;
  const hasMock = exists(mockup);
  const hasReal = exists(real);
  const verdict = VERDICT[data?.verdict] ?? ["—", "#777"];
  const sections = Array.isArray(data?.sections) ? data.sections : [];

  const rows = sections
    .map((s, i) => {
      const id = `${tab}__${i}`;
      const where = `${s.inMockup ? '<span class="chip">мокъп</span>' : ""}${s.inReal ? '<span class="chip chip-real">реален</span>' : ""}`;
      const diffs = (s.differences ?? [])
        .map((d) => `<li>${esc(d)}</li>`)
        .join("");
      const sev = s.severity
        ? `<span class="sev sev-${esc(s.severity)}">${esc(s.severity)}</span>`
        : "";
      return `<tr data-tab="${tab}" data-fid="${esc(s.fidelity)}" data-def="${esc(s.recommendation || "keep")}">
        <td class="s-name"><div class="s-name-t">${esc(s.name)}</div><div class="s-where">${where} ${sev}</div></td>
        <td>${fidelityBadge(s.fidelity)}</td>
        <td><ul class="diffs">${diffs || "<li class='muted'>—</li>"}</ul>${s.note ? `<div class="note">⮑ ${esc(s.note)}</div>` : ""}</td>
        <td class="rec-cell" data-rec="${esc(s.recommendation || "keep")}">${recControls(id, s.recommendation || "keep")}</td>
      </tr>`;
    })
    .join("");

  return `<section class="tab" id="tab-${tab}">
    <div class="tab-head">
      <div>
        <h2>${idx + 1}. ${esc(label)} <span class="route">${esc(data?.route || "")}</span></h2>
        <p class="summary">${esc(data?.summary || "Няма данни.")}</p>
        ${data?.themeMatch ? `<p class="theme">Тема: ${esc(data.themeMatch)}</p>` : ""}
      </div>
      <div class="tab-score">
        <span class="verdict" style="color:${verdict[1]}">${esc(verdict[0])}</span>
        ${bar(data?.overallFidelity)}
      </div>
    </div>

    <div class="shots">
      <figure>
        <figcaption>Мокъп (целта) <a href="${mockup}" target="_blank">⤢</a></figcaption>
        ${hasMock ? `<div class="frame"><img loading="lazy" src="${mockup}" alt="мокъп ${esc(label)}"></div>` : '<div class="frame missing">няма мокъп</div>'}
      </figure>
      <figure>
        <figcaption>Реалното (сега) <a href="${real}" target="_blank">⤢</a></figcaption>
        ${hasReal ? `<div class="frame"><img loading="lazy" src="${real}" alt="реален ${esc(label)}"></div>` : '<div class="frame missing">няма реален екран</div>'}
      </figure>
    </div>

    <table class="sections">
      <thead><tr><th>Секция</th><th>Състояние</th><th>Разлики</th><th>Какво да правим?</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="4" class="muted">Няма анализирани секции.</td></tr>'}</tbody>
    </table>
  </section>`;
}

// ---- load findings ----
const loaded = [];
for (const entry of ORDER) {
  const [tab] = entry;
  const fp = `${FINDINGS}/${tab}.json`;
  let data = null;
  if (fs.existsSync(fp)) {
    try {
      data = JSON.parse(fs.readFileSync(fp, "utf8"));
    } catch (e) {
      console.error(`bad JSON for ${tab}: ${e.message}`);
    }
  } else {
    console.error(`missing findings: ${tab}`);
  }
  loaded.push([entry, data]);
}

const toc = loaded
  .map(([[tab, label], data], i) => {
    const v = VERDICT[data?.verdict] ?? ["—", "#777"];
    return `<a class="toc-item" href="#tab-${tab}"><span class="toc-n">${i + 1}</span><span class="toc-l">${esc(label)}</span><span class="toc-bar">${bar(data?.overallFidelity)}</span><span class="toc-v" style="color:${v[1]}">${esc(v[0])}</span></a>`;
  })
  .join("");

const blocks = loaded.map(([entry, data], i) => tabBlock(entry, data, i)).join("\n");

const html = `<!DOCTYPE html>
<html lang="bg"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Мокъп vs реалност · DrinkBring Control</title>
<style>
:root{--paper:#f6efe4;--paper2:#efe6d7;--card:#fffdf8;--line:#e3d8c4;--ink:#2c2114;--ink2:#5b4a33;--muted:#8a795f;--ox:#7c2d2d;--brass:#9a6b1f}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.55 system-ui,"Segoe UI",sans-serif}
header.top{padding:28px 32px 18px;border-bottom:1px solid var(--line);background:var(--card)}
header.top h1{margin:0;font:600 26px Georgia,serif;letter-spacing:-.01em}
header.top p{margin:6px 0 0;color:var(--muted);max-width:70ch}
.howto{margin:10px 0 0;padding-left:20px;color:var(--ink2);max-width:80ch;font-size:14px}
.howto li{margin:3px 0}
.controls{display:flex;align-items:center;gap:18px;flex-wrap:wrap;margin-top:14px}
.filter{display:inline-flex;align-items:center;gap:7px;font-size:13px;font-weight:600;background:var(--paper2);border:1px solid var(--line);border-radius:8px;padding:7px 12px;cursor:pointer}
.counter{font-size:13px;font-weight:600;color:#fbeede;background:rgba(124,45,45,.85);border-radius:20px;padding:6px 12px;margin-right:10px}
.copied{color:#2e7d4f;font-weight:600;font-size:13px;align-self:center;margin-right:auto}
.wrap{display:grid;grid-template-columns:260px 1fr;gap:0;align-items:start}
nav.toc{position:sticky;top:0;max-height:100vh;overflow:auto;padding:18px 14px;border-right:1px solid var(--line)}
.toc-item{display:grid;grid-template-columns:22px 1fr;grid-template-rows:auto auto;gap:2px 8px;text-decoration:none;color:var(--ink);padding:8px 10px;border-radius:8px;margin-bottom:4px}
.toc-item:hover{background:var(--paper2)}
.toc-n{grid-row:1/3;align-self:center;font:600 12px ui-monospace,monospace;color:var(--muted);text-align:center}
.toc-l{font-weight:600;font-size:13.5px}
.toc-bar{grid-column:2}.toc-v{grid-column:2;font-size:11px}
main{padding:18px 28px 120px;min-width:0}
.legend{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0 20px}
.tab{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:22px;margin-bottom:26px}
.tab-head{display:flex;justify-content:space-between;gap:24px;flex-wrap:wrap;align-items:flex-start}
.tab-head h2{margin:0;font:600 20px Georgia,serif}
.route{font:500 12px ui-monospace,monospace;color:var(--muted);margin-left:8px}
.summary{margin:8px 0 0;max-width:75ch}.theme{margin:4px 0 0;color:var(--muted);font-size:13px;max-width:75ch}
.tab-score{min-width:200px;text-align:right}.verdict{font-weight:700;font-size:13px;display:block;margin-bottom:6px}
.bar{position:relative;height:18px;background:var(--paper2);border-radius:20px;overflow:hidden;min-width:160px}
.bar-fill{height:100%;border-radius:20px}
.bar-num{position:absolute;right:8px;top:0;font:600 11px ui-monospace,monospace;line-height:18px;color:var(--ink)}
.shots{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:18px 0}
figure{margin:0}figcaption{font-weight:600;font-size:12px;color:var(--ink2);margin-bottom:6px;display:flex;justify-content:space-between}
figcaption a{text-decoration:none;color:var(--brass);font-size:15px}
.frame{border:1px solid var(--line);border-radius:10px;overflow:auto;max-height:78vh;background:var(--paper2)}
.frame img{width:100%;display:block}
.frame.missing{display:grid;place-items:center;height:200px;color:var(--muted)}
table.sections{width:100%;border-collapse:collapse;margin-top:10px;font-size:13.5px}
table.sections th{text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);border-bottom:1px solid var(--line);padding:8px 10px}
table.sections td{border-bottom:1px solid var(--line);padding:11px 10px;vertical-align:top}
.s-name-t{font-weight:600}.s-where{margin-top:4px}
.chip{display:inline-block;font-size:10px;background:var(--paper2);border:1px solid var(--line);border-radius:20px;padding:1px 7px;margin-right:3px;color:var(--ink2)}
.chip-real{background:#e9f0f5;border-color:#cfe0ea;color:#2c6f8f}
.sev{font-size:10px;border-radius:20px;padding:1px 7px}.sev-high{background:#f7d8d4;color:#b3322f}.sev-medium{background:#f8eccd;color:#a9791c}.sev-low{background:#e3f2e8;color:#2e7d4f}
.badge{display:inline-block;font-size:11px;font-weight:600;border-radius:20px;padding:2px 9px;white-space:nowrap}
.diffs{margin:0;padding-left:16px}.diffs li{margin:2px 0}
.note{color:var(--muted);font-size:12px;margin-top:5px}
.muted{color:var(--muted)}
.recs{display:flex;flex-direction:column;gap:3px;min-width:155px}
.rec{font-size:12px;padding:3px 7px;border-radius:6px;cursor:pointer;border:1px solid transparent}
.rec:hover{background:var(--paper2)}.rec input{margin-right:5px}
.rec-on{background:#fbf3e0;border-color:#ecdcb6;font-weight:600}
.exportbar{position:fixed;right:22px;bottom:22px;z-index:20}
.exportbar button{background:var(--ox);color:#fbeede;border:none;border-radius:10px;padding:12px 18px;font-weight:600;font-size:14px;cursor:pointer;box-shadow:0 6px 18px rgba(70,30,30,.3)}
dialog{border:1px solid var(--line);border-radius:14px;padding:0;max-width:780px;width:92vw}
dialog .dh{display:flex;justify-content:space-between;align-items:center;padding:14px 18px;border-bottom:1px solid var(--line)}
dialog textarea{width:100%;height:50vh;border:none;padding:16px 18px;font:12.5px/1.5 ui-monospace,monospace;resize:none;outline:none;color:var(--ink)}
dialog .da{padding:12px 18px;border-top:1px solid var(--line);display:flex;gap:8px;justify-content:flex-end}
dialog button{border:1px solid var(--line);background:var(--card);border-radius:8px;padding:8px 14px;cursor:pointer;font-weight:600}
@media(max-width:1000px){.wrap{grid-template-columns:1fr}nav.toc{position:static;max-height:none;border-right:none;border-bottom:1px solid var(--line)}.shots{grid-template-columns:1fr}}
</style></head>
<body>
<header class="top">
  <h1>Мокъп срещу реалност · избери какво да подобрим</h1>
  <ol class="howto">
    <li>Разгледай всеки таб: <b>мокъпът (целта)</b> до <b>реалния екран сега</b>.</li>
    <li>За всяка секция избери действие в колоната <b>„Какво да правим?“</b> (по подразбиране е моята препоръка).</li>
    <li>Натисни <b>„Експортирай избора“</b> долу вдясно, копирай текста и ми го върни — започвам да ги правя.</li>
  </ol>
  <div class="controls">
    <label class="filter"><input type="checkbox" id="onlyDiff"> Покажи само разликите</label>
    <div class="legend">${Object.entries(FIDELITY).map(([k]) => fidelityBadge(k)).join("")}</div>
  </div>
</header>
<div class="wrap">
  <nav class="toc">${toc}</nav>
  <main>${blocks}</main>
</div>
<div class="exportbar"><span id="counter" class="counter"></span><button onclick="exportChoices()">⬇ Експортирай избора</button></div>
<dialog id="dlg">
  <div class="dh"><strong>Твоят избор по секции</strong><button onclick="document.getElementById('dlg').close()">Затвори</button></div>
  <textarea id="out" readonly></textarea>
  <div class="da"><span id="copied" class="copied"></span><button onclick="downloadOut()">Изтегли .md</button><button onclick="copyOut()">Копирай</button></div>
</dialog>
<script>
const REC_LABEL = ${JSON.stringify(Object.fromEntries(RECS))};
function buildMd(){
  const tabs = {}; let actions = 0;
  document.querySelectorAll('section.tab').forEach(sec=>{
    const title = sec.querySelector('h2').textContent.trim();
    const rows = [];
    sec.querySelectorAll('tbody tr[data-tab]').forEach(tr=>{
      const name = tr.querySelector('.s-name-t')?.textContent.trim(); if(!name) return;
      const checked = tr.querySelector('input[type=radio]:checked');
      const val = checked ? checked.value : 'keep';
      const def = tr.dataset.def || 'keep';
      if(val!=='keep') actions++;
      rows.push({name, val, changed: val!==def});
    });
    tabs[title] = rows;
  });
  let md = '# Избор по редизайна\\n\\n';
  for(const [title, rows] of Object.entries(tabs)){
    const acts = rows.filter(r=>r.val!=='keep');
    md += '## '+title+'\\n';
    if(!acts.length){ md += '- (всичко остава както е)\\n\\n'; continue; }
    acts.forEach(r=>{ md += '- **'+r.name+'** -> '+(REC_LABEL[r.val]||r.val)+(r.changed?' *(променен от мен)*':'')+'\\n'; });
    md += '\\n';
  }
  return { md, actions };
}
function updateCounter(){
  const { actions } = buildMd();
  document.getElementById('counter').textContent = actions ? (actions+' за подобрение') : 'няма избрани промени';
}
function exportChoices(){ document.getElementById('out').value = buildMd().md; document.getElementById('dlg').showModal(); }
async function copyOut(){
  const t=document.getElementById('out'), fb=document.getElementById('copied');
  try{ await navigator.clipboard.writeText(t.value); }catch(_){ t.select(); document.execCommand('copy'); }
  fb.textContent='копирано ✓'; setTimeout(()=>{fb.textContent='';},2500);
}
function downloadOut(){
  const blob=new Blob([document.getElementById('out').value],{type:'text/markdown'});
  const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download='redesign-picks.md'; a.click();
}
function applyFilter(){
  const only=document.getElementById('onlyDiff').checked;
  document.querySelectorAll('tbody tr[data-tab]').forEach(tr=>{
    const checked=tr.querySelector('input[type=radio]:checked');
    const val=checked?checked.value:'keep';
    const aligned = tr.dataset.fid==='match' && val==='keep';
    tr.style.display = (only && aligned) ? 'none' : '';
  });
}
document.addEventListener('change',e=>{
  if(e.target.matches('.recs input')){
    e.target.closest('.recs').querySelectorAll('.rec').forEach(l=>l.classList.toggle('rec-on', l.querySelector('input').checked));
    updateCounter(); applyFilter();
  }
  if(e.target.id==='onlyDiff') applyFilter();
});
updateCounter();
</script>
</body></html>`;

fs.writeFileSync(`${DIR}/report.html`, html);
console.log(`report.html written (${loaded.filter(([, d]) => d).length}/${loaded.length} tabs with data) → ${DIR}/report.html`);
