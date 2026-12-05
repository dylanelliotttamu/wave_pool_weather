/* Wave Pool Weather: home page.
   Spotlight (pixel scene + today's numbers), week-at-a-glance table, pool map,
   best calls, wetsuit guide and jump tiles. Data comes from data.js. */
(function () {
  'use strict';

  const W = window.WPW, D = window.WPWData;
  const $ = s => document.querySelector(s);
  const HOUR = 3600e3, DAY = 24 * HOUR;
  const MPH_TO_KT = 0.868976;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const state = {
    manifest: {}, keys: [], pools: {},
    spot: W.store.get('wpw-pool', null),   // the pool shown in the spotlight; null = pick the best today
    mode: W.store.get('wpw-home-mode', 'rating'),
  };
  let map = null, tiles = null;
  const markers = {};

  /* ---------------- Small helpers ---------------- */
  const fin = Number.isFinite;
  const tempTxt = f => (fin(f) ? `${W.temp(f)}°` : '–');
  const kt = d => (d && fin(d.windMph) ? d.windMph * MPH_TO_KT : NaN);
  const windTxt = d => (fin(kt(d)) ? `${W.wind(kt(d))} ${W.windLabel()}` : '–');
  const poolHref = (k, day) => `pool_temp_forecasts.html#pool=${encodeURIComponent(D.fileKey(k))}${day ? `&day=${day}` : ''}`;
  const name = k => (state.manifest[k] && state.manifest[k].display_name) || k;
  const short = k => (state.manifest[k] && state.manifest[k].city) || name(k);
  const loc = k => {
    const m = state.manifest[k] || {};
    return m.city && name(k).includes(m.city) ? (m.state || '') : [m.city, m.state].filter(Boolean).join(', ');
  };
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const today = p => (p && p.ok && p.days.length ? p.days[0] : null);
  const ratingVar = r => (r ? `var(--${r.toLowerCase()})` : 'var(--panel-3)');
  const px = (cells, fill, extra = '') => cells.map(([x, y, w, h]) =>
    `<rect x="${x}" y="${y}" width="${w || 1}" height="${h || 1}" fill="${fill}"${extra}/>`).join('');

  /* ---------------- Hero waves ---------------- */
  function pixelWave(amp, period, base, color) {
    // A stepped (pixel-art) sine wave tiled twice, so a -50% translate loops seamlessly.
    const w = 400, h = 46, step = 4;
    let d = `M0 ${h}`;
    for (let x = 0; x <= w * 2; x += step) {
      const y = Math.round((base + amp * Math.sin((x / period) * Math.PI * 2)) / step) * step;
      d += ` L${x} ${y} L${x + step} ${y}`;
    }
    d += ` L${w * 2} ${h} Z`;
    return `<svg viewBox="0 0 ${w * 2} ${h}" preserveAspectRatio="none" shape-rendering="crispEdges"><path d="${d}" fill="${color}"/></svg>`;
  }
  function renderWaves() {
    const host = $('#heroWaves');
    host.innerHTML =
      `<div class="wave back">${pixelWave(6, 200, 18, 'color-mix(in srgb, var(--accent) 45%, transparent)')}</div>` +
      `<div class="wave">${pixelWave(5, 100, 26, 'var(--accent)')}</div>`;
    host.querySelectorAll('.wave svg').forEach(s => { s.style.width = '100%'; s.style.height = '100%'; s.style.display = 'block'; });
    W.pauseWhenHidden($('#hero'));
  }

  /* ---------------- Spotlight ---------------- */
  // A 96x40 pixel diorama of the pool: sky, sun or storm, hills, a wind flag and a rolling swell.
  function scene(d) {
    const storm = d ? D.thunderLevel(d.thunder).level : 0;
    const k = kt(d);
    const toward = d && fin(d.windDir) ? ((d.windDir + 180) % 360) * Math.PI / 180 : Math.PI / 2;
    const east = Math.sin(toward) >= 0;
    const len = fin(k) ? Math.max(3, Math.min(12, Math.round(3 + k / 2))) : 4;
    const waterDeep = 'color-mix(in srgb, var(--water) 68%, #000)';
    const waterLight = 'color-mix(in srgb, var(--water) 70%, #fff)';
    let s = `<svg viewBox="0 0 96 40" preserveAspectRatio="xMidYMid slice" shape-rendering="crispEdges">`;
    s += px([[0, 0, 96, 40]], 'var(--sky-1)');
    for (let x = 0; x < 96; x += 2) s += px([[x + ((x / 2) % 2), 16, 1, 1], [x, 17, 1, 1]], 'var(--sky-2)');
    s += px([[0, 18, 96, 22]], 'var(--sky-2)');
    s += px([[8, 4], [20, 9], [33, 3], [52, 7], [60, 2], [88, 13], [27, 13], [44, 11]], 'var(--star)');
    s += px([[77, 4, 5, 1], [76, 5, 7, 1], [75, 6, 9, 4], [76, 10, 7, 1], [77, 11, 5, 1]], 'var(--sun)');
    if (storm) {
      const cloud = storm >= 2 ? '#5b6472' : 'var(--foam)';
      s += px([[68, 6, 7, 2], [66, 8, 15, 3], [63, 10, 20, 3]], cloud, storm >= 2 ? '' : ' opacity="0.92"');
      if (storm >= 2) s += px([[73, 13, 2, 2], [72, 15, 2, 1], [71, 16, 4, 1], [72, 17, 2, 2], [71, 19, 1, 1]], 'var(--sun)');
    }
    s += px([[0, 22, 10, 6], [10, 20, 8, 8], [18, 23, 14, 5], [32, 21, 10, 7], [42, 24, 20, 4], [62, 22, 12, 6], [74, 20, 10, 8], [84, 23, 12, 5]], 'var(--hill-2)');
    s += px([[0, 25, 20, 3], [20, 24, 16, 4], [36, 26, 30, 2], [66, 25, 30, 3]], 'var(--hill)');
    s += px([[0, 27, 96, 2]], 'var(--deck)');
    s += px([[0, 29, 96, 11]], 'var(--water)');
    s += px([[0, 35, 96, 5]], waterDeep);
    s += px([[4, 32, 6, 1], [14, 36, 5, 1], [66, 33, 7, 1], [80, 37, 6, 1], [30, 38, 8, 1]], 'var(--foam)', ' opacity="0.55"');
    // Wind flag (points where the wind blows to; longer when it is windier).
    s += px([[12, 13, 1, 15]], 'var(--faint)');
    s += fin(k) && k < 2
      ? px([[13, 13, 2, 4]], 'var(--danger)')
      : `<g class="flag">${px([[east ? 13 : 12 - len, 13, len, 3]], 'var(--danger)')}</g>`;
    // Swell with a surfer on the face.
    s += '<g class="swell">';
    s += px([[28, 28, 34, 1], [32, 27, 26, 1], [36, 26, 16, 1], [40, 25, 9, 1], [44, 24, 4, 1]], waterLight);
    s += px([[34, 27, 2, 1], [46, 24, 3, 1], [48, 25, 2, 1], [55, 27, 3, 1], [59, 28, 3, 1]], 'var(--foam)');
    s += px([[39, 24, 7, 1]], 'var(--sun)');
    s += px([[42, 20, 1, 1]], '#f2c9a0');
    s += px([[41, 21, 3, 2], [41, 23, 1, 1], [43, 23, 1, 1]], '#14202b');
    s += '</g></svg>';
    return s;
  }

  function spotKey() {
    if (state.spot && state.keys.includes(state.spot)) return state.spot;
    // No saved pool: spotlight the best session today (then the warmest water).
    let best = null, score = -1;
    state.keys.forEach(k => {
      const t = today(state.pools[k]);
      if (!t) return;
      const b = D.bestBreak(t);
      const sc = D.rank(b && b.rating) * 1000 + (fin(t.water) ? t.water : 0);
      if (sc > score) { score = sc; best = k; }
    });
    return best || state.keys[0] || null;
  }

  function renderSpot() {
    const k = spotKey();
    const body = $('#spotBody');
    if (!k) { body.innerHTML = '<div class="empty">No pools found.</div>'; $('#scene').innerHTML = scene(null); return; }
    const p = state.pools[k];
    const t = today(p);
    $('#scene').innerHTML = scene(t);
    if (!p) { body.innerHTML = `<div class="spot-top"><div><span class="eyebrow">Spotlight</span><h2>${esc(name(k))}</h2></div></div><div class="empty">Loading…</div>`; return; }
    if (!t) { body.innerHTML = `<div class="spot-top"><div><span class="eyebrow">Spotlight</span><h2>${esc(name(k))}</h2></div></div><div class="empty">No forecast available right now.</div><a class="btn" href="${poolHref(k)}">Open forecast →</a>`; return; }
    const best = D.bestBreak(t);
    const s = D.suit(t.water);
    const th = D.thunderLevel(t.thunder);
    const when = D.fmt.isToday(t.dateObj) ? 'Today' : D.fmt.full(t.dateObj);
    body.innerHTML = `
      <div class="spot-top">
        <div>
          <span class="eyebrow">Spotlight · ${esc(when)}</span>
          <h2>${esc(name(k))}</h2>
          ${loc(k) ? `<span class="loc">${esc(loc(k))}</span>` : ''}
        </div>
        ${best ? `<span class="rating-pill ${D.rateClass(best.rating)}" title="${esc(D.RATING_TEXT[best.rating] || '')}">${esc(best.rating)}</span>` : ''}
      </div>
      <div class="spot-temp">
        <span class="swatch" style="background:${D.tempColor(t.water)}"></span>
        <span class="big">${fin(t.water) ? W.temp(t.water) : '–'}</span><span class="u">${W.tempUnit()} water</span>
      </div>
      <div class="spot-stats">
        <div class="stat"><span class="k">Wetsuit</span><span class="v" title="${esc(s.long)}">${esc(s.short)}</span></div>
        <div class="stat"><span class="k">Wind</span><span class="v">${fin(t.windDir) ? D.arrow(t.windDir, 14) : ''}${windTxt(t)}</span></div>
        <div class="stat"><span class="k">Air</span><span class="v">${tempTxt(t.air)}</span></div>
        <div class="stat"><span class="k">Storms</span><span class="v" style="color:${th.color}">${th.label}</span></div>
      </div>
      <div class="spot-foot">
        <p class="note">${best ? `Best today: <b>${esc(best.side)} · ${esc(best.style)}</b>` : 'No session ratings today.'}</p>
        <a class="btn primary" href="${poolHref(k)}">Full forecast →</a>
      </div>`;
  }

  function renderChips() {
    const k0 = spotKey();
    $('#poolChips').innerHTML = state.keys.map(k => {
      const t = today(state.pools[k]);
      const b = t && D.bestBreak(t);
      return `<button type="button" class="pool-chip" data-k="${esc(k)}" aria-pressed="${k === k0}" title="${esc(name(k))}${b ? `: ${b.rating} today` : ''}">
        <i style="background:${ratingVar(b && b.rating)}"></i>${esc(short(k))}<small>${t ? tempTxt(t.water) : ''}</small></button>`;
    }).join('');
  }

  /* ---------------- Week at a glance ---------------- */
  function columns() {
    // Seven days from the earliest first forecast day (normally today).
    let start = null;
    state.keys.forEach(k => { const t = today(state.pools[k]); if (t && (!start || t.dateObj < start)) start = t.dateObj; });
    if (!start) { start = new Date(); start.setHours(0, 0, 0, 0); }
    return Array.from({ length: 7 }, (_, i) => new Date(start.getTime() + i * DAY + 2 * HOUR));
  }
  function cellColors(d) {
    const b = D.bestBreak(d);
    if (state.mode === 'water') return fin(d.water) ? [D.tempColor(d.water), D.tempColor(d.water, 0.16)] : null;
    if (state.mode === 'wind') return fin(kt(d)) ? [D.windColor(kt(d)), D.windColor(kt(d), 0.16)] : null;
    return b ? [ratingVar(b.rating), `color-mix(in srgb, ${ratingVar(b.rating)} 16%, transparent)`] : null;
  }
  function bestDayIndex(p) {
    let bi = -1, score = 0;
    p.days.forEach((d, i) => {
      const b = D.bestBreak(d);
      if (D.rank(b && b.rating) < D.rank('Good')) return;
      const sc = D.rank(b.rating) * 1000 + (fin(d.water) ? d.water : 0);
      if (sc > score) { score = sc; bi = i; }
    });
    return bi;
  }
  function renderGlance() {
    const cols = columns();
    const head = `<thead><tr><th class="corner" scope="col">Pool</th>${cols.map(c =>
      `<th scope="col"><span class="d1">${D.fmt.isToday(c) ? 'TODAY' : D.fmt.dow(c).toUpperCase()}</span><span class="d2">${D.fmt.md(c)}</span></th>`).join('')}</tr></thead>`;
    const rows = state.keys.map(k => {
      const p = state.pools[k];
      const t = today(p);
      const th = `<th scope="row"><a href="${poolHref(k)}"><span class="swatch" style="background:${t ? D.tempColor(t.water) : 'var(--panel-3)'}"></span><span><b>${esc(short(k))}</b><small>${esc((state.manifest[k] || {}).state || loc(k))}</small></span></a></th>`;
      if (!p) return `<tr>${th}<td colspan="7" class="empty" style="padding:12px">Loading…</td></tr>`;
      if (!p.ok || !p.days.length) return `<tr>${th}<td colspan="7" class="empty" style="padding:12px">No forecast available.</td></tr>`;
      const star = bestDayIndex(p);
      return `<tr>${th}${cols.map(c => {
        const i = p.days.findIndex(d => sameDay(d.dateObj, c));
        if (i < 0) return '<td><span class="gcell none"><b>–</b></span></td>';
        const d = p.days[i];
        const b = D.bestBreak(d);
        const col = cellColors(d);
        const label = `${name(k)}, ${D.fmt.full(d.dateObj)}: ${tempTxt(d.water)} water, wind ${windTxt(d)} ${D.compass(d.windDir)}${b ? `, ${b.rating} (${b.side} ${b.style})` : ''}${i === star ? ', best day this week' : ''}`;
        return `<td><a class="gcell" href="${poolHref(k, i)}" title="${esc(label)}" aria-label="${esc(label)}"${col ? ` style="--bar:${col[0]};--tint:${col[1]}"` : ''}>
          ${i === star ? '<span class="star" aria-hidden="true">★</span>' : ''}
          <b>${tempTxt(d.water)}</b>
          <span class="w">${fin(d.windDir) ? D.arrow(d.windDir, 11) : ''}${fin(kt(d)) ? W.wind(kt(d)) : '–'}</span>
        </a></td>`;
      }).join('')}</tr>`;
    }).join('');
    $('#glance').innerHTML = `<caption class="sr-only">Seven-day conditions at every wave pool</caption>${head}<tbody>${rows || '<tr><td class="empty">No pools found.</td></tr>'}</tbody>`;
    renderLegend();
  }
  function ramp(fn, lo, hi) {
    const stops = Array.from({ length: 8 }, (_, i) => fn(lo + (hi - lo) * i / 7)).join(',');
    return `<i class="ramp" style="background:linear-gradient(90deg,${stops})"></i>`;
  }
  function renderLegend() {
    const L = $('#glanceLegend');
    const star = '<span><b style="color:var(--sun)">★</b> Best day</span>';
    const note = `<span>Cells: water temp, wind (${W.windLabel()})</span>`;
    if (state.mode === 'water') {
      L.innerHTML = `<span>${tempTxt(50)} ${ramp(f => D.tempColor(f), 50, 85)} ${tempTxt(85)}</span>${note}${star}`;
    } else if (state.mode === 'wind') {
      L.innerHTML = `<span>${W.wind(0)} ${ramp(x => D.windColor(x), 0, 30)} ${W.wind(30)} ${W.windLabel()}</span>${note}${star}`;
    } else {
      L.innerHTML = ['Epic', 'Good', 'Fair', 'Poor'].map(r => `<span><i class="swatch" style="background:${ratingVar(r)}"></i>${r}</span>`).join('') +
        '<span>Colour = best break that day</span>' + note + star;
    }
    document.querySelectorAll('#glanceMode button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === state.mode)));
  }

  /* ---------------- Best calls ---------------- */
  function renderBets() {
    const items = [];
    state.keys.forEach(k => {
      const p = state.pools[k];
      if (!p || !p.ok) return;
      p.days.forEach((d, i) => {
        D.BREAKS.forEach(b => {
          const r = d.ratings[b.key];
          if (D.rank(r) >= D.rank('Good')) items.push({ k, d, i, b, r });
        });
      });
    });
    const loaded = state.keys.every(k => state.pools[k]);
    if (!items.length) {
      $('#bets').innerHTML = `<div class="empty">${loaded ? 'No good or epic calls in the next 7 days.' : 'Loading…'}</div>`;
      return;
    }
    // Epic first, then soonest; one row per pool-day, keeping its best break.
    const seen = new Set();
    const rows = items
      .sort((a, b) => D.rank(b.r) - D.rank(a.r) || a.d.dateObj - b.d.dateObj)
      .filter(x => { const id = `${x.k}|${x.d.date}`; if (seen.has(id)) return false; seen.add(id); return true; })
      .slice(0, 7);
    $('#bets').innerHTML = rows.map(({ k, d, i, b, r }) => `<a class="bet" href="${poolHref(k, i)}">
        <span class="when">${D.fmt.isToday(d.dateObj) ? 'TODAY' : D.fmt.dow(d.dateObj).toUpperCase()}<br><span style="color:var(--muted)">${D.fmt.md(d.dateObj)}</span></span>
        <span class="what"><b>${esc(name(k))}</b>${esc(b.side)} · ${esc(b.style)} · ${tempTxt(d.water)} water · ${fin(kt(d)) ? `${windTxt(d)} ${D.compass(d.windDir)}` : 'wind –'}</span>
        <span class="rating-pill ${D.rateClass(r)}">${esc(r)}</span>
      </a>`).join('');
  }

  /* ---------------- Wetsuit guide ---------------- */
  const SUIT_LO = 48, SUIT_HI = 86;
  const SUIT_BANDS = [48, 52, 58, 63, 69, 75];   // matches the thresholds in data.js suit()
  const pct = f => Math.max(0, Math.min(100, ((f - SUIT_LO) / (SUIT_HI - SUIT_LO)) * 100));
  function renderSuitGuide() {
    const host = $('#suitGuide');
    const pts = state.keys.map(k => ({ k, t: today(state.pools[k]) })).filter(x => x.t && fin(x.t.water)).sort((a, b) => a.t.water - b.t.water);
    if (!pts.length) { host.innerHTML = `<div class="empty">${state.keys.every(k => state.pools[k]) ? 'No water temperatures today.' : 'Loading…'}</div>`; return; }
    const marks = pts.map(x => `<a class="suit-mark" href="${poolHref(x.k)}" style="left:${pct(x.t.water)}%" title="${esc(name(x.k))}: ${tempTxt(x.t.water)}, ${esc(D.suit(x.t.water).long)}">
        <span>${esc(short(x.k))} ${tempTxt(x.t.water)}</span><i></i></a>`).join('');
    const stops = [];
    for (let f = SUIT_LO; f < SUIT_HI; f += 2) stops.push(`${D.tempColor(f + 1)} ${pct(f)}% ${pct(f + 2)}%`);
    const bands = SUIT_BANDS.map((a, i) => {
      const b = SUIT_BANDS[i + 1] || SUIT_HI;
      const range = i === 0 ? `<${W.temp(b)}°` : i === SUIT_BANDS.length - 1 ? `${W.temp(a)}°+` : `${W.temp(a)}–${W.temp(b)}°`;
      return `<div style="left:${pct(a)}%;width:${pct(b) - pct(a)}%" title="${esc(D.suit(a + 0.5).long)}"><b>${esc(D.suit(a + 0.5).short)}</b>${range}</div>`;
    }).join('');
    host.innerHTML = `<div class="suit-marks">${marks}</div>
      <div class="suit-bar" style="background:linear-gradient(90deg,${stops.join(',')})"></div>
      <div class="suit-bands">${bands}</div>`;
    layoutSuitMarks();
  }
  // Stack labels in lanes (measured in pixels) so close temperatures never overlap,
  // keeping every label inside the panel; re-run whenever the panel resizes.
  function layoutSuitMarks() {
    const box = document.querySelector('#suitGuide .suit-marks');
    if (!box) return;
    const W0 = box.clientWidth, LANE = 26, GAP = 6;
    const lanes = [];
    box.querySelectorAll('.suit-mark').forEach(m => {
      const span = m.querySelector('span');
      const w = span.offsetWidth;
      const center = (parseFloat(m.style.left) / 100) * W0;
      const left = Math.max(0, Math.min(W0 - w, center - w / 2));
      let lane = lanes.findIndex(right => left >= right + GAP);
      if (lane < 0) { lane = lanes.length; lanes.push(0); }
      lanes[lane] = left + w;
      span.style.left = `${left - center}px`;
      m.style.height = `${(lane + 1) * LANE + 4}px`;
    });
    box.style.height = `${lanes.length * LANE + 8}px`;
  }

  /* ---------------- Jump tiles ---------------- */
  const TILE_ICONS = {
    thermo: [[7, 1, 2, 9], [6, 2, 1, 7], [9, 2, 1, 7], [5, 10, 6, 4], [6, 9, 4, 6]],
    chart: [[2, 9, 3, 5], [6, 5, 3, 9], [10, 2, 3, 12], [1, 14, 14, 1]],
    flask: [[5, 1, 6, 1], [6, 2, 4, 4], [5, 6, 6, 2], [4, 8, 8, 3], [3, 11, 10, 3]],
    news: [[2, 2, 12, 1], [2, 13, 12, 1], [2, 2, 1, 12], [13, 2, 1, 12], [4, 4, 5, 4], [10, 4, 2, 1], [10, 6, 2, 1], [4, 9, 8, 1], [4, 11, 8, 1]],
    chat: [[2, 3, 12, 7], [3, 2, 10, 1], [3, 10, 10, 1], [4, 11, 2, 2], [4, 13, 1, 1]],
    person: [[6, 1, 4, 5], [5, 2, 6, 3], [4, 8, 8, 1], [3, 9, 10, 6]],
  };
  function renderTiles() {
    document.querySelectorAll('.tile[data-icon]').forEach(a => {
      const cells = TILE_ICONS[a.dataset.icon];
      if (cells && !a.querySelector('.ico')) {
        a.insertAdjacentHTML('afterbegin', `<span class="ico" aria-hidden="true"><svg viewBox="0 0 16 16" shape-rendering="crispEdges">${px(cells, 'currentColor')}</svg></span>`);
      }
    });
  }

  /* ---------------- Map ---------------- */
  function initMap() {
    const box = $('#mapbox');
    if (!window.L) { box.insertAdjacentHTML('beforeend', '<div class="map-fallback">The map could not load. Check your connection and reload.</div>'); return; }
    map = L.map('leaflet', { scrollWheelZoom: false, worldCopyJump: true, minZoom: 2 }).setView([35, -98], 4);
    tiles = L.tileLayer(D.TILES[W.theme()], { attribution: D.TILE_ATTRIBUTION, subdomains: 'abcd', maxZoom: 18 }).addTo(map);
    map.on('focus click', () => map.scrollWheelZoom.enable());
    map.on('mouseout blur', () => map.scrollWheelZoom.disable());
  }
  function renderMarkers() {
    if (!map) return;
    const pts = [];
    state.keys.forEach(k => {
      const m = state.manifest[k];
      if (!m || !fin(m.lat) || !fin(m.lon)) return;
      pts.push([m.lat, m.lon]);
      const t = today(state.pools[k]);
      const w = t ? t.water : NaN;
      const color = fin(w) ? D.tempColor(w) : '#66737f';
      const dark = fin(w) && w >= 70 && w < 80;
      const html = `<div class="pool-marker" style="background:${color};${dark ? 'color:#1b1b1b;' : ''}">${fin(w) ? tempTxt(w) : esc(m.city || k)}</div>`;
      const icon = L.divIcon({ className: '', html, iconSize: [0, 0] });
      if (!markers[k]) {
        markers[k] = L.marker([m.lat, m.lon], { icon, keyboard: true, title: name(k), riseOnHover: true }).addTo(map);
        markers[k].bindTooltip(name(k), { direction: 'top', offset: [0, -14] });
        markers[k].on('click', () => { location.href = poolHref(k); });
      } else markers[k].setIcon(icon);
    });
    if (pts.length && !renderMarkers.fitted) {
      renderMarkers.fitted = true;
      map.fitBounds(L.latLngBounds(pts).pad(0.25), { maxZoom: 6 });
    }
  }

  /* ---------------- Freshness ---------------- */
  async function loadTimestamps() {
    const f = await D.fetchTimestamp('data/last_data_fetch.txt');
    const badge = $('#freshness');
    if (!f) { badge.innerHTML = '<span class="dot" style="background:var(--muted)"></span><span>Update time unknown</span>'; return; }
    const hrs = (Date.now() - f) / HOUR;
    const ago = hrs < 1 ? 'less than an hour ago' : hrs < 48 ? `${Math.round(hrs)} h ago` : `${Math.round(hrs / 24)} days ago`;
    badge.className = hrs > 12 ? 'badge warn' : 'badge';
    badge.innerHTML = `<span class="dot" style="background:${hrs > 12 ? 'var(--warn)' : 'var(--good)'}"></span><span>Updated ${ago}</span>`;
    badge.title = `Data fetched ${D.fmt.stamp(f, 'UTC')}`;
  }

  /* ---------------- Wiring ---------------- */
  function renderAll() { renderChips(); renderSpot(); renderGlance(); renderBets(); renderSuitGuide(); renderMarkers(); }

  function wire() {
    $('#poolChips').addEventListener('click', e => {
      const b = e.target.closest('.pool-chip');
      if (!b) return;
      state.spot = b.dataset.k;
      W.store.set('wpw-pool', state.spot);   // the forecasts page opens on this pool too
      renderChips(); renderSpot();
    });
    $('#glanceMode').addEventListener('click', e => {
      const b = e.target.closest('button[data-mode]');
      if (!b) return;
      state.mode = b.dataset.mode;
      W.store.set('wpw-home-mode', state.mode);
      renderGlance();
    });
    document.addEventListener('wpw:units', renderAll);
    if (window.ResizeObserver) new ResizeObserver(() => layoutSuitMarks()).observe($('#suitGuide'));
    document.addEventListener('wpw:theme', () => { if (tiles) tiles.setUrl(D.TILES[W.theme()]); });
  }

  async function init() {
    if (!['rating', 'water', 'wind'].includes(state.mode)) state.mode = 'rating';
    renderWaves();
    renderTiles();
    renderLegend();
    $('#scene').innerHTML = scene(null);
    initMap();
    wire();
    loadTimestamps();
    state.manifest = await D.loadManifest();
    state.keys = Object.keys(state.manifest);
    renderAll();
    await Promise.all(state.keys.map(k => D.loadPool(k)
      .catch(() => ({ ok: false, days: [] }))
      .then(p => { state.pools[k] = p; renderAll(); })));
  }

  init();
})();
