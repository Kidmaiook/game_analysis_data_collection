const ALL_VALUE = 'ALL';
let DATA = null;
let PERIODS = null;              // schedule_periods.json: per-snapshot building blocks (null if the file is missing)
let currentMode = 'time_of_day';  // default view: streamer-local time of day
let currentCountry = 'ALL';
let currentYear = ALL_VALUE;      // Year / Month / Date dropdowns (default = the latest day collected)
let currentMonth = ALL_VALUE;
let currentDate = ALL_VALUE;

/* schedule_periods.json is optional: without it the board still works exactly as
   before (whole dataset) and the Year/Month/Date row is simply hidden. */
const periodsFile = fetch('schedule_periods.json')
  .then(r => (r.ok ? r.json() : null))
  .catch(() => null);

Promise.all([DataStore.data(), periodsFile]).then(([d, periods]) => {
  DATA = d;
  PERIODS = periods && periods.snapshots && periods.snapshots.length ? periods : null;
  renderLatestUpdate(DATA);

  renderCountrySelect();
  renderExplanations();
  initPeriodControls();
  renderBoard();
  bindControls();
  GRDownload.attach(document.getElementById('boardHost'), {
    title: () => t('sched.dl_title'),
    subtitle: () => `${currentMode === 'standardized' ? 'UTC' : t('common.local')}${currentCountry === 'ALL' ? '' : ' · ' + currentCountry} · ${periodKey()}`,
    png: boardPng,
    csv: boardCsv,
  });
});

/* ---------- Year / Month / Date ----------
   Dates follow the COLLECTION date (collector clock), the same basis the Deep Analysis
   dropdowns use. Only dates that really have snapshots are offered. */
function periodDates() {
  return [...new Set(PERIODS.snapshots.map(s => s[0]))].sort();
}
function periodYears() {
  return [...new Set(periodDates().map(d => d.slice(0, 4)))];
}
function periodMonths(year) {
  return [...new Set(periodDates().filter(d => d.startsWith(year + '-')).map(d => d.slice(5, 7)))];
}
function periodDays(year, month) {
  return periodDates().filter(d => d.startsWith(`${year}-${month}-`)).map(d => d.slice(8, 10));
}

function initPeriodControls() {
  const box = document.getElementById('boardPeriodControls');
  const hint = document.getElementById('boardPeriodHint');
  if (!PERIODS) {
    box.hidden = true;
    hint.hidden = true;
    return;
  }
  // Default: the latest day that has data.
  const latest = periodDates().pop();
  currentYear = latest.slice(0, 4);
  currentMonth = latest.slice(5, 7);
  currentDate = latest.slice(8, 10);
  renderYearSelect();
  renderMonthSelect();
  renderDateSelect();
  bindPeriodControls();
}

function renderYearSelect() {
  const select = document.getElementById('boardYearSelect');
  select.innerHTML = `<option value="${ALL_VALUE}">${t('ins.all_years')}</option>` +
    periodYears().map(y => `<option value="${y}">${y}</option>`).join('');
  select.value = currentYear;
}

function renderMonthSelect() {
  const select = document.getElementById('boardMonthSelect');
  const months = currentYear === ALL_VALUE ? [] : periodMonths(currentYear);
  select.disabled = currentYear === ALL_VALUE;     // a month only means something inside a year
  select.innerHTML = `<option value="${ALL_VALUE}">${t('ins.all_months')}</option>` +
    months.map(m => `<option value="${m}">${localeMonthName(parseInt(m, 10) - 1) || m}</option>`).join('');
  select.value = months.includes(currentMonth) ? currentMonth : ALL_VALUE;
  currentMonth = select.value;
}

function renderDateSelect() {
  const select = document.getElementById('boardDateSelect');
  const disabled = currentYear === ALL_VALUE || currentMonth === ALL_VALUE;
  const days = disabled ? [] : periodDays(currentYear, currentMonth);
  select.disabled = disabled;
  select.innerHTML = `<option value="${ALL_VALUE}">${t('sched.all_dates')}</option>` +
    days.map(d => {
      const dow = new Date(Date.UTC(+currentYear, +currentMonth - 1, +d)).getUTCDay();   // 0 = Sunday
      return `<option value="${d}">${dayShortLabel(DAY_ORDER[(dow + 6) % 7])} ${parseInt(d, 10)}</option>`;
    }).join('');
  select.value = days.includes(currentDate) ? currentDate : ALL_VALUE;
  currentDate = select.value;
}

