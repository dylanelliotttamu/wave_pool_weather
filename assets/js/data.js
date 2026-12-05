/* Wave Pool Weather: data layer shared by the home and forecast pages.
   Reads the files written by scripts/pull_api_data.py:
     data/pools_manifest.json
     data/forecasts/forecasted_pool_temps_{Pool}.txt   date,temp_F
     data/forecasts/forecasted_weather_{Pool}.txt      13-column (current) or legacy layouts
     data/forecasts/ecmwf_wind_{Pool}.json             {steps:[{time,speed_kt,dir_deg,gusts_kt}]}
     data/last_data_fetch.txt, data/last_deploy.txt    ISO timestamps
   {Pool} is the manifest key with spaces replaced by underscores. */
(function () {
  'use strict';

  const CARTO_KEY = 'cb1_4ju6_1_3790d1fe95a65a12cd9ae61d';
  const TILES = {
    dark: `https://{s}.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}{r}.png?key=${CARTO_KEY}`,
    light: `https://{s}.basemaps.cartocdn.com/rastertiles/light_all/{z}/{x}/{y}{r}.png?key=${CARTO_KEY}`,
  };
  /* The key only works on the production domain; on localhost tiles return 403. */
  const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> &copy; <a href="https://carto.com/">CARTO</a>';

  const fileKey = key => key.replace(/ /g, '_');
  const manifestKey = fk => fk.replace(/_/g, ' ');

  /* ---------------- Fetching (versioned by last data fetch for caching) ---------------- */
  async function fetchTimestamp(url) {
    try {
      const r = await fetch(url, { cache: 'no-store' });
      if (!r.ok) return null;
      const text = (await r.text()).trim();
      const d = new Date(text);
      return text && !isNaN(d) ? d : null;
    } catch (e) { return null; }
  }
  let versionPromise = null;
  function dataVersion() {
    if (!versionPromise) versionPromise = fetchTimestamp('data/last_data_fetch.txt').then(d => d ? d.toISOString() : '');
    return versionPromise;
  }
  const textCache = new Map();
  async function fetchText(path) {
    const v = await dataVersion();
    const url = v ? `${path}${path.includes('?') ? '&' : '?'}v=${encodeURIComponent(v)}` : path;
    if (!textCache.has(url)) {
      const p = fetch(url, { cache: 'default' }).then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status} for ${path}`);
        return r.text();
      });
      textCache.set(url, p);
      p.catch(() => textCache.delete(url));
    }
    return textCache.get(url);
  }

  let manifestPromise = null;
  function loadManifest() {
    if (!manifestPromise) {
      manifestPromise = fetch('data/pools_manifest.json', { cache: 'no-store' })
        .then(r => { if (!r.ok) throw new Error('manifest'); return r.json(); })
        .catch(err => { console.warn('Could not load pools_manifest.json', err); return {}; });
    }
    return manifestPromise;
  }

  /* ---------------- Parsing ---------------- */
  function parseDate(s) {
    const [y, m, d] = (s || '').trim().split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return Number.isInteger(y) && dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? dt : null;
  }
  const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : NaN; };
  const rate = v => ((v || '').trim() || null);

  /* Every layout the generator has ever written, keyed by column count (same rules as before). */
  function parseWeather(text) {
    const map = {};
    text.trim().split('\n').forEach(line => {
      const p = line.trim().split(',');
      const n = p.length;
      let row = null;
      if (n >= 15) row = [1, 4, 5, 6, 7, 8, 9, 10, 11];        // legacy with CI columns + ratings
      else if (n >= 13) row = [1, 2, 3, 4, 5, 6, 7, 8, 9];     // current
      else if (n >= 11) row = [1, 4, 5, 6, 7, 8, 9, 10, null]; // legacy CI, no ratings
      else if (n >= 10) row = [1, 4, 5, 6, 7, 8, 9, null, null];
      else if (n >= 9) row = [1, 2, 3, 4, 5, 6, 7, 8, null];   // current, no ratings
      else if (n >= 8) row = [1, 4, 5, 6, 7, null, null, null, null];
      else if (n >= 6) row = [1, 2, 3, 4, 5, null, null, null, null];
      if (!row) return;
      const g = i => (i === null ? NaN : num(p[i]));
      const r0 = row[8];
      map[p[0].trim()] = {
        pool_temp: g(row[0]), air_temp: g(row[1]), wind_speed: g(row[2]), wind_dir: g(row[3]),
        humidity: g(row[4]), morning_temp: g(row[5]), afternoon_temp: g(row[6]),
        thunder_prob: row[7] === null ? 0 : g(row[7]),
        rights_barrel_rating: r0 === null ? null : rate(p[r0]),
        rights_air_rating: r0 === null ? null : rate(p[r0 + 1]),
        lefts_barrel_rating: r0 === null ? null : rate(p[r0 + 2]),
        lefts_air_rating: r0 === null ? null : rate(p[r0 + 3]),
      };
    });
    return map;
  }

  function parsePoolTemps(text) {
    return text.trim().split('\n').map(l => l.trim().split(',')).filter(p => p.length >= 2)
      .map(p => ({ date: p[0].trim(), temp: num(p[1]), dateObj: parseDate(p[0]) }))
      .filter(r => r.dateObj);
  }

  /* ---------------- Ratings and helpers ---------------- */
  const BREAKS = [
    { key: 'rights_barrel_rating', side: 'Rights', style: 'Barrel', hint: 'Tube focus' },
    { key: 'rights_air_rating', side: 'Rights', style: 'Air', hint: 'Launch focus' },
    { key: 'lefts_barrel_rating', side: 'Lefts', style: 'Barrel', hint: 'Tube focus' },
    { key: 'lefts_air_rating', side: 'Lefts', style: 'Air', hint: 'Launch focus' },
  ];
  const RATING_TEXT = {
    Epic: 'Optimal wind for this style: clean, well-shaped waves.',
    Good: 'Favourable wind with minor compromises. Solid sessions likely.',
    Fair: 'Workable wind but off the ideal angle. Rideable, with some chop or less shape.',
    Poor: 'Unfavourable wind for this style. Expect challenging conditions.',
  };
  function normRating(r) {
    const s = (r || '').trim().toLowerCase();
    if (!s) return null;
    if (s === 'epic' || s === 'excellent') return 'Epic';
    if (s === 'good') return 'Good';
    if (s === 'fair') return 'Fair';
    return 'Poor';
  }
  const rank = r => ({ Epic: 4, Good: 3, Fair: 2, Poor: 1 }[r] || 0);
  const rateClass = r => (r ? `rt-${r.toLowerCase()}` : 'rt-none');
  function bestBreak(day) {
    let best = null;
    BREAKS.forEach(b => {
      const r = day.ratings[b.key];
      if (r && (!best || rank(r) > rank(best.rating))) best = { ...b, rating: r };
    });
    return best;
  }

  const DIRS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const compass = deg => (Number.isFinite(deg) ? DIRS[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16] : '–');

  /* Wind arrow pointing where the wind blows TO (direction is where it comes FROM). */
  function arrow(deg, size = 16) {
    const r = Number.isFinite(deg) ? (deg + 180) % 360 : 0;
    return `<svg class="arrow" viewBox="0 0 16 16" width="${size}" height="${size}" style="transform:rotate(${r}deg)" aria-hidden="true"><path d="M8 1 L13 9 L9.2 8.2 L9.2 15 L6.8 15 L6.8 8.2 L3 9 Z" fill="currentColor"/></svg>`;
  }

  function suit(t) {
    if (!Number.isFinite(t)) return { short: '–', long: 'No data', icon: '' };
    if (t >= 75) return { short: 'Trunks', long: 'Boardshorts', icon: '🩳' };
    if (t >= 69) return { short: 'Top', long: 'Top / Shorty', icon: '👕' };
    if (t >= 63) return { short: '3/2', long: '2 mm Springsuit / 3/2 mm Full Suit', icon: '🩱' };
    if (t >= 58) return { short: '4/3', long: '4/3 Full Suit', icon: '🥶' };
    if (t >= 52) return { short: '4/3+B', long: '4/3 Full Suit + Booties', icon: '🥶' };
    return { short: '5/4+H', long: '5/4 Full Suit + Hood + Booties', icon: '🧊' };
  }

  /* Water/air temperature colour ramp (°F), continuous between the site's existing stops. */
  const TEMP_STOPS = [[45, [179, 229, 252]], [55, [30, 136, 229]], [66, [76, 175, 80]], [73, [255, 215, 0]], [80, [255, 102, 0]], [90, [204, 0, 0]]];
  function ramp(stops, v) {
    if (!Number.isFinite(v)) return null;
    if (v <= stops[0][0]) return stops[0][1];
    for (let i = 1; i < stops.length; i++) {
      if (v <= stops[i][0]) {
        const [a, ca] = stops[i - 1], [b, cb] = stops[i];
        const t = (v - a) / (b - a);
        return ca.map((c, k) => Math.round(c + (cb[k] - c) * t));
      }
    }
    return stops[stops.length - 1][1];
  }
  const rgb = (c, a = 1) => (c ? `rgba(${c[0]},${c[1]},${c[2]},${a})` : 'transparent');
  const tempColor = (f, a = 1) => rgb(ramp(TEMP_STOPS, f), a);

  /* Wind speed ramp (knots), Windy-like. */
  const WIND_STOPS = [[0, [98, 113, 183]], [5, [57, 150, 210]], [10, [36, 190, 160]], [15, [110, 205, 70]], [20, [235, 200, 40]], [25, [245, 130, 40]], [32, [220, 50, 60]], [40, [160, 30, 120]]];
  const windColor = (kt, a = 1) => rgb(ramp(WIND_STOPS, kt), a);

  function thunderLevel(p) {
    if (!Number.isFinite(p) || p <= 0) return { label: 'None', color: 'var(--muted)', level: 0 };
    if (p >= 60) return { label: 'High', color: 'var(--danger)', level: 3 };
    if (p >= 30) return { label: 'Moderate', color: 'var(--warn)', level: 2 };
    return { label: 'Low', color: 'var(--sun)', level: 1 };
  }

  /* ---------------- Pool loader ---------------- */
  const DAYS = 7;
  async function loadPool(key) {
    const fk = fileKey(key);
    const [poolText, weatherText] = await Promise.all([
      fetchText(`data/forecasts/forecasted_pool_temps_${fk}.txt`).catch(() => null),
      fetchText(`data/forecasts/forecasted_weather_${fk}.txt`).catch(() => null),
    ]);
    const weather = weatherText ? parseWeather(weatherText) : null;
    let rows = poolText ? parsePoolTemps(poolText) : [];
    if (!rows.length && weather) {
      rows = Object.keys(weather).map(d => ({ date: d, temp: weather[d].pool_temp, dateObj: parseDate(d) })).filter(r => r.dateObj);
    }
    const today = new Date(); today.setHours(0, 0, 0, 0);
    rows = rows.filter(r => r.dateObj >= today).sort((a, b) => a.dateObj - b.dateObj).slice(0, DAYS);
    const days = rows.map(r => {
      const w = (weather && weather[r.date]) || {};
      const ratings = {};
      BREAKS.forEach(b => { ratings[b.key] = normRating(w[b.key]); });
      return {
        date: r.date, dateObj: r.dateObj, water: r.temp,
        air: w.air_temp ?? NaN, windMph: w.wind_speed ?? NaN, windDir: w.wind_dir ?? NaN,
        humidity: w.humidity ?? NaN, am: w.morning_temp ?? NaN, pm: w.afternoon_temp ?? NaN,
        thunder: w.thunder_prob ?? NaN, ratings, hasWeather: !!weather && !!weather[r.date],
      };
    });
    return { key, fileKey: fk, days, hasWeather: !!weather, ok: days.length > 0 };
  }

  const windCache = new Map();
  async function loadWind(key, { fresh = false } = {}) {
    const fk = fileKey(key);
    if (fresh) windCache.delete(fk);
    if (!windCache.has(fk)) {
      const p = fetch(`data/forecasts/ecmwf_wind_${fk}.json`, { cache: 'no-store' }).then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      }).then(d => {
        const steps = (d.steps || []).map(s => ({ ...s, t: new Date(s.time.endsWith('Z') ? s.time : `${s.time}Z`) }));
        if (!steps.length) throw new Error('no steps');
        return { ...d, steps };
      });
      windCache.set(fk, p);
      p.catch(() => windCache.delete(fk));
    }
    return windCache.get(fk);
  }

  const fmt = {
    dow: d => d.toLocaleDateString('en-US', { weekday: 'short' }),
    dowLong: d => d.toLocaleDateString('en-US', { weekday: 'long' }),
    md: d => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    full: d => d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }),
    stamp: (d, timeZone) => (d ? d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone, timeZoneName: 'short' }) : 'unavailable'),
    hour: d => d.toLocaleString('en-US', { weekday: 'short', hour: 'numeric' }),
    isToday: d => { const t = new Date(); return d.getFullYear() === t.getFullYear() && d.getMonth() === t.getMonth() && d.getDate() === t.getDate(); },
  };

  window.WPWData = {
    TILES, TILE_ATTRIBUTION, BREAKS, RATING_TEXT, fileKey, manifestKey,
    loadManifest, loadPool, loadWind, fetchTimestamp, parseWeather, parsePoolTemps,
    normRating, rank, rateClass, bestBreak, compass, arrow, suit, tempColor, windColor, thunderLevel, fmt,
  };
})();
