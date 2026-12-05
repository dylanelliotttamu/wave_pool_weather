/* Wave Pool Weather: home page (pool cards, map, best calls). */
(function () {
  'use strict';

  const W = window.WPW, D = window.WPWData;
  const $ = s => document.querySelector(s);
  const HOUR = 3600e3;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const state = { manifest: {}, keys: [], pools: {} };
  let map = null, tiles = null;
  const markers = {};

  const tempTxt = f => (Number.isFinite(f) ? `${W.temp(f)}°` : '–');
  const poolHref = k => `pool_temp_forecasts.html#pool=${encodeURIComponent(D.fileKey(k))}`;
  const name = k => (state.manifest[k] && state.manifest[k].display_name) || k;
  const today = p => (p && p.ok && p.days.length && D.fmt.isToday(p.days[0].dateObj) ? p.days[0] : (p && p.ok ? p.days[0] : null));

  /* ---------------- Pixel waves in the hero ---------------- */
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

  /* ---------------- Pool cards ---------------- */
  function card(k) {
    const m = state.manifest[k] || {};
    const p = state.pools[k];
    const loc = m.city && name(k).includes(m.city) ? '' : [m.city, m.state].filter(Boolean).join(', ');
    if (!p) {
      return `<a class="panel pool-card" href="${poolHref(k)}"><div class="top"><div><h3>${esc(name(k))}</h3><span class="loc">${esc(loc)}</span></div></div><div class="empty" style="padding:12px 0">Loading…</div></a>`;
    }
    const t = today(p);
    if (!t) {
      return `<a class="panel pool-card" href="${poolHref(k)}"><div class="top"><div><h3>${esc(name(k))}</h3><span class="loc">${esc(loc)}</span></div></div><div class="empty" style="padding:12px 0">No forecast available right now.</div></a>`;
    }
    const best = D.bestBreak(t);
    const s = D.suit(t.water);
    const mini = p.days.map(d => {
      const b = D.bestBreak(d);
      return `<div title="${esc(D.fmt.full(d.dateObj))}: ${tempTxt(d.water)}${b ? `, ${b.rating}` : ''}">
        <span>${D.fmt.isToday(d.dateObj) ? 'Tdy' : D.fmt.dow(d.dateObj)}</span>
        <i class="${D.rateClass(b && b.rating)}"></i>
        <b>${tempTxt(d.water)}</b>
      </div>`;
    }).join('');
    const windKt = Number.isFinite(t.windMph) ? t.windMph * 0.868976 : NaN;
    return `<a class="panel pool-card" href="${poolHref(k)}" aria-label="${esc(name(k))} forecast">
      <div class="top">
        <div><h3>${esc(name(k))}</h3><span class="loc">${esc(loc)}</span></div>
        ${best ? `<span class="rating-pill ${D.rateClass(best.rating)}" title="Best call today: ${esc(best.side)} ${esc(best.style)}">${esc(best.rating)}</span>` : ''}
      </div>
      <div style="display:flex;align-items:center;gap:10px">
        <span class="swatch" style="width:14px;height:40px;background:${D.tempColor(t.water)}"></span>
        <span class="temp">${Number.isFinite(t.water) ? W.temp(t.water) : '–'}<small>${W.tempUnit()} water</small></span>
      </div>
      <div class="row">
        <span>Wetsuit <b>${esc(s.short)}</b></span>
        <span>Wind <b>${Number.isFinite(windKt) ? `${W.wind(windKt)} ${W.windLabel()} ${D.compass(t.windDir)}` : '–'}</b></span>
        <span>Air <b>${tempTxt(t.air)}</b></span>
        ${best ? `<span>Best <b>${esc(best.side)} · ${esc(best.style)}</b></span>` : ''}
      </div>
      <div class="mini" aria-hidden="true">${mini}</div>
    </a>`;
  }
  function renderCards() {
    $('#poolCards').innerHTML = state.keys.length ? state.keys.map(card).join('') : '<div class="panel empty">No pools found.</div>';
  }

  /* ---------------- Best calls ---------------- */
  function renderBets() {
    const items = [];
    state.keys.forEach(k => {
      const p = state.pools[k];
      if (!p || !p.ok) return;
      p.days.forEach(d => {
        D.BREAKS.forEach(b => {
          const r = d.ratings[b.key];
          if (D.rank(r) >= 2) items.push({ k, d, b, r });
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
    $('#bets').innerHTML = rows.map(({ k, d, b, r }) => {
      const windKt = Number.isFinite(d.windMph) ? d.windMph * 0.868976 : NaN;
      return `<a class="bet" href="${poolHref(k)}">
        <span class="when">${D.fmt.isToday(d.dateObj) ? 'TODAY' : D.fmt.dow(d.dateObj).toUpperCase()}<br><span style="color:var(--muted)">${D.fmt.md(d.dateObj)}</span></span>
        <span class="what"><b>${esc(name(k))}</b>${esc(b.side)} · ${esc(b.style)} · ${tempTxt(d.water)} water · ${Number.isFinite(windKt) ? `${W.wind(windKt)} ${W.windLabel()} ${D.compass(d.windDir)}` : 'wind –'}</span>
        <span class="rating-pill ${D.rateClass(r)}">${esc(r)}</span>
      </a>`;
    }).join('');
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
      if (!m || !Number.isFinite(m.lat) || !Number.isFinite(m.lon)) return;
      pts.push([m.lat, m.lon]);
      const t = today(state.pools[k]);
      const w = t ? t.water : NaN;
      const color = Number.isFinite(w) ? D.tempColor(w) : '#66737f';
      const dark = Number.isFinite(w) && w >= 70 && w < 80;
      const html = `<div class="pool-marker" style="background:${color};${dark ? 'color:#1b1b1b;' : ''}">${Number.isFinite(w) ? tempTxt(w) : esc(m.city || k)}</div>`;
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

  function renderAll() { renderCards(); renderBets(); renderMarkers(); }

  async function init() {
    renderWaves();
    initMap();
    document.addEventListener('wpw:units', renderAll);
    document.addEventListener('wpw:theme', () => { if (tiles) tiles.setUrl(D.TILES[W.theme()]); });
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