function bindPeriodControls() {
  document.getElementById('boardYearSelect').addEventListener('change', e => {
    currentYear = e.target.value;
    currentMonth = ALL_VALUE;
    currentDate = ALL_VALUE;
    renderMonthSelect();
    renderDateSelect();
    renderBoard();
  });
  document.getElementById('boardMonthSelect').addEventListener('change', e => {
    currentMonth = e.target.value;
    currentDate = ALL_VALUE;
    renderDateSelect();
    renderBoard();
  });
  document.getElementById('boardDateSelect').addEventListener('change', e => {
    currentDate = e.target.value;
    renderBoard();
  });
}

/* "2026-10-29" / "2026-10" / "2026" / "all" -- the date prefix the dropdowns resolve to. */
function periodKey() {
  if (!PERIODS || currentYear === ALL_VALUE) return 'all';
  if (currentMonth === ALL_VALUE) return currentYear;
  if (currentDate === ALL_VALUE) return `${currentYear}-${currentMonth}`;
  return `${currentYear}-${currentMonth}-${currentDate}`;
}

function periodSnapshots() {
  const key = periodKey();
  return key === 'all' ? PERIODS.snapshots : PERIODS.snapshots.filter(s => s[0] === key || s[0].startsWith(key + '-'));
}

/* Rebuilds the same numbers EDA.py's _compute_schedule_stats writes into data.json, but for any
   subset of snapshots: per snapshot, viewers / streamers in each day x hour cell (one ratio per
   pull), then the average of those ratios over the snapshots in the period. */
function computeSchedule(snaps, mode, countryName) {
  const local = mode === 'time_of_day';
  const cIdx = countryName && countryName !== 'ALL' ? PERIODS.countries.indexOf(countryName) : -1;
  if (countryName && countryName !== 'ALL' && cIdx < 0) return {};
  const cells = new Map(), days = new Map(), hours = new Map();
  const add = (map, key, v, st) => {
    const a = map.get(key) || { ratio: 0, n: 0, st: 0, v: 0 };
    a.ratio += v / st; a.n += 1; a.st += st; a.v += v;
    map.set(key, a);
  };
  snaps.forEach(([, utcDay, utcHour, rows]) => {
    const c = new Map(), d = new Map(), h = new Map();
    const bump = (map, key, v, st) => { const a = map.get(key) || [0, 0]; a[0] += v; a[1] += st; map.set(key, a); };
    rows.forEach(([ci, ld, lh, v, st]) => {
      if (cIdx >= 0 && ci !== cIdx) return;
      const dd = local ? ld : utcDay, hh = local ? lh : utcHour;
      bump(c, dd * 24 + hh, v, st); bump(d, dd, v, st); bump(h, hh, v, st);
    });
    c.forEach(([v, st], k) => { if (st > 0) add(cells, k, v, st); });
    d.forEach(([v, st], k) => { if (st > 0) add(days, k, v, st); });
    h.forEach(([v, st], k) => { if (st > 0) add(hours, k, v, st); });
  });
  if (!cells.size) return {};

  const r1 = x => Math.round(x * 10) / 10;
  let bestDay = null, bestDayRatio = -Infinity;
  DAY_ORDER.forEach((name, i) => {
    const a = days.get(i);
    if (a && a.ratio / a.n > bestDayRatio) { bestDayRatio = a.ratio / a.n; bestDay = name; }
  });
  let bestHour = null, bestHourRatio = -Infinity;
  for (let hh = 0; hh < 24; hh++) {
    const a = hours.get(hh);
    if (a && a.ratio / a.n > bestHourRatio) { bestHourRatio = a.ratio / a.n; bestHour = hh; }
  }
  const heatmap = [];
  cells.forEach((a, k) => heatmap.push({
    day: DAY_ORDER[Math.floor(k / 24)], hour: k % 24,
    ratio: r1(a.ratio / a.n), n: a.n, streamers: r1(a.st / a.n), viewers: Math.round(a.v / a.n),
  }));
  return { best_day_overall: bestDay, best_hour_overall: bestHour, heatmap };
}

function renderCountrySelect() {
  const select = document.getElementById('countrySelect');
  const countries = Object.keys((DATA.schedule || {}).by_country || {}).sort();
  select.innerHTML = `<option value="ALL">${t('common.all_regions')}</option>` +
    countries.map(c => `<option value="${c}">${c}</option>`).join('');
  select.value = currentCountry;
}

