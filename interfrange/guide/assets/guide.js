/* brand-guidelines template runtime: reveals, theme, search, scroll-spy, swatches, toggles, tester, motion lanes. */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const root = document.documentElement;
  const live = root.classList.contains('g-live');

  /* ---------- stagger indices ---------- */
  $$('.g-stagger').forEach(g => [...g.children].forEach((c, i) => c.style.setProperty('--i', Math.min(i, 10))));
  $$('.g-hero h1 .g-word').forEach((w, i) => w.querySelector('.g-word-in').style.setProperty('--line', i));

  /* ---------- reveals ---------- */
  if (live) {
    const io = new IntersectionObserver(es => es.forEach(e => {
      if (!e.isIntersecting) return;
      e.target.classList.add('is-in'); io.unobserve(e.target);
      e.target.dispatchEvent(new CustomEvent('g:in'));
    }), { rootMargin: '0px 0px -8% 0px', threshold: 0.01 });
    $$('.g-area').forEach(a => io.observe(a));
    const hero = $('.g-hero');
    const start = () => requestAnimationFrame(() => requestAnimationFrame(() => hero && hero.classList.add('is-in')));
    (document.fonts && document.fonts.ready ? Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 700))]) : Promise.resolve()).then(start);
  }

  /* ---------- fit-to-width text ---------- */
  const shrinkToFit = (el, min = 14) => {
    el.style.fontSize = '';
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (el.scrollWidth > el.clientWidth + 1) el.style.fontSize = Math.max(min, Math.floor(fs * el.clientWidth / el.scrollWidth * 0.98)) + 'px';
    let cur = parseFloat(el.style.fontSize) || fs;
    while (el.scrollWidth > el.clientWidth + 1 && cur > min) {
      cur = Math.max(min, cur - 2);
      el.style.fontSize = cur + 'px';
    }
  };
  const fitAll = () => {
    $$('.g-hero h1').forEach(el => shrinkToFit(el));
    $$('.g-hier .sample').forEach(el => shrinkToFit(el));
  };
  const fontsReady = document.fonts && document.fonts.ready ? Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 1200))]) : Promise.resolve();
  fontsReady.then(fitAll);
  const main = $('.g-main');
  if (main && 'ResizeObserver' in window) {
    let rT;
    new ResizeObserver(() => { clearTimeout(rT); rT = setTimeout(fitAll, 120); }).observe(main);
  }

  /* ---------- logo tiles: variant follows the theme until the reader picks one ---------- */
  const showVariant = (tile, key) => {
    const v = JSON.parse(tile.dataset.variants)[key]; if (!v) return;
    $('img', tile).src = v.src; tile.style.background = v.bg; tile.style.color = v.ink;
    $$('.g-seg button', tile).forEach(b => b.setAttribute('aria-pressed', b.dataset.v === key));
  };
  let logosPreloaded = false;
  const syncLogos = () => $$('.g-logo-tile').forEach(tile => {
    const vs = JSON.parse(tile.dataset.variants);
    if (!logosPreloaded) Object.values(vs).forEach(v => { const im = new Image(); im.src = v.src; });
    if (tile.dataset.picked) return;
    const dark = root.dataset.theme === 'dark';
    const key = Object.keys(vs).find(k => !!vs[k].dark === dark) || Object.keys(vs)[0];
    showVariant(tile, key);
  });
  syncLogos(); logosPreloaded = true;

  /* ---------- theme ---------- */
  const themeMeta = () => document.querySelector('meta[name="theme-color"]');
  const setTheme = t => {
    root.classList.add('g-theming');
    root.dataset.theme = t;
    try { localStorage.setItem('g-theme', t); } catch (e) {}
    $$('.g-theme-btn').forEach(b => b.setAttribute('aria-pressed', String(t === 'dark')));
    syncLogos();
    const m = themeMeta(); if (m) m.content = getComputedStyle(document.body).backgroundColor;
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('g-theming')));
  };
  $$('.g-theme-btn').forEach(b => {
    b.setAttribute('aria-pressed', String(root.dataset.theme === 'dark'));
    b.addEventListener('click', () => setTheme(root.dataset.theme === 'dark' ? 'light' : 'dark'));
  });

  /* ---------- phone drawer ---------- */
  const drawer = $('.g-drawer');
  const site = $('.g-site');
  if (drawer) drawer.inert = true;
  const setDrawer = (open, restoreFocus) => {
    if (!drawer) return;
    drawer.classList.toggle('open', open);
    $$('.g-menu-btn').forEach(b => b.setAttribute('aria-expanded', String(open)));
    document.documentElement.style.overflow = document.body.style.overflow = open ? 'hidden' : '';
    if (site) site.inert = open;
    drawer.inert = !open;
    if (open) {
      const cur = $('.g-drawer .g-nav a[aria-current]') || $('.g-drawer .g-nav a');
      cur && cur.focus({ preventScroll: true });
    } else if (restoreFocus) {
      const btn = $('.g-floatnav .g-menu-btn'); btn && btn.focus({ preventScroll: true });
    }
  };
  $$('.g-menu-btn').forEach(b => b.addEventListener('click', () => setDrawer(!drawer.classList.contains('open'), true)));
  drawer && drawer.addEventListener('click', e => { if (e.target.closest('a')) setDrawer(false, false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && drawer && drawer.classList.contains('open')) setDrawer(false, true); });
  if (drawer && 'ResizeObserver' in window) {
    new ResizeObserver(() => { if (innerWidth > 860 && drawer.classList.contains('open')) setDrawer(false, false); }).observe(document.documentElement);
  }

  /* ---------- search ---------- */
  const index = window.__G_INDEX || [];
  $$('.g-search').forEach(box => {
    const input = $('input', box), out = $('.g-results', box);
    // Scrollable lists can be tab stops even if their options aren't.
    out.tabIndex = -1;
    const close = () => {
      out.classList.remove('open');
      out.replaceChildren();
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    };
    const select = option => {
      if (!option) return;
      for (const row of out.children) {
        row.setAttribute('aria-selected', String(row === option));
        row.classList.toggle('hot', row === option);
      }
      input.setAttribute('aria-activedescendant', option.id);
      option.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    };
    const render = () => {
      const q = input.value.trim().toLowerCase();
      close();
      if (!q) return;
      const hits = index.filter(x => (x.t + ' ' + x.p + ' ' + (x.k || '')).toLowerCase().includes(q)).slice(0, 8);
      out.innerHTML = hits.length
        ? hits.map((h, i) => `<a href="${h.href}" role="option" tabindex="-1" id="${out.id}-opt-${i}">${h.t}<small>${h.p}</small></a>`).join('')
        : '<p>Nothing found. Try “logo” or “color”.</p>';
      out.classList.add('open');
      input.setAttribute('aria-expanded', 'true');
      select($('a', out));
    };
    input.addEventListener('input', render);
    input.addEventListener('focus', render);
    input.addEventListener('blur', close);
    input.addEventListener('keydown', e => {
      if (e.isComposing) return;
      if (e.key === 'Escape' && input.value) {
        e.preventDefault();
        e.stopPropagation(); // Dismiss the search before the surrounding drawer.
        input.value = '';
        close();
        return;
      }
      const selected = $('a.hot', out);
      if (!selected) return;
      if (e.key === 'ArrowDown') select(selected.nextElementSibling);
      else if (e.key === 'ArrowUp') select(selected.previousElementSibling);
      else if (e.key === 'Enter') selected.click();
      else return;
      e.preventDefault();
    });
    out.addEventListener('pointerdown', e => { if (e.target.closest('a')) e.preventDefault(); });
    out.addEventListener('click', e => { if (e.target.closest('a')) input.blur(); });
  });
  document.addEventListener('keydown', e => {
    if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !/input|textarea/i.test(document.activeElement.tagName) && !document.activeElement.isContentEditable) {
      const i = $$('.g-search input').find(el => el.offsetParent && !el.closest('[inert]'));
      if (i) { i.focus(); e.preventDefault(); }
    }
  });

  /* ---------- scroll-spy ---------- */
  const subs = $$('.g-subnav a');
  if (subs.length) {
    const map = new Map(subs.map(a => [a.getAttribute('href').slice(1), a]));
    const spy = new IntersectionObserver(es => es.forEach(e => {
      if (!e.isIntersecting) return;
      const id = e.target.id;
      $$('.g-subnav a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + id));
    }), { rootMargin: '-35% 0px -60% 0px' });
    map.forEach((_, id) => { const el = document.getElementById(id); el && spy.observe(el); });
  }

  /* ---------- segmented switches ---------- */
  $$('.g-seg').forEach(seg => seg.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    $$('button', seg).forEach(x => x.setAttribute('aria-pressed', x === b));
    seg.dispatchEvent(new CustomEvent('g:pick', { detail: b.dataset.v, bubbles: true }));
  }));

  /* palette value mode */
  let mode = 'hex';
  document.addEventListener('g:pick', e => {
    const seg = e.target;
    if (seg.dataset.role === 'color-mode') {
      mode = e.detail;
      $$('.g-sw').forEach(s => { $('.v', s).textContent = s.dataset[mode]; });
    } else if (seg.dataset.role === 'logo-variant') {
      const tile = seg.closest('.g-logo-tile');
      tile.dataset.picked = '1'; showVariant(tile, e.detail);
    } else if (seg.dataset.role === 'tester-font') {
      const t = $('.g-tester-text', seg.closest('.g-tester')), f = JSON.parse(seg.dataset.fonts)[e.detail];
      t.style.fontFamily = f.family; t.style.textTransform = f.upper ? 'uppercase' : 'none';
      const w = $('input[data-prop="weight"]', seg.closest('.g-tester'));
      if (w) {
        w.min = f.min; w.max = f.max; w.value = f.weight;
        const lab = w.closest('label'); if (lab) lab.hidden = (f.min === f.max);
        w.dispatchEvent(new Event('input'));
      }
    }
  });

  /* copy with fallback + live announcement */
  const announcer = $('.g-sr[role="status"]');
  const announce = t => { if (announcer) { announcer.textContent = ''; requestAnimationFrame(() => announcer.textContent = t); } };
  const copy = v => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(v).then(() => true).catch(() => fallbackCopy(v));
    }
    return Promise.resolve(fallbackCopy(v));
  };
  const fallbackCopy = v => {
    try {
      const ta = document.createElement('textarea');
      ta.value = v; ta.readOnly = true;
      ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) { return false; }
  };
  $$('.g-sw').forEach(s => s.addEventListener('click', () => {
    const v = s.dataset[mode];
    copy(v).then(ok => {
      const c = $('.copied', s);
      if (c) c.textContent = ok ? 'Copied' : 'Copy failed';
      announce(ok ? 'Copied ' + v : 'Copy failed');
      s.classList.add('is-copied'); clearTimeout(s._t); s._t = setTimeout(() => s.classList.remove('is-copied'), 1100);
    });
  }));

  /* ---------- type tester ---------- */
  $$('.g-tester').forEach(t => {
    const text = $('.g-tester-text', t);
    // Start with a readable line, then honor the chosen size even on resize.
    const size = $('input[data-prop="size"]', t);
    if (size) size.value = Math.min(Number(size.value), Math.floor(text.clientWidth / 6));
    $$('input[type="range"]', t).forEach(r => {
      const o = r.parentElement.querySelector('output');
      const apply = () => {
        if (r.dataset.prop === 'size') text.style.setProperty('--ts', r.value + 'px');
        if (r.dataset.prop === 'weight') text.style.fontWeight = r.value;
        if (o) o.textContent = r.value;
      };
      r.addEventListener('input', apply); apply();
    });
  });

  /* ---------- motion lanes ---------- */
  const lanes = $$('.g-lane');
  const measure = () => lanes.forEach(l => {
    const tr = $('.g-track', l), b = $('.g-ball', l);
    l.style.setProperty('--travel', (tr.clientWidth - b.offsetWidth - 6) + 'px');
  });
  const play = l => { l.classList.remove('go'); requestAnimationFrame(() => requestAnimationFrame(() => l.classList.add('go'))); };
  if (lanes.length) {
    measure();
    new ResizeObserver(measure).observe(lanes[0]);
    lanes.forEach(l => {
      l.addEventListener('click', () => play(l));
      l.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); play(l); } });
    });
    const area = lanes[0].closest('.g-area');
    const go = () => lanes.forEach((l, i) => setTimeout(() => play(l), 250 + i * 120));
    if (live && area && !area.classList.contains('is-in')) area.addEventListener('g:in', go, { once: true }); else go();
  }

  /* ---------- essentials drawer ---------- */
  const essTriggers = $$('.g-ess-tab, .g-ess-btn');
  const essPanel = $('#g-ess-panel');
  // focus goes back to whichever trigger is visible (edge tab on desktop, float-nav button on phones)
  const essTab = { focus: () => (essTriggers.find(t => t.offsetParent !== null) || essTriggers[0]).focus(),
    getAttribute: () => String(essPanel && essPanel.classList.contains('is-open')), contains: n => essTriggers.some(t => t.contains(n)) };
  if (essTriggers.length && essPanel) {
    const setOpen = open => {
      essTriggers.forEach(t => t.setAttribute('aria-expanded', String(open)));
      essPanel.classList.toggle('is-open', open);
      if (open) {
        essPanel.removeAttribute('inert');
        const first = $('button, a', essPanel);
        if (first) first.focus({ preventScroll: true });
      } else {
        essPanel.setAttribute('inert', '');
        if (essPanel.contains(document.activeElement)) essTab.focus();
      }
    };
    essTriggers.forEach(t => t.addEventListener('click', () => setOpen(essTab.getAttribute('aria-expanded') !== 'true')));
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && essTab.getAttribute('aria-expanded') === 'true') { setOpen(false); essTab.focus(); }
    });
    document.addEventListener('click', e => {
      if (essTab.getAttribute('aria-expanded') === 'true' && !essPanel.contains(e.target) && !essTab.contains(e.target)) setOpen(false);
    });
    $$('.g-ess-sw button').forEach(b => b.addEventListener('click', async () => {
      const hex = b.dataset.hex;
      try { await navigator.clipboard.writeText(hex); } catch { }
      const sr = $('.g-sr');
      if (sr) sr.textContent = hex + ' copied';
      const span = $('span', b);
      if (span) { const prev = span.textContent; span.textContent = 'Copied'; span.style.opacity = 1; setTimeout(() => { span.textContent = prev; span.style.opacity = ''; }, 1100); }
    }));
  }

})();