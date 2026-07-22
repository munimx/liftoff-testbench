'use strict';

/**
 * Dashboard rendering.
 *
 * Server-rendered on purpose: a build step or a client framework would add a
 * failure mode between Liftoff and the thing being measured. Everything here is
 * derived from the report object, so the page can never disagree with /api/status.
 */

const STATUS_META = {
  pass: { label: 'PASS', cls: 'pass' },
  fail: { label: 'FAIL', cls: 'fail' },
  skip: { label: 'SKIP', cls: 'skip' },
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderCheck(check) {
  const meta = STATUS_META[check.status] ?? STATUS_META.skip;
  const latency =
    typeof check.latencyMs === 'number'
      ? `<span class="latency">${check.latencyMs} ms</span>`
      : '';
  const remedy = check.remedy
    ? `<div class="remedy">${escapeHtml(check.remedy)}</div>`
    : '';

  return `
    <div class="check ${meta.cls}">
      <div class="check-head">
        <span class="badge ${meta.cls}">${meta.label}</span>
        <span class="check-name">${escapeHtml(check.name)}</span>
        ${latency}
      </div>
      <div class="check-detail">${escapeHtml(check.detail ?? '')}</div>
      ${remedy}
    </div>`;
}

function renderEnvGroup(title, entries) {
  const rows = Object.entries(entries)
    .map(([key, info]) => {
      const cls = info.present ? (info.empty ? 'warn' : 'ok') : 'off';
      const mark = info.present ? (info.empty ? '!' : '✓') : '·';
      return `
        <tr>
          <td class="k"><span class="dot ${cls}">${mark}</span>${escapeHtml(key)}</td>
          <td class="v">${escapeHtml(info.detail ?? (info.present ? 'set' : 'not set'))}</td>
        </tr>`;
    })
    .join('');

  return `<div class="env-group"><h4>${escapeHtml(title)}</h4><table>${rows}</table></div>`;
}

function renderHistory(history) {
  if (!history.boots.length) {
    return '<p class="muted">No boot history — the database is not readable yet.</p>';
  }
  const rows = history.boots
    .map(
      (b) => `
      <tr>
        <td>${escapeHtml(b.service)}</td>
        <td class="mono">${escapeHtml((b.commitSha || '—').slice(0, 8))}</td>
        <td class="mono">${escapeHtml(new Date(b.bootedAt).toISOString().replace('T', ' ').slice(0, 19))}</td>
      </tr>`,
    )
    .join('');
  return `<table class="wide"><thead><tr><th>Service</th><th>Commit</th><th>Booted (UTC)</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function render(report) {
  const v = report.verdict;
  const s = report.summary;
  const id = report.identity;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Liftoff Testbench — ${escapeHtml(id.project || 'unknown')}/${escapeHtml(id.environment || 'unknown')}</title>
<meta http-equiv="refresh" content="15">
<style>
  :root{--bg:#080b12;--panel:#0f141f;--line:#1e2635;--text:#e6edf7;--muted:#7c8aa3;
        --pass:#3ddc97;--fail:#ff5f6d;--skip:#f0b429;--accent:#4d9fff;}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--text);
       font:14px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
  .wrap{max-width:1180px;margin:0 auto;padding:28px 20px 64px}
  header{display:flex;flex-wrap:wrap;align-items:center;gap:16px;
         border-bottom:1px solid var(--line);padding-bottom:20px;margin-bottom:24px}
  h1{font-size:17px;margin:0;letter-spacing:.14em;text-transform:uppercase}
  h1 small{display:block;color:var(--muted);letter-spacing:.06em;text-transform:none;
           font-size:12px;margin-top:5px;font-weight:400}
  .verdict{margin-left:auto;font-size:26px;font-weight:700;letter-spacing:.1em;
           padding:8px 22px;border-radius:6px}
  .verdict.PASS{color:var(--pass);background:rgba(61,220,151,.1);border:1px solid rgba(61,220,151,.35)}
  .verdict.FAIL{color:var(--fail);background:rgba(255,95,109,.1);border:1px solid rgba(255,95,109,.35)}
  .tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(132px,1fr));gap:12px;margin-bottom:26px}
  .tile{background:var(--panel);border:1px solid var(--line);border-radius:7px;padding:13px 15px}
  .tile .n{font-size:23px;font-weight:700}
  .tile .l{color:var(--muted);font-size:10px;letter-spacing:.13em;text-transform:uppercase;margin-top:3px}
  .n.pass{color:var(--pass)}.n.fail{color:var(--fail)}.n.skip{color:var(--skip)}
  h2{font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:var(--muted);
     margin:30px 0 12px;font-weight:600}
  .check{background:var(--panel);border:1px solid var(--line);border-left-width:3px;
         border-radius:6px;padding:11px 15px;margin-bottom:8px}
  .check.pass{border-left-color:var(--pass)}
  .check.fail{border-left-color:var(--fail)}
  .check.skip{border-left-color:var(--skip)}
  .check-head{display:flex;align-items:center;gap:11px}
  .badge{font-size:10px;font-weight:700;letter-spacing:.1em;padding:2px 8px;border-radius:3px}
  .badge.pass{color:var(--pass);background:rgba(61,220,151,.13)}
  .badge.fail{color:var(--fail);background:rgba(255,95,109,.13)}
  .badge.skip{color:var(--skip);background:rgba(240,180,41,.13)}
  .check-name{font-weight:600}
  .latency{margin-left:auto;color:var(--muted);font-size:12px}
  .check-detail{color:var(--muted);margin-top:5px;font-size:13px}
  .remedy{margin-top:7px;padding:7px 10px;border-radius:4px;font-size:12px;
          color:#cfe0f5;background:rgba(77,159,255,.08);border:1px solid rgba(77,159,255,.2)}
  .cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(310px,1fr));gap:14px}
  .env-group{background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:13px 15px}
  .env-group h4{margin:0 0 9px;font-size:11px;letter-spacing:.11em;text-transform:uppercase;color:var(--accent)}
  table{width:100%;border-collapse:collapse}
  table.wide{background:var(--panel);border:1px solid var(--line);border-radius:6px;overflow:hidden}
  th{text-align:left;font-size:10px;letter-spacing:.11em;text-transform:uppercase;
     color:var(--muted);padding:9px 13px;border-bottom:1px solid var(--line);font-weight:600}
  td{padding:5px 0;font-size:12.5px;vertical-align:top}
  table.wide td{padding:8px 13px;border-bottom:1px solid rgba(30,38,53,.5)}
  td.k{color:var(--text);white-space:nowrap;padding-right:14px}
  td.v{color:var(--muted);word-break:break-all}
  .dot{display:inline-block;width:15px;font-weight:700}
  .dot.ok{color:var(--pass)}.dot.off{color:#3a4658}.dot.warn{color:var(--skip)}
  .mono{font-variant-numeric:tabular-nums}
  .muted{color:var(--muted)}
  .actions{display:flex;flex-wrap:wrap;gap:9px;margin-top:10px}
  button{font:inherit;font-size:12px;color:var(--text);background:#16203100;
         border:1px solid var(--line);border-radius:5px;padding:8px 14px;cursor:pointer}
  button:hover{border-color:var(--accent);color:var(--accent)}
  footer{margin-top:38px;padding-top:16px;border-top:1px solid var(--line);
         color:var(--muted);font-size:11.5px;display:flex;flex-wrap:wrap;gap:18px}
  code{background:#16203a;padding:1px 5px;border-radius:3px;font-size:12px}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>Liftoff Testbench
      <small>${escapeHtml(id.project || '—')} / ${escapeHtml(id.environment || '—')} · ${escapeHtml(id.hostname)}</small>
    </h1>
    <div class="verdict ${v}">${v}</div>
  </header>

  <div class="tiles">
    <div class="tile"><div class="n pass">${s.passed}</div><div class="l">Passed</div></div>
    <div class="tile"><div class="n fail">${s.failed}</div><div class="l">Failed</div></div>
    <div class="tile"><div class="n skip">${s.skipped}</div><div class="l">Skipped</div></div>
    <div class="tile"><div class="n">${report.uptimeSec}s</div><div class="l">Uptime</div></div>
    <div class="tile"><div class="n">${report.env.totalEnvKeys}</div><div class="l">Env keys</div></div>
    <div class="tile"><div class="n">${report.history.boots.length}</div><div class="l">Boots logged</div></div>
  </div>

  <h2>Feature checks</h2>
  ${report.checks.map(renderCheck).join('')}

  <h2>Interactive proofs</h2>
  <div class="check">
    <div class="check-detail">Each button performs a real write against the bound resource, then reloads.</div>
    <div class="actions">
      <button onclick="post('/api/db/notes')">Insert database row</button>
      <button onclick="post('/api/cache/incr')">Increment cache counter</button>
      <button onclick="post('/api/storage/put')">Upload object to Spaces</button>
      <button onclick="location.href='/api/status'">Raw JSON</button>
      <button onclick="location.href='/api/metrics'">Metrics</button>
    </div>
  </div>

  <h2>Injected environment <span class="muted">(presence and shape only — no values)</span></h2>
  <div class="cols">
    ${renderEnvGroup('Postgres binding', report.env.postgres.default)}
    ${renderEnvGroup('Postgres expanded', report.env.postgres.expanded)}
    ${renderEnvGroup('Cache binding', report.env.redis.default)}
    ${renderEnvGroup('Cache expanded', report.env.redis.expanded)}
    ${renderEnvGroup('Spaces identity', report.env.spaces.identity)}
    ${renderEnvGroup('Spaces credentials', report.env.spaces.credentials)}
    ${renderEnvGroup('Liftoff metadata', report.env.liftoffMetadata)}
    ${renderEnvGroup('Vault probes', report.env.vaultProbes)}
  </div>

  <h2>Deploy history <span class="muted">(one row per container start — survives redeploys)</span></h2>
  ${renderHistory(report.history)}

  <footer>
    <span>commit <code>${escapeHtml((id.commitSha || 'unknown').slice(0, 12))}</code></span>
    <span>node ${escapeHtml(id.nodeVersion)}</span>
    <span>region ${escapeHtml(id.region || '—')}</span>
    <span>ready: ${report.ready ? 'yes' : 'no'}</span>
    <span>${escapeHtml(report.generatedAt)}</span>
    <span>auto-refresh 15s</span>
  </footer>
</div>
<script>
  async function post(path){
    const btn = event.target; btn.disabled = true; btn.textContent = 'working…';
    try { await fetch(path, {method:'POST'}); } catch (e) {}
    location.reload();
  }
</script>
</body>
</html>`;
}

module.exports = { render };