const scheduleCache = {};
function currentSchedule() {
  // Whole dataset (or no period file): the precomputed numbers in data.json, exactly as before.
  if (!PERIODS || periodKey() === 'all') {
    const sched = DATA.schedule || {};
    if (currentCountry !== 'ALL') {
      const countryData = (sched.by_country || {})[currentCountry];
      if (countryData) return countryData[currentMode] || {};
    }
    return sched[currentMode] || {};
  }
  const key = `${periodKey()}|${currentMode}|${currentCountry}`;
  if (!(key in scheduleCache)) scheduleCache[key] = computeSchedule(periodSnapshots(), currentMode, currentCountry);
  return scheduleCache[key];
}

/* Static explanations whose numbers come from the real collection coverage
   (so the text can never drift away from the data). */
function renderExplanations() {
  const cov = (DATA.schedule || {}).coverage || {};
  const rows = fmt((DATA.meta || {}).total_twitch_snapshots);
  document.getElementById('timeP1').innerHTML = t('sched.time_p1', { rows });
  if (cov.total_snapshots) {
    document.getElementById('nodataP1').textContent = t('sched.nodata_p1', {
      total: fmt(cov.total_snapshots), days: fmt(cov.span_days), perday: localeNumber(cov.avg_snapshots_per_day, { maximumFractionDigits: 1 }),
      covered: cov.cells_covered, cells: cov.cells_total, missing: cov.cells_total - cov.cells_covered,
    });
    document.getElementById('nodataP2').textContent = t('sched.nodata_p2', {
      min: cov.min_snapshots_in_covered_cell, max: cov.max_snapshots_in_cell,
    });
    const per = cov.snapshots_per_utc_hour || {};
    const maxN = Math.max(1, ...Object.values(per));
    const host = document.getElementById('covBars');
    host.innerHTML = Array.from({ length: 24 }, (_, h) => {
      const n = per[h] || 0;
      return `<div class="cov-bar${n ? '' : ' none'}" data-tip="${t('sched.cov_tip', { hour: String(h).padStart(2, '0'), n })}"><span style="height:${Math.max(4, (n / maxN) * 100)}%"></span><i>${h % 3 === 0 ? h : ''}</i></div>`;
    }).join('');
    initChartInteractivity(host);
  }
}

function renderBoard() {
  const sched = currentSchedule();
  const isLocal = currentMode === 'time_of_day';
  const regionLabel = currentCountry === 'ALL' ? '' : ` \u2014 ${currentCountry}`;

  if (PERIODS) {
    const key = periodKey();
    const label = key === 'all' ? t('ins.showing_all') : t('ins.showing', { label: key });
    const nSnaps = periodSnapshots().length;
    document.getElementById('boardPeriodCurrent').textContent = `${label} · ${t('sched.period_snaps', { n: nSnaps })}`;
  }

  document.getElementById('bestHourLabel').textContent = isLocal ? t('sched.best_hour_local') : t('sched.best_hour_utc');
  document.getElementById('modeNote').textContent = (isLocal ? t('sched.note.local') : t('sched.note.utc')) + regionLabel;

  document.getElementById('bestDayOverall').textContent = sched.best_day_overall ? dayLabel(sched.best_day_overall) : '—';
  document.getElementById('bestHourOverall').textContent =
    sched.best_hour_overall != null ? `${String(sched.best_hour_overall).padStart(2, '0')}:00` : '—';

  const heatmap = sched.heatmap || [];
  const lookup = {};
  let max = 0;
  heatmap.forEach(h => { lookup[`${h.day}|${h.hour}`] = h; if (h.ratio > max) max = h.ratio; });

  // Outlined cell = the single brightest cell that is backed by at least 2 snapshots
  // (a lone snapshot is too noisy to crown). Falls back to any cell if none qualify.
  const pool = heatmap.some(h => h.n >= 2) ? heatmap.filter(h => h.n >= 2) : heatmap;
  const bestCell = pool.reduce((m, h) => (!m || h.ratio > m.ratio ? h : m), null);

  const grid = document.getElementById('boardGrid');
  if (!heatmap.length) {
    grid.innerHTML = `<div class="empty-state">${t('sched.empty')}</div>`;
    return;
  }
  const clock = isLocal ? t('common.local') : 'UTC';
  let html = `<div></div>`;
  for (let h = 0; h < 24; h++) html += `<div class="board-hourlabel">${h % 3 === 0 ? h : ''}</div>`;
  DAY_ORDER.forEach(day => {
    html += `<div class="board-daylabel">${dayShortLabel(day)}</div>`;
    for (let h = 0; h < 24; h++) {
      const c = lookup[`${day}|${h}`];
      const level = c == null ? '' : Math.min(5, Math.ceil((c.ratio / (max || 1)) * 5));
      const isBest = bestCell && day === bestCell.day && h === bestCell.hour;
      const hh = String(h).padStart(2, '0');
      let tip;
      if (c == null) {
        tip = t('sched.tip_nodata');   // "There were no streaming during this time"
      } else {
        tip = t('sched.tip', { day: dayShortLabel(day), hour: hh, clock, ratio: localeNumber(Math.round(c.ratio)), n: c.n }) + (c.n <= 1 ? t('sched.tip_weak') : '');
      }
      html += `<div class="cell${isBest ? ' best' : ''}${c && c.n <= 1 ? ' weak' : ''}" data-level="${level}" data-tip="${tip}"></div>`;
    }
  });
  grid.innerHTML = html;
  initChartInteractivity(grid);
}

