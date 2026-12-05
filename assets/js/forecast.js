/* Wave Pool Weather: forecast page.
   Sections: pool picker, headline card, 7-day strip, condition table,
   wind map with timeline (Leaflet + canvas), water and wind charts (SVG). */
(function () {
  'use strict';
  const D = window.WPWData, W = window.WPW;
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MPH_TO_KT = 0.868976;
  const HOUR = 3600e3;

  const state = {
    manifest: {}, keys: [], key: null,
    pool: null, wind: null, sel: 0,
    pools: {}, winds: {},        // every pool, loaded in the background for the map
    times: [], step: 0, playing: false,
    layers: { wind: true, radar: false },
  };

  /* ---------------- Small helpers ---------------- */
  const poolName = k => (state.manifest[k] && (state.manifest[k].city || state.manifest[k].display_name)) || k;
  const poolDisplay = k => (state.manifest[k] && state.manifest[k].display_name) || k;
  const tempTxt = f => `${W.temp(f)}°`;
  const windTxtMph = mph => `${W.windFromMph(mph)} ${W.windLabel()}`;
  const windTxtKt = kt => `${W.wind(kt)} ${W.windLabel()}`;
  const dayLabel = d => (D.fmt.isToday(d) ? 'Today' : D.fmt.dow(d));
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const stat = (k, v, s) => `<div class="stat"><span class="k">${k}</span><span class="v">${v}</span>${s ? `<span class="s">${s}</span>` : ''}</div>`;
  const BOLT = '<svg viewBox="0 0 16 16" width="16" height="16" shape-rendering="crispEdges" aria-hidden="true"><path d="M9 0h4l-3 6h4L5 16l2-7H3z" fill="currentColor"/></svg>';
  const PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2v12l10-6z" fill="currentColor"/></svg>';
  const PAUSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2h4v12H3zM9 2h4v12H9z" fill="currentColor"/></svg>';

  function keyFromHash() {
    const m = location.hash.match(/pool=([^&]+)/);
    if (!m) return null;
    const raw = decodeURIComponent(m[1]);
    return state.keys.find(k => k === raw || D.fileKey(k) === raw) || null;
  }
  /* Optional "#pool=X&day=N" deep link (N = days from today, 0-6), used by the home page. */
  function dayFromHash() {
    const m = location.hash.match(/[#&]day=(\d+)/);
    return m ? +m[1] : 0;
  }

  /* ---------------- Header and picker ---------------- */
  function renderHead() {
    const m = state.manifest[state.key] || {};
    $('#poolTitle').textContent = poolDisplay(state.key);
    $('#poolDesc').textContent = m.description || 'Water temperature, wind and session calls for the next 7 days.';
    document.title = `${poolName(state.key)} forecast · Wave Pool Weather`;
  }

  function renderPicker() {
    const host = $('#poolPicker');
    host.innerHTML = state.keys.map(k => {
      const m = state.manifest[k] || {};
      const p = state.pools[k];
      const today = p && p.days[0];
      const meta = [m.state, today ? `${tempTxt(today.water)} water` : ''].filter(Boolean).join(' · ');
      return `<button type="button" role="tab" data-key="${esc(k)}" aria-selected="${k === state.key}"><b>${esc(poolName(k))}</b><span>${esc(meta || ' ')}</span></button>`;
    }).join('');
  }

  /* ---------------- Headline card ---------------- */
  function renderNow() {
    const host = $('#now');
    const p = state.pool;
    if (!p || !p.ok) {
      host.innerHTML = `<div class="empty" style="grid-column:1/-1">No forecast is available for ${esc(poolDisplay(state.key))} yet. Check back after the next data update.</div>`;
      return;
    }
    const d = p.days[state.sel];
    const s = D.suit(d.water);
    const best = D.bestBreak(d);
    const th = D.thunderLevel(d.thunder);
    const when = D.fmt.isToday(d.dateObj) ? `Today · ${D.fmt.md(d.dateObj)}` : D.fmt.full(d.dateObj);
    const breaks = D.BREAKS.map(b => {
      const r = d.ratings[b.key];
      return `<div class="break"><div><b>${b.side} · ${b.style}</b><div class="s">${r ? D.RATING_TEXT[r] : 'No rating for this day.'}</div></div><span class="rating-pill rt ${D.rateClass(r)}">${r || '–'}</span></div>`;
    }).join('');
    const kt = d.windMph * MPH_TO_KT;
    host.innerHTML = `
      <div class="now-main">
        <span class="when">${when}</span>
        <span class="eyebrow" style="margin:8px 0 2px">Water temperature</span>
        <div class="big num">${W.temp(d.water)}<small>${W.tempUnit()}</small></div>
        <div class="suit" style="display:flex;align-items:center;gap:8px"><i class="swatch" style="background:${D.tempColor(d.water)}"></i>${s.icon} ${esc(s.long)}</div>
        <div class="call">${best
          ? `<span class="rating-pill rt ${D.rateClass(best.rating)}">${best.rating}</span><span class="muted">Best call: ${best.side} ${best.style.toLowerCase()}</span>`
          : '<span class="muted">No session ratings for this day</span>'}</div>
      </div>
      <div class="now-stats">
        ${stat('9 AM water', `${tempTxt(d.am)}`, 'Morning session')}
        ${stat('3 PM water', `${tempTxt(d.pm)}`, 'Afternoon session')}
        ${stat('Air temperature', tempTxt(d.air), Number.isFinite(d.humidity) ? `${Math.round(d.humidity)}% humidity` : '')}
        ${stat('Wind', `${D.arrow(d.windDir, 18)}${W.wind(kt)} <small style="font-size:13px;color:var(--muted)">${W.windLabel()}</small>`, Number.isFinite(d.windDir) ? `From the ${D.compass(d.windDir)} (${Math.round(d.windDir)}°)` : '')}
        ${stat('Lightning', `<span style="color:${th.color};display:inline-flex">${BOLT}</span>${Number.isFinite(d.thunder) ? Math.round(d.thunder) : 0}%`, `${th.label} risk`)}
        ${stat('Wetsuit', `${s.icon} ${esc(s.short)}`, esc(s.long))}
        <div class="breaks">${breaks}</div>
      </div>`;
  }

  /* ---------------- Day strip ---------------- */
  function renderStrip() {
    const host = $('#daystrip');
    const p = state.pool;
    if (!p || !p.ok) { host.innerHTML = ''; return; }
    host.innerHTML = p.days.map((d, i) => {
      const best = D.bestBreak(d);
      const th = D.thunderLevel(d.thunder);
      const rateColor = best ? (best.rating === 'Poor' ? 'var(--muted)' : `var(--${best.rating.toLowerCase()})`) : 'var(--muted)';
      const label = `${D.fmt.full(d.dateObj)}: water ${tempTxt(d.water)}, wind ${windTxtMph(d.windMph)}${best ? `, best call ${best.rating}` : ''}${th.level >= 2 ? `, ${th.label.toLowerCase()} lightning risk` : ''}`;
      return `<button type="button" class="daytile" data-i="${i}" aria-pressed="${i === state.sel}" aria-label="${esc(label)}">
        <span class="bar ${D.rateClass(best && best.rating)}"></span>
        <span class="dow">${dayLabel(d.dateObj).toUpperCase()}</span>
        <span class="date">${D.fmt.md(d.dateObj)}</span>
        <span class="t">${tempTxt(d.water)}</span>
        <span class="w">${D.arrow(d.windDir, 12)}${windTxtMph(d.windMph)}</span>
        <span class="rate" style="color:${rateColor}">${best ? best.rating : '–'}</span>
        ${th.level >= 2 ? `<span class="storm${th.level === 3 ? ' high' : ''}" title="${th.label} lightning risk">${BOLT}</span>` : ''}
      </button>`;
    }).join('');
  }

  /* ---------------- Condition table ---------------- */
  function renderTable() {
    const table = $('#ftable');
    const p = state.pool;
    const cap = '<caption class="sr-only">Forecast conditions for each day</caption>';
    if (!p || !p.ok) { table.innerHTML = `${cap}<tbody><tr><td class="empty">No forecast data.</td></tr></tbody>`; return; }
    const days = p.days;
    const selCls = i => (i === state.sel ? ' class="sel"' : '');
    const head = `<thead><tr><th scope="col" class="corner"><span class="sr-only">Condition</span></th>${days.map((d, i) =>
      `<th scope="col"${selCls(i)}><button type="button" class="dayhead" data-i="${i}"><span class="d1">${dayLabel(d.dateObj).toUpperCase()}</span><span class="d2">${D.fmt.md(d.dateObj)}</span></button></th>`).join('')}</tr></thead>`;
    const group = t => `<tr class="group"><th colspan="${days.length + 1}"><span>${t}</span></th></tr>`;
    const row = (label, sub, fn) => `<tr><th scope="row">${label}${sub ? `<small>${sub}</small>` : ''}</th>${days.map((d, i) => `<td${selCls(i)}>${fn(d)}</td>`).join('')}</tr>`;
    const rateRow = b => row(`${b.side} · ${b.style}`, b.hint, d => {
      const r = d.ratings[b.key];
      return `<div class="cell rate rt ${D.rateClass(r)}" title="${r ? esc(D.RATING_TEXT[r]) : 'No rating'}">${r || '–'}</div>`;
    });
    const tu = W.tempUnit();
    table.innerHTML = cap + head + '<tbody>' +
      group('Session calls') + D.BREAKS.map(rateRow).join('') +
      group('Water') +
      row('Water temp', `Daily average, ${tu}`, d => `<div class="cell" style="background:${D.tempColor(d.water, 0.3)}">${tempTxt(d.water)}</div>`) +
      row('9 AM', 'Morning water', d => `<div class="cell">${tempTxt(d.am)}</div>`) +
      row('3 PM', 'Afternoon water', d => `<div class="cell">${tempTxt(d.pm)}</div>`) +
      row('Wetsuit', 'Suggested', d => { const s = D.suit(d.water); return `<div class="cell" title="${esc(s.long)}">${s.icon} ${esc(s.short)}</div>`; }) +
      group('Weather') +
      row('Wind', `${W.windLabel()}, direction`, d => {
        const kt = d.windMph * MPH_TO_KT;
        return `<div class="cell stack" style="background:${D.windColor(kt, 0.3)}"><span style="display:flex;align-items:center;gap:3px">${D.arrow(d.windDir, 12)}${W.wind(kt)}</span><span class="sub">${D.compass(d.windDir)}</span></div>`;
      }) +
      row('Air temp', tu, d => `<div class="cell">${tempTxt(d.air)}</div>`) +
      row('Humidity', '%', d => `<div class="cell">${Number.isFinite(d.humidity) ? Math.round(d.humidity) : '–'}</div>`) +
      row('Lightning', 'Chance, %', d => {
        const th = D.thunderLevel(d.thunder);
        return `<div class="cell" style="color:${th.level ? th.color : 'var(--muted)'}">${th.level >= 2 ? BOLT : ''}${Number.isFinite(d.thunder) ? Math.round(d.thunder) : 0}</div>`;
      }) +
      '</tbody>';
  }

  /* ---------------- Charts (plain SVG) ---------------- */
  function tipFor(box) {
    let tip = box.querySelector('.tip');
    if (!tip) { tip = document.createElement('div'); tip.className = 'tip'; box.appendChild(tip); }
    return tip;
  }
  function showTip(box, x, y, html) { const t = tipFor(box); t.innerHTML = html; t.style.left = `${x}px`; t.style.top = `${y}px`; t.classList.add('on'); }
  function hideTip(box) { const t = box.querySelector('.tip'); if (t) t.classList.remove('on'); }

  function renderWaterChart() {
    const box = $('#waterChart');
    const p = state.pool;
    if (!p || !p.ok) { box.innerHTML = '<div class="empty">No temperature data.</div>'; return; }
    const days = p.days, n = days.length;
    const Wd = Math.max(280, box.clientWidth || 560), H = 240;
    const pl = 38, pr = 10, pt = 22, pb = 28;
    const vals = days.flatMap(d => [d.water, d.am, d.pm]).filter(Number.isFinite);
    let lo = Math.floor(Math.min(...vals) - 1.5), hi = Math.ceil(Math.max(...vals) + 1.5);
    if (hi - lo < 6) { const c = (hi + lo) / 2; lo = Math.floor(c - 3); hi = Math.ceil(c + 3); }
    const bw = (Wd - pl - pr) / n;
    const x = i => pl + bw * (i + 0.5);
    const y = v => pt + (hi - v) / (hi - lo) * (H - pt - pb);
    const line = key => {
      let dStr = '', on = false;
      days.forEach((d, i) => { const v = d[key]; if (Number.isFinite(v)) { dStr += `${on ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`; on = true; } else on = false; });
      return dStr;
    };
    const ticks = [];
    const stepT = Math.max(1, Math.ceil((hi - lo) / 4));
    for (let v = Math.ceil(lo / stepT) * stepT; v <= hi; v += stepT) ticks.push(v);
    const water = line('water');
    const firstI = days.findIndex(d => Number.isFinite(d.water));
    let lastI = -1; days.forEach((d, i) => { if (Number.isFinite(d.water)) lastI = i; });
    const area = water && firstI >= 0 ? `${water}L${x(lastI).toFixed(1)},${H - pb}L${x(firstI).toFixed(1)},${H - pb}Z` : '';
    box.innerHTML = `<svg class="chart" viewBox="0 0 ${Wd} ${H}" width="${Wd}" height="${H}" role="img" aria-label="Water temperature for the next ${n} days">
      <rect class="selband" x="${pl + bw * state.sel}" y="${pt - 14}" width="${bw}" height="${H - pt - pb + 14}" rx="6"/>
      <g class="grid">${ticks.map(v => `<line x1="${pl}" x2="${Wd - pr}" y1="${y(v)}" y2="${y(v)}"/>`).join('')}</g>
      <g class="axis">${ticks.map(v => `<text x="${pl - 6}" y="${y(v) + 4}" text-anchor="end">${W.temp(v)}°</text>`).join('')}
        ${days.map((d, i) => `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${dayLabel(d.dateObj)}</text>`).join('')}</g>
      ${area ? `<path class="water-area" d="${area}"/>` : ''}
      <path class="am" d="${line('am')}"/><path class="pm" d="${line('pm')}"/>
      <path class="water" d="${water}"/>
      ${days.map((d, i) => Number.isFinite(d.water) ? `<circle class="pt" cx="${x(i)}" cy="${y(d.water)}" r="${i === state.sel ? 6 : 4.5}" fill="${D.tempColor(d.water)}"/>
        <text class="lbl" x="${x(i)}" y="${y(d.water) - 10}" text-anchor="middle">${W.temp(d.water)}°</text>` : '').join('')}
      ${days.map((d, i) => `<rect class="bar-hit" data-i="${i}" x="${pl + bw * i}" y="${pt - 14}" width="${bw}" height="${H - pt - pb + 14}"/>`).join('')}
    </svg>`;
    const svg = box.querySelector('svg');
    svg.addEventListener('mousemove', e => {
      const r = e.target.closest('.bar-hit'); if (!r) return hideTip(box);
      const d = days[+r.dataset.i];
      showTip(box, x(+r.dataset.i), Math.min(y(Number.isFinite(d.water) ? d.water : hi), H - pb) - 12,
        `<b>${D.fmt.full(d.dateObj)}</b><br>Average ${tempTxt(d.water)} · 9 AM ${tempTxt(d.am)} · 3 PM ${tempTxt(d.pm)}`);
    });
    svg.addEventListener('mouseleave', () => hideTip(box));
    svg.addEventListener('click', e => { const r = e.target.closest('.bar-hit'); if (r) selectDay(+r.dataset.i); });
  }

  /* 3-hourly ECMWF bars. Falls back to the daily wind in the weather file. */
  function windSeries() {
    if (state.wind) return state.wind.steps.map(s => ({ t: s.t, kt: s.speed_kt, dir: s.dir_deg, gust: s.gusts_kt }));
    const p = state.pool;
    if (!p || !p.ok) return [];
    return p.days.map(d => ({ t: new Date(d.dateObj.getTime() + 12 * HOUR), kt: d.windMph * MPH_TO_KT, dir: d.windDir, gust: NaN, daily: true }));
  }

  function renderWindChart() {
    const box = $('#windChart');
    const series = windSeries();
    $('#windSub').textContent = state.wind ? 'ECMWF · bars are mean wind, ticks are gusts' : 'Daily mean wind (3-hourly data not available)';
    if (!series.length) { box.innerHTML = '<div class="empty">No wind data.</div>'; return; }
    const n = series.length;
    const Wd = Math.max(280, box.clientWidth || 560), H = 240;
    const pl = 38, pr = 10, pt = 30, pb = 28;
    const maxKt = Math.max(15, ...series.map(s => Math.max(s.kt || 0, Number.isFinite(s.gust) ? s.gust : 0)));
    const top = Math.ceil(maxKt / 5) * 5;
    const bw = (Wd - pl - pr) / n;
    const y = v => pt + (top - v) / top * (H - pt - pb);
    const ticks = []; const tstep = top > 30 ? 10 : 5;
    for (let v = 0; v <= top; v += tstep) ticks.push(v);
    const arrowEvery = bw >= 13 ? 1 : bw >= 6.5 ? 2 : 4;
    const seps = [], labels = [];
    let start = 0;
    for (let i = 1; i <= n; i++) {
      if (i === n || !sameDay(series[i].t, series[i - 1].t)) {
        if (i < n) seps.push(pl + bw * i);
        const mid = pl + bw * (start + i) / 2;
        if ((i - start) * bw > 26) labels.push(`<text x="${mid}" y="${H - 8}" text-anchor="middle">${dayLabel(series[start].t)}</text>`);
        start = i;
      }
    }
    const now = Date.now();
    const t0 = series[0].t.getTime(), span = series[n - 1].t.getTime() - t0;
    const nowX = span > 0 && now >= t0 && now <= series[n - 1].t.getTime() ? pl + bw * (0.5 + (n - 1) * (now - t0) / span) : null;
    const curStep = state.wind ? state.step : -1;
    const selDay = state.pool && state.pool.ok ? state.pool.days[state.sel].dateObj : null;
    let bandX = null, bandW = 0;
    if (selDay) series.forEach((s, i) => { if (sameDay(s.t, selDay)) { if (bandX === null) bandX = pl + bw * i; bandW += bw; } });
    box.innerHTML = `<svg class="chart" viewBox="0 0 ${Wd} ${H}" width="${Wd}" height="${H}" role="img" aria-label="Wind forecast">
      ${bandX !== null ? `<rect class="selband" x="${bandX}" y="2" width="${bandW}" height="${H - pb - 2}" rx="6"/>` : ''}
      <g class="grid">${ticks.map(v => `<line x1="${pl}" x2="${Wd - pr}" y1="${y(v)}" y2="${y(v)}"/>`).join('')}</g>
      <g class="axis">${ticks.map(v => `<text x="${pl - 6}" y="${y(v) + 4}" text-anchor="end">${W.wind(v)}</text>`).join('')}${labels.join('')}
        <text x="${pl - 6}" y="${pt - 18}" text-anchor="end">${W.windLabel()}</text></g>
      ${seps.map(sx => `<line class="day-sep" x1="${sx}" x2="${sx}" y1="4" y2="${H - pb}"/>`).join('')}
      ${series.map((s, i) => {
        const bx = pl + bw * i + Math.min(1, bw * 0.12), w = Math.max(1, bw - Math.min(2, bw * 0.24));
        const kt = Number.isFinite(s.kt) ? s.kt : 0;
        let out = `<rect x="${bx}" y="${y(kt)}" width="${w}" height="${H - pb - y(kt)}" rx="${Math.min(3, w / 3)}" fill="${D.windColor(kt)}"/>`;
        if (Number.isFinite(s.gust)) out += `<line class="gust" x1="${bx}" x2="${bx + w}" y1="${y(s.gust)}" y2="${y(s.gust)}"/>`;
        if (i % arrowEvery === 0 && Number.isFinite(s.dir)) {
          const cx = pl + bw * (i + 0.5), sz = Math.min(12, Math.max(8, bw * arrowEvery * 0.8));
          out += `<g class="warr" transform="translate(${cx} ${pt - 14}) rotate(${(s.dir + 180) % 360})"><path d="M0 ${-sz / 2} L${sz * 0.32} ${sz * 0.1} L${sz * 0.08} ${sz * 0.02} L${sz * 0.08} ${sz / 2} L${-sz * 0.08} ${sz / 2} L${-sz * 0.08} ${sz * 0.02} L${-sz * 0.32} ${sz * 0.1} Z" fill="currentColor"/></g>`;
        }
        if (i === curStep) out += `<rect class="bar-sel" x="${bx - 1}" y="${pt - 4}" width="${w + 2}" height="${H - pb - pt + 4}" rx="3"/>`;
        return out;
      }).join('')}
      ${nowX !== null ? `<line class="now-line" x1="${nowX}" x2="${nowX}" y1="4" y2="${H - pb}"/>` : ''}
      ${series.map((s, i) => `<rect class="bar-hit" data-i="${i}" x="${pl + bw * i}" y="2" width="${bw}" height="${H - pb - 2}"/>`).join('')}
    </svg>`;
    const svg = box.querySelector('svg');
    svg.addEventListener('mousemove', e => {
      const r = e.target.closest('.bar-hit'); if (!r) return hideTip(box);
      const i = +r.dataset.i, s = series[i];
      const when = s.daily ? D.fmt.full(s.t) : D.fmt.hour(s.t);
      showTip(box, pl + bw * (i + 0.5), y(Math.max(s.kt || 0, Number.isFinite(s.gust) ? s.gust : 0)) - 6,
        `<b>${when}</b><br>${windTxtKt(s.kt)} from ${D.compass(s.dir)}${Number.isFinite(s.gust) ? ` · gusts ${windTxtKt(s.gust)}` : ''}`);
    });
    svg.addEventListener('mouseleave', () => hideTip(box));
    svg.addEventListener('click', e => {
      const r = e.target.closest('.bar-hit'); if (!r) return;
      const i = +r.dataset.i;
      if (state.wind) { setStep(i); stopPlay(); } else selectDay(i);
    });
  }

  /* ---------------- Map ---------------- */
  const tileUrl = () => D.TILES[W.theme()];
  let map = null, tiles = null, radar = null, radarTime = null, field = null;
  const markers = {};

  function initMap() {
    const box = $('#mapbox');
    if (!window.L) { box.insertAdjacentHTML('beforeend', '<div class="map-fallback">The map could not load. Check your connection and reload.</div>'); return; }
    map = L.map('leaflet', { zoomControl: false, scrollWheelZoom: false, worldCopyJump: true, minZoom: 3 }).setView([34, -98], 5);
    tiles = L.tileLayer(tileUrl(), { attribution: D.TILE_ATTRIBUTION, subdomains: 'abcd', maxZoom: 18 }).addTo(map);
    map.createPane('radar');
    map.getPane('radar').classList.add('leaflet-radar-pane');
    map.getPane('radar').style.pointerEvents = 'none';
    map.on('focus click', () => map.scrollWheelZoom.enable());
    map.on('mouseout blur', () => map.scrollWheelZoom.disable());
    $('#zoomIn').addEventListener('click', () => map.zoomIn());
    $('#zoomOut').addEventListener('click', () => map.zoomOut());
    $('#layerWind').addEventListener('click', () => setLayer('wind', !state.layers.wind));
    $('#layerRadar').addEventListener('click', () => setLayer('radar', !state.layers.radar));
    field = new WindField(box, map);
    renderScale();
  }

  function setLayer(name, on) {
    state.layers[name] = on;
    $(name === 'wind' ? '#layerWind' : '#layerRadar').setAttribute('aria-pressed', String(on));
    if (name === 'wind') field.setEnabled(on);
    if (name === 'radar') toggleRadar(on);
  }

  async function toggleRadar(on) {
    const note = $('#radarNote');
    if (on && !radar) {
      try {
        const r = await fetch('https://api.rainviewer.com/public/weather-maps.json').then(res => res.json());
        const frame = r.radar && r.radar.past && r.radar.past[r.radar.past.length - 1];
        if (!frame) throw new Error('no radar frame');
        radar = L.tileLayer(`${r.host}${frame.path}/256/{z}/{x}/{y}/4/1_1.png`, {
          opacity: 0.6, maxNativeZoom: 7, maxZoom: 18, pane: 'radar', attribution: 'Radar &copy; <a href="https://www.rainviewer.com/">RainViewer</a>',
        });
        radarTime = new Date(frame.time * 1000);
      } catch (e) {
        note.textContent = 'Radar is unavailable right now.';
        note.classList.add('on');
        state.layers.radar = false;
        $('#layerRadar').setAttribute('aria-pressed', 'false');
        return;
      }
    }
    if (!state.layers.radar) { if (radar) radar.remove(); note.classList.remove('on'); return; }
    radar.addTo(map);
    note.textContent = `Radar: latest observed scan, ${radarTime.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} (not a forecast)`;
    note.classList.add('on');
  }

  function renderScale() {
    const host = $('#mapScale');
    const stops = [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40];
    host.innerHTML = `<span>Wind speed (${W.windLabel()})</span>
      <div class="ramp">${stops.map(k => `<i style="background:${D.windColor(k)}"></i>`).join('')}</div>
      <div class="ticks">${[0, 10, 20, 30, 40].map(k => `<span>${W.wind(k)}</span>`).join('')}</div>`;
  }

  function dayIndexFor(pool, date) {
    if (!pool || !pool.ok) return -1;
    return pool.days.findIndex(d => sameDay(d.dateObj, date));
  }

  function renderMarkers() {
    if (!map) return;
    const selDate = state.pool && state.pool.ok ? state.pool.days[state.sel].dateObj : new Date();
    state.keys.forEach(k => {
      const m = state.manifest[k];
      if (!m || !Number.isFinite(m.lat) || !Number.isFinite(m.lon)) return;
      const p = state.pools[k];
      const di = dayIndexFor(p, selDate);
      const t = di >= 0 ? p.days[di].water : NaN;
      const color = Number.isFinite(t) ? D.tempColor(t) : '#66737f';
      const dark = Number.isFinite(t) && t >= 70 && t < 80;
      const html = `<div class="pool-marker${k === state.key ? ' on' : ''}" style="background:${color};${dark ? 'color:#1b1b1b;' : ''}">${Number.isFinite(t) ? tempTxt(t) : poolName(k)}</div>`;
      const icon = L.divIcon({ className: '', html, iconSize: [0, 0] });
      if (!markers[k]) {
        markers[k] = L.marker([m.lat, m.lon], { icon, keyboard: true, title: poolDisplay(k), riseOnHover: true }).addTo(map);
        markers[k].bindTooltip(poolDisplay(k), { direction: 'top', offset: [0, -14] });
        markers[k].on('click', () => { if (k !== state.key) selectPool(k); });
      } else markers[k].setIcon(icon);
      markers[k].setZIndexOffset(k === state.key ? 1000 : 0);
    });
  }

  function focusPool(animate) {
    const m = state.manifest[state.key];
    if (!map || !m || !Number.isFinite(m.lat)) return;
    const z = Math.max(map.getZoom(), 5);
    if (animate && !W.reducedMotion()) map.flyTo([m.lat, m.lon], z, { duration: 0.8 });
    else map.setView([m.lat, m.lon], z);
  }

  /* Wind at time t for every pool: ECMWF when we have it, otherwise the daily forecast. */
  function windPoints(t) {
    const pts = [];
    state.keys.forEach(k => {
      const m = state.manifest[k];
      if (!m || !Number.isFinite(m.lat)) return;
      const w = state.winds[k];
      if (w) {
        let best = w.steps[0], bd = Infinity;
        for (const s of w.steps) { const dd = Math.abs(s.t - t); if (dd < bd) { bd = dd; best = s; } }
        if (bd <= 6 * HOUR) { pts.push({ lat: m.lat, lon: m.lon, kt: best.speed_kt, dir: best.dir_deg, gust: best.gusts_kt, key: k }); return; }
      }
      const p = state.pools[k];
      const di = dayIndexFor(p, t);
      if (di >= 0 && Number.isFinite(p.days[di].windMph)) pts.push({ lat: m.lat, lon: m.lon, kt: p.days[di].windMph * MPH_TO_KT, dir: p.days[di].windDir, gust: NaN, key: k, daily: true });
    });
    return pts;
  }

  /* ---------------- Timeline ---------------- */
  function setupTimeline() {
    const series = windSeries();
    state.times = series.map(s => s.t);
    const scrub = $('#scrub');
    scrub.max = String(Math.max(0, state.times.length - 1));
    // Day labels sized to the number of steps in each day.
    const groups = [];
    state.times.forEach((t, i) => {
      if (!i || !sameDay(t, state.times[i - 1])) groups.push({ t, n: 1 }); else groups[groups.length - 1].n++;
    });
    const days = $('#timelineDays');
    days.style.gridTemplateColumns = groups.map(g => `${g.n}fr`).join(' ');
    days.innerHTML = groups.map(g => `<span>${g.n > 2 || !state.wind ? dayLabel(g.t) : ''}</span>`).join('');
    // Start at the step closest to now.
    const now = Date.now();
    let best = 0, bd = Infinity;
    state.times.forEach((t, i) => { const dd = Math.abs(t - now); if (dd < bd) { bd = dd; best = i; } });
    setStep(best, { quiet: true });
  }

  function setStep(i, { quiet = false } = {}) {
    if (!state.times.length) { $('#timeLabel').textContent = '–'; renderMapInfo(null); return; }
    state.step = Math.max(0, Math.min(state.times.length - 1, i));
    $('#scrub').value = String(state.step);
    const t = state.times[state.step];
    $('#timeLabel').textContent = state.wind ? D.fmt.hour(t) : D.fmt.full(t).replace(/,.*$/, '');
    const pts = windPoints(t);
    if (field) field.setPoints(pts);
    renderMapInfo(pts.find(p => p.key === state.key) || null, t);
    if (!quiet && state.wind) renderWindChart();
  }

  function renderMapInfo(pt, t) {
    const host = $('#mapInfo');
    if (!pt) { host.innerHTML = `<span class="s">${esc(poolName(state.key))}</span><span class="v">–</span><span class="s">No wind data</span>`; return; }
    host.innerHTML = `<span class="s">${esc(poolName(state.key))} · ${pt.daily ? 'daily mean' : D.fmt.hour(t)}</span>
      <span class="v">${D.arrow(pt.dir, 20)}${W.wind(pt.kt)} <small style="font-size:13px;color:var(--muted)">${W.windLabel()}</small></span>
      <span class="s">From the ${D.compass(pt.dir)}${Number.isFinite(pt.gust) ? ` · gusts ${windTxtKt(pt.gust)}` : ''}</span>`;
  }

  let playTimer = null;
  function setPlayIcon() {
    const b = $('#playBtn');
    b.innerHTML = state.playing ? PAUSE : PLAY;
    b.setAttribute('aria-label', state.playing ? 'Pause wind forecast' : 'Play wind forecast');
  }
  function startPlay() {
    if (state.times.length < 2) return;
    state.playing = true; setPlayIcon();
    clearInterval(playTimer);
    playTimer = setInterval(() => {
      if (document.hidden) return;
      setStep((state.step + 1) % state.times.length);
    }, 700);
  }
  function stopPlay() { state.playing = false; clearInterval(playTimer); setPlayIcon(); }

  /* ---------------- Particle wind field ----------------
     Pool forecasts are spread across the map by inverse-distance weighting,
     drawn as a coloured speed layer with white flow lines on top. */
  class WindField {
    constructor(box, leafletMap) {
      this.box = box; this.map = leafletMap;
      this.heat = document.createElement('canvas'); this.heat.className = 'particles heat';
      this.canvas = document.createElement('canvas'); this.canvas.className = 'particles';
      box.appendChild(this.heat); box.appendChild(this.canvas);
      this.ctx = this.canvas.getContext('2d');
      this.hctx = this.heat.getContext('2d');
      this.points = []; this.proj = []; this.particles = [];
      this.enabled = true; this.visible = true; this.moving = false; this.raf = 0;
      leafletMap.on('movestart zoomstart', () => { this.moving = true; this.clear(); this.heat.style.visibility = 'hidden'; });
      leafletMap.on('moveend zoomend', () => { this.moving = false; this.heat.style.visibility = ''; this.refresh(); });
      leafletMap.on('resize', () => this.refresh());
      if ('IntersectionObserver' in window) {
        new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; this.loop(); }).observe(box);
      }
      document.addEventListener('visibilitychange', () => this.loop());
      this.refresh();
    }
    setEnabled(on) { this.enabled = on; this.heat.style.display = on ? '' : 'none'; this.canvas.style.display = on ? '' : 'none'; this.refresh(); }
    setPoints(points) { this.points = points; this.project(); this.drawHeat(); if (W.reducedMotion()) this.drawStatic(); }
    refresh() { this.resize(); this.project(); this.drawHeat(); this.seed(); if (W.reducedMotion()) this.drawStatic(); this.loop(); }
    resize() {
      const r = this.box.getBoundingClientRect();
      this.w = Math.max(1, Math.round(r.width)); this.h = Math.max(1, Math.round(r.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      [this.canvas].forEach(c => { c.width = this.w * dpr; c.height = this.h * dpr; });
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.heat.width = Math.ceil(this.w / 8); this.heat.height = Math.ceil(this.h / 8);
    }
    project() {
      this.proj = this.points.map(p => {
        const c = this.map.latLngToContainerPoint([p.lat, p.lon]);
        const a = ((Number.isFinite(p.dir) ? p.dir : 0) + 180) * Math.PI / 180;
        return { x: c.x, y: c.y, u: Math.sin(a), v: -Math.cos(a), kt: Number.isFinite(p.kt) ? p.kt : 0 };
      });
    }
    sample(x, y) {
      const P = this.proj;
      if (!P.length) return null;
      let sw = 0, su = 0, sv = 0, sk = 0;
      for (let i = 0; i < P.length; i++) {
        const dx = x - P[i].x, dy = y - P[i].y;
        const w = 1 / (dx * dx + dy * dy + 900);
        sw += w; su += P[i].u * w; sv += P[i].v * w; sk += P[i].kt * w;
      }
      const u = su / sw, v = sv / sw, m = Math.hypot(u, v) || 1;
      return { u: u / m, v: v / m, kt: sk / sw };
    }
    drawHeat() {
      const c = this.hctx, cw = this.heat.width, ch = this.heat.height;
      c.clearRect(0, 0, cw, ch);
      if (!this.enabled || !this.proj.length) return;
      const img = c.createImageData(cw, ch);
      for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
        const s = this.sample(i * 8 + 4, j * 8 + 4);
        const col = D.windColor(s.kt).match(/\d+/g).map(Number);
        const o = (j * cw + i) * 4;
        img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = 255;
      }
      c.putImageData(img, 0, 0);
    }
    seed() {
      const n = Math.round(Math.min(1400, Math.max(250, this.w * this.h / 650)));
      this.particles = Array.from({ length: n }, () => this.spawn({}));
      this.clear();
    }
    spawn(p) { p.x = Math.random() * this.w; p.y = Math.random() * this.h; p.age = Math.floor(Math.random() * 80); p.max = 60 + Math.random() * 60; return p; }
    clear() { this.ctx.clearRect(0, 0, this.w, this.h); }
    lineColor() { return W.theme() === 'light' ? 'rgba(20,32,43,0.75)' : 'rgba(255,255,255,0.7)'; }
    loop() {
      const run = this.enabled && this.visible && !document.hidden && !W.reducedMotion() && this.proj.length;
      if (run && !this.raf) this.raf = requestAnimationFrame(() => this.frame());
      if (!run && this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
    }
    frame() {
      this.raf = 0;
      if (!(this.enabled && this.visible && !document.hidden && this.proj.length)) return;
      const c = this.ctx;
      if (!this.moving) {
        c.globalCompositeOperation = 'destination-out';
        c.fillStyle = 'rgba(0,0,0,0.07)';
        c.fillRect(0, 0, this.w, this.h);
        c.globalCompositeOperation = 'source-over';
        c.strokeStyle = this.lineColor();
        c.lineWidth = 1;
        c.beginPath();
        for (const p of this.particles) {
          const s = this.sample(p.x, p.y);
          const sp = 0.35 + s.kt * 0.09;
          const nx = p.x + s.u * sp, ny = p.y + s.v * sp;
          c.moveTo(p.x, p.y); c.lineTo(nx, ny);
          p.x = nx; p.y = ny;
          if (++p.age > p.max || nx < 0 || ny < 0 || nx > this.w || ny > this.h) this.spawn(p), p.age = 0;
        }
        c.stroke();
      }
      this.raf = requestAnimationFrame(() => this.frame());
    }
    drawStatic() {
      this.clear();
      if (!this.enabled || !this.proj.length) return;
      const c = this.ctx; c.fillStyle = this.lineColor();
      for (let y = 30; y < this.h; y += 56) for (let x = 30; x < this.w; x += 56) {
        const s = this.sample(x, y), a = Math.atan2(s.v, s.u);
        c.save(); c.translate(x, y); c.rotate(a);
        c.beginPath(); c.moveTo(9, 0); c.lineTo(-5, -5); c.lineTo(-2, 0); c.lineTo(-5, 5); c.closePath(); c.fill();
        c.restore();
      }
    }
  }

  /* ---------------- Selection ---------------- */
  function renderAll() {
    renderNow(); renderStrip(); renderTable(); renderWaterChart(); renderWindChart(); renderMarkers(); renderScale();
    if (state.times.length) setStep(state.step, { quiet: true });
  }

  function selectDay(i) {
    if (!state.pool || !state.pool.ok) return;
    state.sel = Math.max(0, Math.min(state.pool.days.length - 1, i));
    renderNow(); renderStrip(); renderTable(); renderWaterChart(); renderMarkers();
    // Move the map timeline to midday of the chosen day.
    const target = state.pool.days[state.sel].dateObj.getTime() + 12 * HOUR;
    let best = state.step, bd = Infinity;
    state.times.forEach((t, k) => { const dd = Math.abs(t - target); if (dd < bd) { bd = dd; best = k; } });
    stopPlay();
    setStep(best, { quiet: true });
    renderWindChart();
  }

  let loadToken = 0;
  async function selectPool(key, { animate = true, day = 0 } = {}) {
    const token = ++loadToken;
    state.key = key;
    W.store.set('wpw-pool', key);
    if (keyFromHash() !== key) history.replaceState(null, '', `#pool=${encodeURIComponent(D.fileKey(key))}`);
    renderHead(); renderPicker(); renderMarkers(); focusPool(animate);
    const [pool, wind] = await Promise.all([D.loadPool(key), D.loadWind(key).catch(() => null)]);
    if (token !== loadToken) return;
    state.pool = pool; state.wind = wind; state.sel = 0;
    state.pools[key] = pool; if (wind) state.winds[key] = wind;
    stopPlay();
    setupTimeline();
    renderAll(); renderPicker();
    if (day) selectDay(day);
  }

  async function loadEveryPool() {
    await Promise.all(state.keys.map(async k => {
      const [p, w] = await Promise.all([state.pools[k] ? state.pools[k] : D.loadPool(k).catch(() => null), D.loadWind(k).catch(() => null)]);
      if (p) state.pools[k] = p;
      if (w) state.winds[k] = w;
    }));
    renderPicker(); renderMarkers();
    if (state.times.length) setStep(state.step, { quiet: true });
  }

  async function loadTimestamps() {
    const [f, d] = await Promise.all([D.fetchTimestamp('data/last_data_fetch.txt'), D.fetchTimestamp('data/last_deploy.txt')]);
    $('#lastFetchTime').textContent = D.fmt.stamp(f, 'UTC');
    $('#lastDeployTime').textContent = D.fmt.stamp(d, 'America/Chicago');
    const badge = $('#freshness');
    if (!f) { badge.innerHTML = '<span class="dot" style="background:var(--muted)"></span><span>Update time unknown</span>'; return; }
    const hrs = (Date.now() - f) / HOUR;
    const ago = hrs < 1 ? 'less than an hour ago' : hrs < 48 ? `${Math.round(hrs)} h ago` : `${Math.round(hrs / 24)} days ago`;
    badge.className = hrs > 12 ? 'badge warn' : 'badge';
    badge.innerHTML = `<span class="dot" style="background:${hrs > 12 ? 'var(--warn)' : 'var(--good)'}"></span><span>Updated ${ago}</span>`;
    badge.title = `Data fetched ${D.fmt.stamp(f, 'UTC')}`;
  }

  /* ---------------- Wiring ---------------- */
  function wire() {
    $('#poolPicker').addEventListener('click', e => {
      const b = e.target.closest('button[data-key]');
      if (b && b.dataset.key !== state.key) selectPool(b.dataset.key);
    });
    $('#poolPicker').addEventListener('keydown', e => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const i = state.keys.indexOf(state.key) + (e.key === 'ArrowRight' ? 1 : -1);
      const k = state.keys[(i + state.keys.length) % state.keys.length];
      selectPool(k).then(() => { const b = $(`#poolPicker button[data-key="${CSS.escape(k)}"]`); if (b) b.focus(); });
    });
    $('#daystrip').addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) selectDay(+b.dataset.i); });
    $('#ftable').addEventListener('click', e => {
      const h = e.target.closest('[data-i]');
      if (h) return selectDay(+h.dataset.i);
      const td = e.target.closest('td');
      if (td && td.cellIndex > 0) selectDay(td.cellIndex - 1);
    });
    $('#scrub').addEventListener('input', e => { stopPlay(); setStep(+e.target.value); });
    $('#playBtn').addEventListener('click', () => (state.playing ? stopPlay() : startPlay()));
    setPlayIcon();
    window.addEventListener('hashchange', () => {
      const k = keyFromHash();
      if (k && k !== state.key) selectPool(k, { day: dayFromHash() });
      else if (k) selectDay(dayFromHash());
    });
    document.addEventListener('wpw:units', () => { renderAll(); renderPicker(); });
    document.addEventListener('wpw:theme', () => {
      if (tiles) tiles.setUrl(tileUrl());
      if (field) { field.clear(); if (W.reducedMotion()) field.drawStatic(); }
      renderWaterChart(); renderWindChart();
    });
    let rz = 0;
    const onResize = () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(() => { renderWaterChart(); renderWindChart(); }); };
    if ('ResizeObserver' in window) {
      let lastW = 0;
      new ResizeObserver(([e]) => { const w = Math.round(e.contentRect.width); if (w !== lastW) { lastW = w; onResize(); } }).observe($('#waterChart'));
    } else window.addEventListener('resize', onResize);
  }

  async function init() {
    wire();
    loadTimestamps();
    state.manifest = await D.loadManifest();
    state.keys = Object.keys(state.manifest);
    if (!state.keys.length) state.keys = ['Waco'];
    const want = keyFromHash() || W.store.get('wpw-pool', null);
    const key = state.keys.includes(want) ? want : state.keys[0];
    initMap();
    await selectPool(key, { animate: false, day: keyFromHash() ? dayFromHash() : 0 });
    loadEveryPool();
  }

  init();
})();
