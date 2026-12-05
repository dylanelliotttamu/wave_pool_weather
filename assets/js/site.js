/* Wave Pool Weather: shared site chrome (nav, footer, theme, units).
   Loaded with `defer` on every page. Pages mark their nav item with
   <body data-page="home|forecasts|dashboard|news|learn|about|feedback">. */
(function () {
  'use strict';

  const root = document.documentElement;
  const store = {
    get(k, d) { try { return localStorage.getItem(k) || d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
  };

  const NAV = [
    { id: 'home', href: 'index.html', label: 'Home' },
    { id: 'forecasts', href: 'pool_temp_forecasts.html', label: 'Forecasts' },
    { id: 'dashboard', href: 'dashboard.html', label: 'Dashboard' },
    { id: 'news', href: 'news.html', label: 'News' },
    { id: 'learn', href: 'learn_more.html', label: 'The Science' },
    { id: 'about', href: 'about_contact.html', label: 'About' },
    { id: 'feedback', href: 'feedback.html', label: 'Feedback' },
  ];

  /* Pixel-art icons (crispEdges rects on a 16x16 grid). */
  const px = (cells, color) => cells.map(([x, y, w, h]) =>
    `<rect x="${x}" y="${y}" width="${w || 1}" height="${h || 1}" fill="${color || 'currentColor'}"/>`).join('');
  const ICONS = {
    sun: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">${px([[6,4,4,8],[4,6,8,4],[5,5,6,6],[7,0,2,2],[7,14,2,2],[0,7,2,2],[14,7,2,2],[2,2,2,2],[12,2,2,2],[2,12,2,2],[12,12,2,2]])}</svg>`,
    moon: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">${px([[5,1,5,2],[3,3,4,2],[2,5,3,6],[3,11,4,2],[5,13,6,2],[10,12,3,2],[12,10,2,2],[7,10,6,2],[6,3,1,8]])}</svg>`,
    logo: `<svg class="logo" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">
      ${px([[0,0,16,16]], 'var(--panel-2)')}
      ${px([[3,3,3,3]], 'var(--sun)')}
      ${px([[9,6,4,1],[7,7,3,1],[12,7,2,1],[6,8,2,2],[13,8,1,1],[5,10,2,1],[0,11,6,1],[0,12,16,4]], 'var(--accent)')}
      ${px([[9,7,3,1],[8,8,4,2],[7,10,8,1],[6,11,10,1]], 'color-mix(in srgb, var(--accent) 55%, white)')}
    </svg>`,
  };

  /* ---------------- Theme ---------------- */
  function theme() { return root.dataset.theme === 'light' ? 'light' : 'dark'; }
  function setTheme(t) {
    root.dataset.theme = t;
    store.set('wpw-theme', t);
    const btn = document.getElementById('themeBtn');
    if (btn) {
      btn.innerHTML = t === 'light' ? ICONS.moon : ICONS.sun;
      btn.setAttribute('aria-label', t === 'light' ? 'Switch to dark mode' : 'Switch to light mode');
      btn.title = btn.getAttribute('aria-label');
    }
    // Browser chrome (Safari / Android toolbar) follows the page background.
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg').trim() || '#0e1318');
    // Tab icon follows the theme: favicon-light.svg / -light-96x96.png / -light.ico sit beside the dark set.
    // The link is replaced, not just edited, because some browsers only notice a new <link> element.
    document.querySelectorAll('link[rel~="icon"]').forEach(link => {
      const href = link.getAttribute('href') || '';
      const next = href.replace(/favicon(?:-light)?(-96x96\.png|\.svg|\.ico)/, t === 'light' ? 'favicon-light$1' : 'favicon$1');
      if (next === href) return;
      const fresh = link.cloneNode();
      fresh.setAttribute('href', next);
      link.replaceWith(fresh);
    });
    document.dispatchEvent(new CustomEvent('wpw:theme', { detail: t }));
  }

  /* ---------------- Units ---------------- */
  const units = {
    temp: store.get('wpw-unit-temp', 'F'),   // F | C
    wind: store.get('wpw-unit-wind', 'kt'),  // kt | mph | kmh
  };
  function setUnit(kind, value) {
    units[kind] = value;
    store.set(`wpw-unit-${kind}`, value);
    syncUnitButtons();
    document.dispatchEvent(new CustomEvent('wpw:units', { detail: { ...units } }));
  }
  function syncUnitButtons() {
    document.querySelectorAll('[data-unit-kind]').forEach(b => {
      b.setAttribute('aria-pressed', String(units[b.dataset.unitKind] === b.dataset.unitValue));
    });
    const sum = document.getElementById('unitsSummary');
    if (sum) sum.textContent = `°${units.temp} · ${windLabel()}`;
  }
  function windLabel() { return units.wind === 'kmh' ? 'km/h' : units.wind; }

  /* Converters: inputs are always °F and knots or mph as named. */
  function temp(f, digits = 0) {
    if (!Number.isFinite(f)) return '–';
    const v = units.temp === 'C' ? (f - 32) * 5 / 9 : f;
    return v.toFixed(digits);
  }
  function tempUnit() { return `°${units.temp}`; }
  function windFromKt(kt) {
    if (!Number.isFinite(kt)) return NaN;
    if (units.wind === 'mph') return kt * 1.15078;
    if (units.wind === 'kmh') return kt * 1.852;
    return kt;
  }
  function wind(kt, digits = 0) { const v = windFromKt(kt); return Number.isFinite(v) ? v.toFixed(digits) : '–'; }
  function windFromMph(mph, digits = 0) { return wind(mph * 0.868976, digits); }

  /* ---------------- Chrome ---------------- */
  function renderNav() {
    const host = document.getElementById('site-nav');
    if (!host) return;
    const page = document.body.dataset.page;
    host.className = 'site-nav';
    host.innerHTML = `
      <div class="bar">
        <a class="brand" href="index.html" aria-label="Wave Pool Weather home">${ICONS.logo}<span class="word">WAVE POOL<br><b>WEATHER</b></span></a>
        <nav class="nav-links" aria-label="Main">
          ${NAV.map(n => `<a href="${n.href}"${n.id === page ? ' aria-current="page"' : ''}>${n.label}</a>`).join('')}
        </nav>
        <div class="nav-tools">
          <details class="units">
            <summary aria-label="Units"><span id="unitsSummary"></span></summary>
            <div class="pop">
              <label>Temperature
                <div class="seg" role="group" aria-label="Temperature unit">
                  <button type="button" data-unit-kind="temp" data-unit-value="F">°F</button>
                  <button type="button" data-unit-kind="temp" data-unit-value="C">°C</button>
                </div>
              </label>
              <label>Wind speed
                <div class="seg" role="group" aria-label="Wind unit">
                  <button type="button" data-unit-kind="wind" data-unit-value="kt">kt</button>
                  <button type="button" data-unit-kind="wind" data-unit-value="mph">mph</button>
                  <button type="button" data-unit-kind="wind" data-unit-value="kmh">km/h</button>
                </div>
              </label>
            </div>
          </details>
          <button type="button" class="icon-btn" id="themeBtn"></button>
        </div>
      </div>`;
    host.querySelector('#themeBtn').addEventListener('click', () => setTheme(theme() === 'light' ? 'dark' : 'light'));
    host.querySelectorAll('[data-unit-kind]').forEach(b =>
      b.addEventListener('click', () => setUnit(b.dataset.unitKind, b.dataset.unitValue)));
    const details = host.querySelector('details.units');
    document.addEventListener('click', e => { if (details.open && !details.contains(e.target)) details.open = false; });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') details.open = false; });
    setTheme(theme());
    syncUnitButtons();
  }

  function renderFooter() {
    const host = document.getElementById('site-footer');
    if (!host) return;
    host.className = 'site-footer';
    host.innerHTML = `
      <div class="bar">
        <span>© ${new Date().getFullYear()} Wave Pool Weather · Forecasts by the WAVE-FEST model</span>
        <nav aria-label="Footer">
          <a href="learn_more.html">How it works</a>
          <a href="feedback.html">Send feedback</a>
          <a href="https://github.com/dylanelliotttamu/wave_pool_weather" target="_blank" rel="noopener noreferrer">Source on GitHub</a>
        </nav>
      </div>`;
  }

  /* Pause CSS animations in an element when it is off screen or the tab is hidden. */
  function pauseWhenHidden(el) {
    if (!el) return;
    let visible = true;
    const apply = () => el.classList.toggle('paused', !visible || document.hidden);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([e]) => { visible = e.isIntersecting; apply(); }).observe(el);
    }
    document.addEventListener('visibilitychange', apply);
  }

  window.WPW = Object.assign(window.WPW || {}, {
    store, units, setUnit, temp, tempUnit, wind, windFromMph, windFromKt, windLabel,
    theme, setTheme, icons: ICONS, pauseWhenHidden,
    reducedMotion: () => matchMedia('(prefers-reduced-motion: reduce)').matches,
  });

  renderNav();
  renderFooter();
})();