/* ---- exporters for the heatmap (a CSS grid, so it has its own PNG/CSV) ---- */
function boardCsv() {
  const sched = currentSchedule();
  const rows = [['day', 'hour', 'clock', 'region', 'viewers_per_streamer', 'n_snapshots', 'avg_streamers', 'avg_viewers', 'period']];
  const lookup = {};
  (sched.heatmap || []).forEach(h => { lookup[`${h.day}|${h.hour}`] = h; });
  DAY_ORDER.forEach(day => {
    for (let h = 0; h < 24; h++) {
      const c = lookup[`${day}|${h}`];
      rows.push([day, h, currentMode === 'standardized' ? 'UTC' : 'local', currentCountry,
        c ? c.ratio : '', c ? c.n : 0, c ? c.streamers : '', c ? c.viewers : '', periodKey()]);
    }
  });
  return rows;
}

async function boardPng({ title, subtitle }) {
  const sched = currentSchedule();
  const lookup = {};
  let max = 0;
  (sched.heatmap || []).forEach(h => { lookup[`${h.day}|${h.hour}`] = h; if (h.ratio > max) max = h.ratio; });
  const panel = GRDownload.cssVar('--panel', '#192124');
  const text = GRDownload.cssVar('--text', '#ECEEE9');
  const dim = GRDownload.cssVar('--text-dim', '#8B9A9B');
  const isLight = document.documentElement.getAttribute('data-theme') === 'light';
  const noDataFill = isLight ? '#F1F5F9' : 'rgba(128,140,142,0.18)';
  const noDataLine = isLight ? '#CBD6E2' : 'rgba(128,140,142,0.35)';
  const cell = 26, gap = 3, left = 64, top = 104, scale = 2;
  const W = left + 24 * (cell + gap) + 24, H = top + 7 * (cell + gap) + 70;
  const canvas = document.createElement('canvas');
  canvas.width = W * scale; canvas.height = H * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.fillStyle = panel; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = text; ctx.font = '700 22px sans-serif'; ctx.fillText(title, 24, 38);
  ctx.fillStyle = dim; ctx.font = '14px monospace'; ctx.fillText(subtitle, 24, 62);
  ctx.font = '11px monospace';
  for (let h = 0; h < 24; h += 3) { ctx.fillStyle = dim; ctx.fillText(String(h), left + h * (cell + gap) + 4, top - 8); }
  DAY_ORDER.forEach((day, r) => {
    ctx.fillStyle = dim; ctx.font = '12px monospace'; ctx.fillText(dayShortLabel(day), 16, top + r * (cell + gap) + 17);
    for (let h = 0; h < 24; h++) {
      const c = lookup[`${day}|${h}`];
      const x = left + h * (cell + gap), y = top + r * (cell + gap);
      if (!c) {
        ctx.fillStyle = noDataFill; ctx.fillRect(x, y, cell, cell);
        ctx.strokeStyle = noDataLine; ctx.beginPath(); ctx.moveTo(x, y + cell); ctx.lineTo(x + cell, y); ctx.stroke();
      } else {
        const level = Math.min(5, Math.ceil((c.ratio / (max || 1)) * 5));
        ctx.fillStyle = heatColor(level); ctx.fillRect(x, y, cell, cell);
      }
    }
  });
  ctx.fillStyle = dim; ctx.font = '12px monospace';
  ctx.fillText(`${t('sched.legend.quiet')} \u2192 ${t('sched.legend.open')}`, 24, H - 36);
  ctx.fillText('Green Room \u00b7 PSU Phuket \u00b7 ' + new Date().toISOString().slice(0, 10), 24, H - 14);
  return new Promise(res => canvas.toBlob(res, 'image/png'));
}

function bindControls() {
  document.getElementById('tzSelect').addEventListener('change', e => {
    currentMode = e.target.value;
    renderBoard();
  });
  document.getElementById('countrySelect').addEventListener('change', e => {
    currentCountry = e.target.value;
    renderBoard();
  });
}
