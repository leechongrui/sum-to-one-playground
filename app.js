{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f2 = x => (Math.abs(x) < 0.005 ? 0 : x).toFixed(2);
const pct = x => Math.round(x * 100) + '%';
const cvar = cat => `var(--c-${cat})`;
const MAIN_MODES = ['avg', 'softmax', 'softmax1', 'din'];
const NORMALISED = { avg: true, softmax: true, softmax1: true, din: false };
const R = 110; // map radius for a unit vector

const state = {
  history: [], mode: 'softmax', sel: 'ad-phone', showExtra: false,
  adVec: Object.fromEntries(ADS.map(a => [a.id, vec(a.angle)])), probeN: 0,
};
const adById = Object.fromEntries(ADS.map(a => [a.id, a]));
const visibleAds = () => ADS.filter(a => state.showExtra || !a.extra);

// group repeat clicks: order does not matter to any rule here
function groups(r) {
  const g = new Map();
  state.history.forEach((id, j) => {
    if (!g.has(id)) g.set(id, { id, n: 0, w: 0, c: 0 });
    const x = g.get(id); x.n++;
    if (r) { x.w += r.weights[j]; x.c += r.weights[j] * r.scores[j]; }
  });
  return [...g.values()];
}
const run = (adId, mode = state.mode, ids = state.history) => pool(mode, histVecs(ids), state.adVec[adId] || vec(adById[adId].angle));
const fixed = (preset, mode, adId) => pool(mode, histVecs(PRESETS[preset].ids), vec(adById[adId].angle));


/* ---------- LaTeX via KaTeX, with the plain HTML kept as a fallback ---------- */
const KATEX_OPTS = { throwOnError: false, strict: false, trust: c => c.command === '\\htmlStyle' };
const texHTML = (src, display) => window.katex ? katex.renderToString(src, { ...KATEX_OPTS, displayMode: display }) : null;
const TEX = {
  avg: '\\text{weight}_j = \\frac{1}{H}',
  softmax: '\\text{weight}_j = \\frac{\\exp(\\tau \\cdot \\text{score}_j)}{\\sum_{k=1}^{H} \\exp(\\tau \\cdot \\text{score}_k)}',
  softmax1: '\\text{weight}_j = \\frac{\\exp(\\tau \\cdot \\text{score}_j)}{1 + \\sum_{k=1}^{H} \\exp(\\tau \\cdot \\text{score}_k)}',
  din: '\\text{weight}_j = a(\\mathbf{e}_j, \\mathbf{v}_A) \\approx \\max(0,\\, \\text{score}_j)',
};
const TEX_TAIL = '\\qquad \\text{score}_j = \\mathbf{e}_j \\cdot \\mathbf{v}_A';
for (const el of document.querySelectorAll('[data-tex]')) { const h = texHTML(el.dataset.tex, !el.classList.contains('inl')); if (h) el.innerHTML = h; }
const tnum = x => { const v = Math.abs(x) < 0.005 ? 0 : x; return v < 0 ? `(${v.toFixed(2)})` : v.toFixed(2); };

/* ---------- scenes loaded from the article ---------- */
function loadScene(spec) {
  const [preset, mode, sel] = spec.split(',');
  state.history = [...PRESETS[preset].ids]; state.mode = mode; state.sel = sel;
  render();
  const box = $('pgBox'); box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash');
  setTimeout(() => box.classList.remove('flash'), 900);
  if (getComputedStyle($('pg')).position !== 'sticky') $('pg').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ---------- mode switch ---------- */
$('modes').innerHTML = MAIN_MODES.map(m => `<button data-mode="${m}" title="${esc(MODES[m].sub)}">${esc(MODES[m].label)}</button>`).join('');
function renderMode() {
  for (const b of $('modes').children) b.classList.toggle('on', b.dataset.mode === state.mode);
  const tail = state.mode.startsWith('softmax') ? TEX_TAIL + ',\\; \\tau = 4' : TEX_TAIL;
  $('rule').innerHTML = texHTML(TEX[state.mode] + tail, true) || MODES[state.mode].formula;
}

/* ---------- the stage: clicks, threads, ads ---------- */
function renderClicks() {
  const r = state.history.length ? run(state.sel) : null;
  const g = groups(r), norm = NORMALISED[state.mode];
  const maxW = Math.max(1, ...g.map(x => x.w));
  $('selName').textContent = adById[state.sel].name;
  $('clicks').innerHTML = g.length ? g.map(x => {
    const it = itemById[x.id];
    return `<div class="clk" id="clk-${x.id}" style="--c:${cvar(it.cat)};--w:${(x.w / maxW).toFixed(3)}">
      <span class="tag">${CATS[it.cat].letter}</span>
      <span class="nm">${esc(it.name)}${x.n > 1 ? `<small>×${x.n}</small>` : ''}</span>
      <span class="att">${norm ? pct(x.w) : f2(x.w)}</span>
      <button data-inc="${x.id}" aria-label="Add another ${esc(it.name)} click" title="Add another click">+</button></div>`;
  }).join('') : '<p class="empty">No clicks. Press a “See it” button to load a shopper.</p>';
}

function renderShelf() {
  const H = state.history.length;
  const res = visibleAds().map(a => ({ a, r: H ? run(a.id) : null })).sort((p, q) => (q.r?.score || 0) - (p.r?.score || 0));
  const parts = res.map(x => groups(x.r));
  const pos = parts.map(g => g.reduce((t, y) => t + Math.max(0, y.c), 0)), neg = parts.map(g => g.reduce((t, y) => t + Math.min(0, y.c), 0));
  const lo = Math.min(0, ...neg) * 1.02, hi = Math.max(1.1, ...pos) * 1.02, X = v => (100 * (v - lo) / (hi - lo)).toFixed(2);
  const before = {};
  for (const el of $('shelf').children) before[el.dataset.ad] = el.getBoundingClientRect();
  $('shelf').innerHTML = res.map((x, k) => {
    const a = x.a, r = x.r;
    let p0 = 0, n0 = 0, segs = '';
    if (r) for (const y of parts[k]) {
      if (Math.abs(y.c) < 1e-4) continue;
      const it = itemById[y.id], from = y.c > 0 ? p0 : n0 + y.c;
      if (y.c > 0) p0 += y.c; else n0 += y.c;
      segs += `<span style="--c:${cvar(it.cat)};left:${X(from)}%;width:${(100 * Math.abs(y.c) / (hi - lo)).toFixed(2)}%" title="${esc(it.name)}: adds ${f2(y.c)}"></span>`;
    }
    const tot = r ? r.intensity : 0;
    return `<article class="ad${a.id === state.sel ? ' sel' : ''}" data-ad="${a.id}" tabindex="0" style="--c:${cvar(a.cat)}">
      <div class="hd"><span class="tag">${CATS[a.cat].letter}</span><h3>${esc(a.name)}</h3>
        ${H && k < 3 ? '<span class="badge" title="Recommended">Top 3</span>' : `<span class="rk">#${k + 1}</span>`}
        <span class="sc">${r ? f2(r.score) : '–'}</span></div>
      <div class="cbar">${segs}${lo < 0 ? `<i style="left:${X(0)}%"></i>` : ''}<em style="left:${X(1)}%"></em></div>
      <div class="meta">Σ weight <b>${r ? f2(tot) : '–'}</b></div>
    </article>`;
  }).join('');
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    for (const el of $('shelf').children) {
      const b = before[el.dataset.ad]; if (!b) continue;
      const dy = b.top - el.getBoundingClientRect().top;
      if (dy) el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 350, easing: 'ease-out' });
    }
  }
}

// threads from the selected ad to each click, thickness = attention
function drawLinks() {
  const svg = $('links'), stage = $('stage').getBoundingClientRect();
  const adEl = document.querySelector(`.ad[data-ad="${state.sel}"]`);
  if (!adEl || !state.history.length || getComputedStyle(svg).display === 'none') { svg.innerHTML = ''; return; }
  const g = groups(run(state.sel)), maxW = Math.max(1, ...g.map(x => x.w));
  const ab = adEl.getBoundingClientRect(), ax = ab.left - stage.left, ay = ab.top - stage.top + ab.height / 2;
  svg.innerHTML = g.map(x => {
    const el = $('clk-' + x.id), rel = x.w / maxW; if (!el || rel < 0.015) return '';
    const b = el.getBoundingClientRect(), cx = b.right - stage.left, cy = b.top - stage.top + b.height / 2, mx = (cx + ax) / 2;
    return `<path d="M${cx},${cy} C${mx},${cy} ${mx},${ay} ${ax},${ay}" fill="none" stroke="var(--c-${itemById[x.id].cat})" stroke-opacity="${(0.35 + 0.6 * rel).toFixed(2)}" stroke-width="${(1.5 + 11 * rel).toFixed(1)}" stroke-linecap="round"/>`;
  }).join('');
}
const linksRO = new ResizeObserver(() => drawLinks()); linksRO.observe($('stage'));

/* ---------- under the hood: map ---------- */
const P = v => [v[0] * R, -v[1] * R];
const starPath = (cx, cy, r) => Array.from({ length: 10 }, (_, k) => {
  const a = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? r * 0.45 : r;
  return `${k ? 'L' : 'M'}${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`;
}).join('') + 'Z';
function renderMap() {
  const r = run(state.sel), agg = Object.fromEntries(groups(r).map(x => [x.id, x]));
  let s = `<circle r="${R}" fill="none" stroke="var(--line)" stroke-dasharray="3 4"/>
    <line x1="-150" x2="150" y1="0" y2="0" stroke="var(--line)"/><line y1="-150" y2="150" x1="0" x2="0" stroke="var(--line)"/>`;
  for (const c of Object.values(CATS)) {
    const [cx, cy] = P(vec(c.angle - 45)), x = Math.sign(cx) * 160, y = cy > 0 ? 162 : -154;
    s += `<text x="${x}" y="${y}" text-anchor="${x > 0 ? 'end' : 'start'}" font-size="11" fill="var(--muted)">${esc(c.name)}</text>`;
  }
  const [ax, ay] = P(state.adVec[state.sel]);
  for (const a of Object.values(agg)) {
    if (a.w <= 1e-3) continue;
    const [x, y] = P(vec(itemById[a.id].angle));
    s += `<line x1="${ax}" y1="${ay}" x2="${x}" y2="${y}" stroke="var(--c-${itemById[a.id].cat})" stroke-opacity=".75" stroke-linecap="round" stroke-width="${(1 + 9 * Math.min(1, a.w)).toFixed(1)}"/>`;
  }
  for (const it of ITEMS) {
    const [x, y] = P(vec(it.angle)), a = agg[it.id];
    s += a
      ? `<g><circle cx="${x}" cy="${y}" r="${(7 + 2 * Math.sqrt(a.n)).toFixed(1)}" fill="var(--c-${it.cat})" stroke="var(--panel)" stroke-width="2"/>
         <text x="${x}" y="${y + 4}" text-anchor="middle" font-size="10" font-weight="600" fill="#fff">${a.n > 1 ? a.n : CATS[it.cat].letter}</text><title>${esc(it.name)} ×${a.n}, attention ${f2(a.w)}</title></g>`
      : `<circle cx="${x}" cy="${y}" r="3" fill="none" stroke="var(--c-${it.cat})" stroke-width="1.5"><title>${esc(it.name)} (not clicked)</title></circle>`;
  }
  if (r.vlen > 1e-6) {
    const k = Math.min(1, 1.38 / r.vlen), [vx, vy] = P([r.v[0] * k, r.v[1] * k]);
    s += `<line x1="0" y1="0" x2="${vx}" y2="${vy}" stroke="var(--ink)" stroke-width="2.5" marker-end="url(#ah)"/>
      <text x="${vx * 0.5 + 6}" y="${vy * 0.5 - 6}" font-size="11" fill="var(--ink)">|v_U| = ${f2(r.vlen)}${k < 1 ? ' (off the map)' : ''}</text>`;
  }
  for (const ad of visibleAds()) {
    const [x, y] = P(state.adVec[ad.id]), on = ad.id === state.sel;
    s += `<g class="star" data-ad="${ad.id}"><circle cx="${x}" cy="${y}" r="20" fill="transparent"/>
      <path d="${starPath(x, y, on ? 15 : 11)}" fill="var(--c-${ad.cat})" stroke="var(--ink)" stroke-width="${on ? 2 : 1}"/>
      <text x="${x}" y="${y - (on ? 19 : 15)}" text-anchor="middle" font-size="11" font-weight="${on ? 600 : 400}" fill="var(--ink)">${esc(ad.name)}</text></g>`;
  }
  $('map').innerHTML = `<defs><marker id="ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0L10,5L0,10z" fill="var(--ink)"/></marker></defs>` + s;
}

function render() { renderMode(); renderClicks(); renderShelf(); renderMap(); renderDuel(); drawLinks(); setTimeout(drawLinks, 380); }
function select(id) { if (id === state.sel) return; state.sel = id; renderClicks(); renderMap(); for (const el of $('shelf').children) el.classList.toggle('sel', el.dataset.ad === id); renderDuel(); drawLinks(); }
const edited = () => render();


/* ---------- softmax vs DIN, side by side ---------- */
const DUEL_ADS = ['ad-tshirt', 'ad-phone', 'ad-handbag', 'ad-boots'];
const CLOTHES_IDS = ITEMS.filter(i => i.cat === 'clothing').map(i => i.id);
$('duelRows').innerHTML = DUEL_ADS.map(id => { const a = adById[id]; return `
  <div class="ar" style="--c:${cvar(a.cat)}">
    <button class="lab" data-duel="${id}"><span class="tag">${CATS[a.cat].letter}</span>${esc(a.name)}</button>
    <span class="rl">Softmax</span><div class="trk" id="t-softmax-${id}"><em></em></div><span class="num" id="n-softmax-${id}"></span>
    <span class="rl">DIN</span><div class="trk din" id="t-din-${id}"><em></em></div><span class="num" id="n-din-${id}"></span>
  </div>`; }).join('');
// update a bar in place so new pieces grow in and old ones slide
function setTrack(el, r, hi) {
  const X = v => (100 * v / hi).toFixed(2) + '%';
  const pieces = r ? groups(r).filter(y => y.c > 1e-4) : [];
  const keep = new Set(pieces.map(y => y.id));
  for (const sp of [...el.querySelectorAll('span')]) if (!keep.has(sp.dataset.id)) sp.remove();
  let at = 0;
  for (const y of pieces) {
    let sp = el.querySelector(`span[data-id="${y.id}"]`);
    if (!sp) { sp = document.createElement('span'); sp.dataset.id = y.id; sp.style.left = X(at); sp.style.width = '0%'; el.insertBefore(sp, el.querySelector('em')); }
    sp.style.setProperty('--c', cvar(itemById[y.id].cat));
    sp.title = `${itemById[y.id].name}: ${f2(y.w)} × ${f2(y.c / y.w)}`;
    const left = X(at), width = X(y.c);
    requestAnimationFrame(() => { sp.style.left = left; sp.style.width = width; });
    at += y.c;
  }
  el.querySelector('em').style.left = X(1);
}
function calcLine(mode, adId) {
  const r = run(adId, mode), all = groups(r);
  const g = all.filter(y => Math.abs(y.c) >= 0.005).sort((p, q) => Math.abs(q.c) - Math.abs(p.c));
  const zero = all.filter(y => Math.abs(y.c) < 0.005).reduce((t, y) => t + y.n, 0);
  const terms = g.slice(0, 3).map(y => ({ id: y.id, w: y.w, s: y.c / (y.w || 1) }));
  const label = MODES[mode].label;
  // LaTeX: each term w×s underlined in its click's category colour
  const tex = `\\text{${label}:}\\quad ` +
    (terms.length ? terms.map((t, i) => `\\htmlStyle{border-bottom:3px solid var(--c-${itemById[t.id].cat});padding-bottom:2px}{` +
      (i === 0 ? `\\overset{\\text{weight}}{${tnum(t.w)}} \\times \\overset{\\text{score}}{${tnum(t.s)}}` : `${tnum(t.w)} \\times ${tnum(t.s)}`) + '}').join(' + ') : '0') +
    (g.length > 3 ? ' + \\cdots' : '') +
    (zero ? ` + \\underbrace{0 + \\cdots + 0}_{${zero}\\text{ click${zero > 1 ? 's' : ''}}}` : '') +
    ` = \\mathbf{${tnum(r.score)}} \\qquad \\textstyle\\sum \\text{weight} = ${tnum(r.intensity)}`;
  const h = texHTML(tex, false);
  if (h) return `<div>${h}</div>`;
  const shown = terms.map(t => `<u style="--c:${cvar(itemById[t.id].cat)}">${f2(t.w)}×${f2(t.s)}</u>`);
  return `<div><i>${esc(label)}:</i> ${shown.join(' + ')}${g.length > 3 ? ' + …' : ''}${zero ? ` <i>+ ${zero} click${zero > 1 ? 's' : ''} ≈ 0</i>` : ''} = <b>${f2(r.score)}</b> <i>(Σ weight ${f2(r.intensity)})</i></div>`;
}
function renderDuel() {
  const H = state.history.length;
  const res = Object.fromEntries(DUEL_ADS.map(id => [id, H ? { softmax: run(id, 'softmax'), din: run(id, 'din') } : null]));
  const hi = Math.max(1.2, ...DUEL_ADS.map(id => res[id] ? res[id].din.score : 0)) * 1.15;
  for (const id of DUEL_ADS) {
    for (const m of ['softmax', 'din']) {
      setTrack($(`t-${m}-${id}`), res[id] && res[id][m], hi);
      $(`n-${m}-${id}`).textContent = res[id] ? f2(res[id][m].score) : '';
    }
    document.querySelector(`[data-duel="${id}"]`).classList.toggle('on', id === duelSel());
  }
  const a = duelSel();
  $('calc').innerHTML = H ? `<div class="note">${esc(adById[a].name)} ad</div>` + calcLine('softmax', a) + calcLine('din', a) : '';
}
const duelSel = () => DUEL_ADS.includes(state.sel) ? state.sel : 'ad-tshirt';
$('duelReset').addEventListener('click', () => { state.history = [...PRESETS.ninety.ids]; state.sel = 'ad-tshirt'; render(); });

/* ---------- experiment table ---------- */
// the comparisons the article discusses: [preset, ad]
const GRID = [['mother', 'ad-handbag'], ['ninety', 'ad-tshirt'], ['ninety', 'ad-phone'], ['window', 'ad-handbag'], ['heavy', 'ad-phone']];
const gridRows = () => GRID.map(([pk, adId]) => {
  const p = PRESETS[pk], hv = histVecs(p.ids), main = ADS.filter(a => !a.extra);
  return { p, a: adById[adId], vals: MAIN_MODES.map(m => {
    const all = main.map(a => pool(m, hv, vec(a.angle)).score), v = pool(m, hv, vec(adById[adId].angle)).score;
    return { v, top: v === Math.max(...all) };
  }) };
});
$('grid').innerHTML = `<thead><tr><th>Shopper</th><th>Ad</th>${MAIN_MODES.map(m => `<th>${esc(MODES[m].label)}</th>`).join('')}</tr></thead><tbody>` +
  gridRows().map(r => `<tr><td class="pre">${esc(r.p.label)}</td><td>${esc(r.a.name)}</td>${r.vals.map(c => `<td class="${c.top ? 'top1' : ''}">${f2(c.v)}</td>`).join('')}</tr>`).join('') + '</tbody>';
$('copyMd').addEventListener('click', async () => {
  const md = ['| Shopper | Ad | ' + MAIN_MODES.map(m => MODES[m].label).join(' | ') + ' |', '|---|---|' + MAIN_MODES.map(() => '---:').join('|') + '|',
    ...gridRows().map(r => `| ${r.p.label} | ${r.a.name} | ` + r.vals.map(c => c.top ? `**${f2(c.v)}**` : f2(c.v)).join(' | ') + ' |')].join('\n');
  try { await navigator.clipboard.writeText(md); $('copied').textContent = 'Copied.'; }
  catch { $('copied').textContent = 'Copy was blocked by the browser.'; }
});

/* ---------- length probe chart ---------- */
const PROBE = [['softmax', 'Softmax', '--m-softmax'], ['din', 'DIN', '--m-din'], ['dinbrake', 'DIN ÷ log(1+H)', '--m-brake']];
const probeData = Array.from({ length: 41 }, (_, n) => {
  const hv = histVecs(probeIds(n));
  return Object.fromEntries([['n', n], ...PROBE.map(([m]) => [m, pool(m, hv, vec(0)).score])]);
});
function drawProbe() {
  const s = $('probe'), W = s.clientWidth, H = s.clientHeight, narrow = W < 520;
  const L = 34, Rr = narrow ? 70 : 110, T = 12, B = 34, ymax = 20;
  const x = n => L + (W - L - Rr) * n / 40, y = v => T + (H - T - B) * (1 - v / ymax);
  let g = '';
  for (let v = 0; v <= ymax; v += 5) g += `<line x1="${L}" x2="${W - Rr}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="12" fill="var(--muted)">${v}</text>`;
  for (let n = 0; n <= 40; n += narrow ? 20 : 10) g += `<text x="${x(n)}" y="${H - B + 18}" text-anchor="middle" font-size="12" fill="var(--muted)">${n}</text>`;
  g += `<text x="${(L + W - Rr) / 2}" y="${H - 4}" text-anchor="middle" font-size="12" fill="var(--muted)">extra clicks N</text>`;
  for (const [m, label, col] of PROBE) {
    g += `<path fill="none" stroke="var(${col})" stroke-width="2" stroke-linejoin="round" d="${probeData.map((d, i) => `${i ? 'L' : 'M'}${x(d.n).toFixed(1)},${y(d[m]).toFixed(1)}`).join('')}"/>`;
    g += `<text x="${W - Rr + 6}" y="${y(probeData[40][m]) + 4}" font-size="12" fill="var(--ink)">${esc(narrow ? label.split(' ')[0] + (m === 'dinbrake' ? '+brake' : '') : label)}</text>`;
  }
  const d = probeData[state.probeN];
  g += `<line x1="${x(d.n)}" x2="${x(d.n)}" y1="${T}" y2="${H - B}" stroke="var(--muted)" stroke-dasharray="3 3"/>`;
  for (const [m, , col] of PROBE) g += `<circle cx="${x(d.n)}" cy="${y(d[m])}" r="4.5" fill="var(${col})" stroke="var(--bg)" stroke-width="2"/>`;
  g += `<rect x="${L}" y="${T}" width="${W - L - Rr}" height="${H - T - B}" fill="transparent" id="hit"/>`;
  s.innerHTML = g;
  s.querySelector('#hit').addEventListener('pointermove', e => {
    const n = Math.max(0, Math.min(40, Math.round((e.offsetX - L) / (W - L - Rr) * 40))), p = probeData[n], tip = $('tip');
    tip.style.display = 'block';
    tip.innerHTML = `<b>N = ${n}</b> (${n + 10} clicks)<br>` + PROBE.map(([m, l]) => `${esc(l)}: ${f2(p[m])}`).join('<br>');
    tip.style.left = Math.min(W - 170, x(n) + 10) + 'px'; tip.style.top = T + 'px';
  });
  s.querySelector('#hit').addEventListener('pointerleave', () => { $('tip').style.display = 'none'; });
}
const probeRO = new ResizeObserver(drawProbe); probeRO.observe($('probe'));

/* ---------- events ---------- */
document.addEventListener('click', e => {
  const t = e.target.closest('button,article'); if (!t) return;
  const d = t.dataset;
  if (d.scene) loadScene(d.scene);
  else if (d.add) { if (state.history.length < HISTORY_CAP) state.history.push(d.add === 'phone' ? 'phone' : CLOTHES_IDS[state.history.filter(x => itemById[x].cat === 'clothing').length % CLOTHES_IDS.length]); render(); }
  else if (d.duel) select(d.duel);
  else if (d.inc) { if (state.history.length < HISTORY_CAP) { state.history.push(d.inc); edited(); const r = $('clk-' + d.inc); if (r) { r.classList.remove('bump'); void r.offsetWidth; r.classList.add('bump'); } } }
  else if (d.mode) { state.mode = d.mode; render(); }
  else if (d.ad && t.tagName === 'ARTICLE') select(d.ad);
});
$('shelf').addEventListener('pointerover', e => { const a = e.target.closest('article'); if (a && e.pointerType === 'mouse') select(a.dataset.ad); });
$('shelf').addEventListener('keydown', e => { const a = e.target.closest('article'); if (a && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); select(a.dataset.ad); } });
$('resetAds').addEventListener('click', () => { state.adVec = Object.fromEntries(ADS.map(a => [a.id, vec(a.angle)])); render(); });
$('probeN').addEventListener('input', e => { state.probeN = +e.target.value; $('probeVal').textContent = state.probeN; drawProbe(); });
$('probeLoad').addEventListener('click', () => { state.history = probeIds(state.probeN); state.sel = 'ad-tshirt'; state.mode = 'din'; render(); if (getComputedStyle($('pg')).position !== 'sticky') $('pg').scrollIntoView({ behavior: 'smooth' }); });

// map: hover a star to select it, drag to move it
const map = $('map');
let drag = null;
const toVec = e => { const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(map.getScreenCTM().inverse()); return [pt.x / R, -pt.y / R]; };
map.addEventListener('pointerover', e => { const g = e.target.closest('.star'); if (g && !drag) select(g.dataset.ad); });
map.addEventListener('pointerdown', e => {
  const g = e.target.closest('.star'); if (!g) return;
  drag = g.dataset.ad; select(drag); map.setPointerCapture(e.pointerId); e.preventDefault();
});
map.addEventListener('pointermove', e => {
  if (!drag) return;
  let v = toVec(e); const l = Math.hypot(v[0], v[1]);
  if (l > 1.35) v = [v[0] * 1.35 / l, v[1] * 1.35 / l];
  state.adVec[drag] = v; renderClicks(); renderShelf(); renderMap(); renderDuel(); drawLinks();
});
map.addEventListener('pointerup', () => { drag = null; });

state.history = [...PRESETS.ninety.ids];
render();
}
