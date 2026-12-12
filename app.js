/* ============================================================
   MovieBox — front-end app
   ============================================================ */

const CFG = {
  // Original MovieBox (aoneroom) h5 API. Direct first (user's own IP — best
  // chance for playback), Vercel rewrite proxy as fallback (CORS-proof).
  bases: ['https://h5-api.aoneroom.com/wefeed-h5api-bff', '/mb'],
  pageSize: 30,
  heroCount: 5,
  railCount: 14
};

/* ---------- tiny helpers ---------- */
const $ = (s, p = document) => p.querySelector(s);
const $$ = (s, p = document) => [...p.querySelectorAll(s)];
const esc = t => String(t ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const stripHtml = s => String(s || '')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'")
  .replace(/\s+/g, ' ')
  .trim();
const short = (s, n = 10) => { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; };
const store = (k, def) => { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch (e) { return def; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };

/* ---------- state ---------- */
const S = {
  line: 0, dead: new Set(),
  cats: [], tabs: [], rails: [],
  busy: false,
  saved: store('mb_saved', []),
  recent: store('mb_recent', []),
  cache: new Map(),
  heroTimer: null, heroIdx: 0,
  diag: [], jwt: store('mb_jwt', ''), homeData: null
};

/* ---------- data layer: original MovieBox (aoneroom) ---------- */
function diag(ok, msg) {
  S.diag.push((ok ? 'OK ' : 'ERR ') + msg);
  if (S.diag.length > 30) S.diag.shift();
}
const diagText = () => S.diag.slice(-6).join(' | ');

async function md5hex(str) {
  function rl(n, c) { return (n << c) | (n >>> (32 - c)); }
  function add(x, y) { const l = (x & 0xffff) + (y & 0xffff), h = (x >> 16) + (y >> 16) + (l >> 16); return (h << 16) | (l & 0xffff); }
  const K = [], S_ = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
  const bytes = new TextEncoder().encode(str), origLen = bytes.length;
  const withOne = [...bytes, 0x80];
  while (withOne.length % 64 !== 56) withOne.push(0);
  const bitLen = origLen * 8;
  for (let i = 0; i < 8; i++) withOne.push(Math.floor(bitLen / Math.pow(2, 8 * i)) % 256);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let off = 0; off < withOne.length; off += 64) {
    const M = [];
    for (let i = 0; i < 16; i++) M[i] = withOne[off+i*4] | (withOne[off+i*4+1] << 8) | (withOne[off+i*4+2] << 16) | (withOne[off+i*4+3] << 24);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5*i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3*i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7*i) % 16; }
      F = add(add(add(F, A), K[i]), M[g]); A = D; D = C; C = B; B = add(B, rl(F, S_[i]));
    }
    a0 = add(a0, A); b0 = add(b0, B); c0 = add(c0, C); d0 = add(d0, D);
  }
  return [a0, b0, c0, d0].map(n => [0,8,16,24].map(sh => ((n >> sh) & 0xff).toString(16).padStart(2, '0')).join('')).join('');
}
async function clientToken() {
  const e = String(Math.floor(Date.now() / 1000));
  return e + ',' + (await md5hex(e.split('').reverse().join('')));
}

async function mbOnce(base, path, opts) {
  const headers = {
    'Accept': 'application/json', 'Content-Type': 'application/json',
    'X-Request-Lang': 'ar',
    'X-Client-Info': JSON.stringify({ timezone: 'Asia/Baghdad' })
  };
  if (S.jwt) headers['Authorization'] = 'Bearer ' + S.jwt;
  else headers['X-Client-Token'] = await clientToken();
  const r = await fetch(base + path, {
    method: opts.method || 'GET', headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  const txt = await r.text();
  const xu = r.headers.get('x-user');
  if (xu) {
    try {
      const u = JSON.parse(xu);
      if (u.token) { S.jwt = u.token; save('mb_jwt', S.jwt); diag(true, 'guest token captured'); }
    } catch (e) {}
  }
  let data = null;
  try { data = JSON.parse(txt); } catch (e) {}
  const ok = r.ok && data && data.code === 0;
  diag(ok, path.split('?')[0] + ' via ' + (base.startsWith('http') ? 'direct' : 'proxy') +
    ' -> ' + r.status + ' code=' + (data ? data.code : '?') +
    (ok ? '' : ' ' + txt.slice(0, 140)));
  if (!ok) throw new Error((data && data.message) || ('HTTP ' + r.status));
  return data.data;
}

async function mb(path, opts = {}) {
  let lastErr = null;
  for (let i = 0; i < CFG.bases.length; i++) {
    const idx = (S.line + i) % CFG.bases.length;
    if (S.dead.has(idx) && i < CFG.bases.length - 1) continue;
    try {
      const d = await mbOnce(CFG.bases[idx], path, opts);
      S.line = idx;
      return d;
    } catch (e) {
      lastErr = e;
      if (/invalid token/i.test(e.message || '') && S.jwt && !opts._retry) {
        S.jwt = ''; save('mb_jwt', '');
        await mb('/subject/search-suggest', { method: 'POST', body: { keyword: 'a', perPage: 1 } });
        return mb(path, Object.assign({}, opts, { _retry: true }));
      }
      S.dead.add(idx);
    }
  }
  throw lastErr || new Error('source unavailable');
}

function norm(s) {
  const cover = s.cover || s.poster || s.image || '';
  return {
    id: String(s.subjectId || s.id || ''),
    name: stripHtml(s.title || s.name || ''),
    pic: typeof cover === 'string' ? cover : (cover.url || ''),
    remarks: s.subjectType === 2 ? 'Series' : (s.subjectType === 1 ? 'Movie' : ''),
    cat: stripHtml(s.genre || ''),
    year: String(s.releaseDate || '').slice(0, 4),
    area: stripHtml(s.countryName || ''),
    score: parseFloat(s.imdbRatingValue) || 0,
    desc: stripHtml(s.description || ''),
    actor: '', director: '',
    type: s.subjectType || 0,
    detailPath: s.detailPath || '',
    subtitles: s.subtitles || '',
    duration: s.duration || 0,
    seasons: s._seasons || null,
    play: ''
  };
}
const usable = it => !!it.id && !!it.pic && !!it.name;
const normList = arr => (arr || []).map(norm).filter(usable);

/* trending pages are the browse catalogue; tabs filter by type/genre */
async function fetchTrending(pg, perPage) {
  const d = await mb('/subject/trending?page=' + pg + '&perPage=' + (perPage || CFG.pageSize));
  return normList(d && d.subjectList);
}

const TAB_DEFS = [
  ['Home', ''], ['Movies', 'type:1'], ['Series', 'type:2'], ['Anime', 'genre:أنمي|انمي|رسوم'],
  ['Action', 'genre:أكشن|حركة'], ['Comedy', 'genre:كوميديا'], ['Romance', 'genre:رومانسي'],
  ['Sci-Fi', 'genre:خيال'], ['Horror', 'genre:رعب'], ['Drama', 'genre:دراما']
];

function buildNav() {
  S.tabs = TAB_DEFS.map(([label, kw]) => ({ label, id: kw, kw }));
  S.rails = [];
  renderTabs();
}

async function loadCats() { buildNav(); }

function filterItems(items, kw) {
  if (!kw) return items;
  if (kw.startsWith('type:')) return items.filter(x => x.type === Number(kw.slice(5)));
  if (kw.startsWith('genre:')) {
    const re = new RegExp(kw.slice(6));
    return items.filter(x => re.test(x.cat + ' ' + x.name));
  }
  return items;
}

/* ---------- lazy images ---------- */
const io = new IntersectionObserver(entries => {
  entries.forEach(e => {
    if (!e.isIntersecting) return;
    const img = e.target;
    io.unobserve(img);
    const src = img.dataset.src;
    if (!src) return;
    img.src = src;
    img.onload = () => img.classList.add('in');
    img.onerror = () => { img.style.visibility = 'hidden'; };
  });
}, { rootMargin: '300px' });
const bindLazy = (root = document) => $$('img[data-src]', root).forEach(i => io.observe(i));

/* ---------- pieces ---------- */
function cardHTML(it) {
  return `<article class="card" data-id="${esc(it.id)}" tabindex="0" role="button" aria-label="${esc(it.name)}">
    <div class="poster">
      <img data-src="${esc(it.pic)}" alt="${esc(it.name)}" loading="lazy">
      ${it.remarks ? `<span class="badge hd">${esc(short(it.remarks, 12))}</span>` : ''}
      <span class="p-play"><svg><use href="#i-play"/></svg></span>
    </div>
    <div class="c-name">${esc(it.name)}</div>
    <div class="c-sub">${it.year ? `<span>${esc(it.year)}</span>` : ''}${it.score ? `<span class="score">${it.score.toFixed(1)}</span>` : ''}</div>
  </article>`;
}

const cardSkeleton = (n = 8) =>
  Array.from({ length: n }, () => '<div class="sk-wrap"><div class="sk card-sk"></div><div class="sk sk-line"></div></div>').join('');

const railSkeleton = (label, i) => `
  <section class="rail" id="rail-${i}">
    <div class="rail-hd"><h2>${esc(label)}</h2></div>
    <div class="rail-scroll">${cardSkeleton(6)}</div>
  </section>`;

const stateBox = (title, sub, btn) => `<div class="state">
  <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8v4.5M12 16h.01"/></svg>
  <p>${esc(title)}</p><small>${esc(sub)}</small>${S.diag.length ? `<small style="display:block;margin-top:8px;direction:ltr;text-align:left;word-break:break-all">${esc(diagText())}</small>` : ''}
  ${btn ? `<button type="button" id="retryBtn">Try again</button>` : ''}
</div>`;

/* ---------- tabs ---------- */
function renderTabs() {
  const box = $('#tabsIn');
  if (!box) return;
  box.innerHTML = S.tabs.map(t =>
    `<a class="tab" href="#/browse${t.id ? '?t=' + encodeURIComponent(t.id) + '&name=' + encodeURIComponent(t.label) : ''}">${esc(t.label)}</a>`
  ).join('');
  syncTabs();
}

function syncTabs() {
  const { path, q } = parseHash();
  const curT = path === '/browse' ? (q.get('t') || '') : '';
  $$('.tab').forEach(t => {
    const href = t.getAttribute('href') || '';
    const m = href.match(/[?&]t=([^&]*)/);
    const id = m ? decodeURIComponent(m[1]) : '';
    t.classList.toggle('on', path !== '/browse' ? id === '' : id === curT);
  });
}

const showTabs = on => $('#tabs').classList.toggle('hidden', !on);

/* ---------- router ---------- */
function parseHash() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = h.split('?');
  return { path: path || '/', q: new URLSearchParams(qs || '') };
}

function setActiveNav(path) {
  const map = { '/': 'home', '/browse': 'browse', '/trending': 'trending', '/saved': 'saved', '/me': 'me' };
  const key = path.startsWith('/title/') ? 'home' : (map[path] || '');
  $$('.bottomnav a, .desk-nav a').forEach(a => {
    a.classList.toggle('on', a.dataset.nav === key || (key === 'browse' && a.dataset.nav === 'browse'));
  });
}

function route() {
  const { path, q } = parseHash();
  clearTimeout(S.heroTimer);
  setActiveNav(path);
  showTabs(path === '/' || path === '/browse');
  syncTabs();
  window.scrollTo({ top: 0 });
  if (path === '/browse') return renderBrowse(q);
  if (path.startsWith('/title/')) return renderTitle(path.split('/')[2]);
  if (path === '/saved') return renderSaved();
  if (path === '/me') return renderMe();
  return renderHome();
}

/* ---------- home ---------- */
async function renderHome() {
  const v = $('#view');
  v.innerHTML = `
    <section class="hero" id="hero">
      <div class="hero-track"><div class="sk hero-sk"></div></div>
    </section>
    <div class="rails" id="rails">${[0,1,2].map(i => railSkeleton('Loading', i)).join('')}</div>`;
  try {
    const data = await mb('/home?host=moviebox01.com');
    S.homeData = data;
    const ops = (data && data.operatingList) || [];
    const banner = ops.find(o => o.type === 'BANNER' && o.banner && o.banner.items && o.banner.items.length);
    let heroItems = [];
    if (banner) {
      heroItems = banner.banner.items.map(it => {
        const subj = it.subject || it;
        const n = norm(Object.assign({}, subj, { subjectId: it.subjectId || subj.subjectId }));
        if (it.image && it.image.url) n.pic = it.image.url;
        if (it.title) n.name = it.title;
        return n;
      }).filter(usable);
    }
    const sections = ops
      .map(o => ({ title: o.title || '', items: normList(o.subjects) }))
      .filter(sec => sec.items.length >= 3);
    if (!heroItems.length && sections.length) heroItems = sections[0].items;
    if (!heroItems.length) throw new Error('empty home');
    heroItems.slice(0, CFG.heroCount).forEach(it => S.cache.set(it.id, it));
    renderHero(heroItems.slice(0, CFG.heroCount));
    const rails = $('#rails');
    rails.innerHTML = sections.map((sec, i) => `
      <section class="rail" id="rail-${i}">
        <div class="rail-hd"><h2>${esc(sec.title)}</h2></div>
        <div class="rail-scroll">${sec.items.slice(0, CFG.railCount).map(cardHTML).join('')}</div>
      </section>`).join('');
    sections.forEach(sec => sec.items.forEach(it => S.cache.set(it.id, it)));
    bindLazy(rails);
  } catch (e) {
    $('#hero').innerHTML = stateBox('Couldn’t load MovieBox', 'The original MovieBox servers did not answer. Screenshot this box if it keeps failing.', true);
    $('#rails').innerHTML = '';
  }
}

function renderHero(items) {
  const picks = items.filter(x => x.pic);
  if (!picks.length) return;
  const el = $('#hero');
  el.innerHTML = `
    <div class="hero-track">
      ${picks.map((it, i) => `
        <div class="hero-slide${i === 0 ? ' on' : ''}" data-id="${esc(it.id)}">
          <div class="hero-bg"><img src="${esc(it.pic)}" alt="" fetchpriority="${i === 0 ? 'high' : 'low'}"></div>
          <div class="hero-poster"><img src="${esc(it.pic)}" alt="${esc(it.name)}" loading="lazy"></div>
          <div class="hero-info">
            <span class="hero-badge">Featured</span>
            <h1 class="hero-title">${esc(it.name)}</h1>
            <div class="hero-meta">
              ${it.score ? `<span class="score">★ ${it.score.toFixed(1)}</span><i class="dot"></i>` : ''}
              ${it.year ? `<span>${esc(it.year)}</span><i class="dot"></i>` : ''}
              ${it.cat ? `<span>${esc(it.cat)}</span>` : ''}
              ${it.remarks ? `<i class="dot"></i><span>${esc(it.remarks)}</span>` : ''}
            </div>
            <p class="hero-desc">${esc(it.desc || 'Now streaming in HD. Tap play to start watching.')}</p>
            <div class="hero-actions">
              <button class="btn-play" data-play="${esc(it.id)}"><svg><use href="#i-play"/></svg>Play</button>
              <button class="btn-icon-round" data-save="${esc(it.id)}" aria-label="Add to my list">
                <svg><use href="${isSaved(it.id) ? '#i-check' : '#i-plus'}"/></svg>
              </button>
            </div>
          </div>
        </div>`).join('')}
    </div>
    <div class="hero-dots">${picks.map((_, i) => `<i class="${i === 0 ? 'on' : ''}"></i>`).join('')}</div>`;

  clearInterval(S.heroTimer);
  S.heroIdx = 0;
  if (picks.length > 1) {
    S.heroTimer = setInterval(() => {
      const slides = $$('.hero-slide', el);
      if (!slides.length) return clearInterval(S.heroTimer);
      S.heroIdx = (S.heroIdx + 1) % slides.length;
      slides.forEach((s, i) => s.classList.toggle('on', i === S.heroIdx));
      $$('.hero-dots i', el).forEach((d, i) => d.classList.toggle('on', i === S.heroIdx));
    }, 6500);
  }
  S.heroItems = picks;
}

/* ---------- browse ---------- */
async function renderBrowse(q) {
  const t = q.get('t') || '';
  const name = q.get('name') || (S.tabs.find(x => x.id === t)?.label) || 'All titles';
  S.page = 1; S.list = []; S.cat = t; S.kw = ''; S.total = 0;
  const v = $('#view');
  v.innerHTML = `<div class="page-hd"><h1>${esc(name)}</h1><span class="count" id="cnt"></span></div>
    <div class="grid" id="grid">${Array.from({ length: 12 }, () => '<div class="sk card-sk"></div>').join('')}</div>`;
  await loadPage(true, t);
}

async function loadPage(reset, t) {
  if (S.busy) return;
  S.busy = true;
  const grid = $('#grid');
  if (!grid) { S.busy = false; return; }
  try {
    let items = [], guard = 0;
    while (items.length < CFG.pageSize && guard < 4) {
      const batch = await fetchTrending(S.page, 30);
      S.page++;
      guard++;
      if (!batch.length) { S.pages = S.page - 1; break; }
      items = items.concat(filterItems(batch, t));
      S.pages = S.page + 1;
    }
    if (reset) grid.innerHTML = '';
    if (!items.length && reset) {
      grid.outerHTML = stateBox('Nothing here yet', 'No titles matched this tab on MovieBox right now.');
      S.busy = false; return;
    }
    items.forEach(it => S.cache.set(it.id, it));
    grid.insertAdjacentHTML('beforeend', items.map(cardHTML).join(''));
    bindLazy(grid);
    S.total = (S.total || 0) + items.length;
    const cnt = $('#cnt'); if (cnt) cnt.textContent = S.total.toLocaleString() + ' titles';
    const old = $('#moreBtn'); if (old) old.remove();
    grid.insertAdjacentHTML('afterend', '<button class="load-more" id="moreBtn">Load more</button>');
  } catch (e) {
    grid.innerHTML = stateBox('Couldn’t load titles', 'MovieBox servers did not answer. Screenshot this box if it keeps failing.');
  } finally { S.busy = false; }
}

/* ---------- episodes ---------- */
function episodeList(it) {
  if (it.type !== 2 || !it.seasons || !it.seasons.length)
    return [{ name: 'Play', se: 0, ep: 1 }];
  const season = it.seasons.find(x => x.se === (it._se || it.seasons[0].se)) || it.seasons[0];
  const n = Math.min(season.maxEp || 1, 300);
  return Array.from({ length: n }, (_, i) => ({ name: 'E' + (i + 1), se: season.se, ep: i + 1 }));
}

/* ---------- detail ---------- */
async function renderTitle(id) {
  const v = $('#view');
  v.innerHTML = `<div class="detail"><div class="d-backdrop sk" style="max-height:46vw"></div>
    <div class="d-body"><div class="d-poster sk"></div><div class="d-head">
    <div class="sk sk-line" style="height:20px;width:70%"></div>
    <div class="sk sk-line" style="width:45%"></div></div></div></div>`;

  let it = S.cache.get(id);
  try {
    const data = await mb('/detail?subjectId=' + encodeURIComponent(id));
    const subj = (data && data.subject) || {};
    const fresh = norm(subj);
    fresh.seasons = (data && data.resource && data.resource.seasons) || [];
    fresh._se = fresh.seasons.length ? fresh.seasons[0].se : 0;
    fresh.stars = (data && data.stars) || [];
    if (it && !fresh.pic) fresh.pic = it.pic;
    it = fresh;
    S.cache.set(it.id, it);
  } catch (e) {
    if (!it) {
      v.innerHTML = stateBox('Title not available', 'MovieBox servers did not answer for this title. Screenshot this box if it keeps failing.') +
        `<div class="d-actions"><a class="btn-play" href="#/" style="justify-content:center">Back home</a></div>`;
      return;
    }
  }
  const eps = episodeList(it);
  const saved = isSaved(it.id);
  v.innerHTML = `<div class="detail">
    <div class="d-backdrop"><img src="${esc(it.pic)}" alt=""></div>
    <div class="d-top"><button class="iconbtn" id="backBtn" aria-label="Back"><svg><use href="#i-back"/></svg></button></div>
    <div class="d-body">
      <div class="d-poster"><img src="${esc(it.pic)}" alt="${esc(it.name)}"></div>
      <div class="d-head">
        <h1>${esc(it.name)}</h1>
        <div class="d-meta">
          ${it.score ? `<span class="score">★ ${it.score.toFixed(1)}</span>` : ''}
          ${it.year ? `<span>${esc(it.year)}</span>` : ''}
          ${it.cat ? `<span class="chip">${esc(it.cat)}</span>` : ''}
          ${it.area ? `<span>${esc(it.area)}</span>` : ''}
          ${it.remarks ? `<span class="chip">${esc(it.remarks)}</span>` : ''}
        </div>
      </div>
    </div>
    <div class="d-actions">
      <button class="btn-play" id="playBtn"><svg><use href="#i-play"/></svg>${eps.length > 1 ? 'Play E1' : 'Play'}</button>
      <button class="btn-icon-round ${saved ? 'on' : ''}" id="saveBtn" aria-label="My list"><svg><use href="${saved ? '#i-check' : '#i-plus'}"/></svg></button>
      <button class="btn-icon-round" id="shareBtn" aria-label="Share"><svg><use href="#i-share"/></svg></button>
    </div>
    ${it.desc ? `<div class="d-section"><h3>Storyline</h3><p class="d-desc" id="desc">${esc(it.desc)}</p>
      <button class="d-more" id="moreDesc">Read more</button></div>` : ''}
    ${it.seasons && it.seasons.length > 1 ? `<div class="d-section"><h3>Seasons</h3>
      <div class="eps" id="seasonList">${it.seasons.map(x => `<button class="ep${x.se === it._se ? ' on' : ''}" data-se="${x.se}">S${x.se}</button>`).join('')}</div></div>` : ''}
    ${eps.length ? `<div class="d-section"><h3>${eps.length > 1 ? 'Episodes' : 'Source'} <span style="color:#6f6f6f;font-weight:600">${eps.length > 1 ? eps.length + ' episodes' : ''}</span></h3>
      <div class="eps" id="epsList">${eps.map((e, i) => `<button class="ep" data-ep="${i}">${esc(short(e.name, 12))}</button>`).join('')}</div></div>` : ''}
    <div class="d-section"><h3>Details</h3>
      <div class="d-meta">
        ${it.subtitles ? `<span>Subtitles: ${esc(short(it.subtitles, 120))}</span>` : ''}
        ${it.stars && it.stars.length ? `<span>Cast: ${esc(short(it.stars.map(x => x.name || x.staffName || '').filter(Boolean).join(', '), 120))}</span>` : ''}
      </div>
    </div>
    <div class="d-rail">
      <div class="rail-hd"><h2>More like this</h2></div>
      <div class="rail-scroll" id="similar">${cardSkeleton(5)}</div>
    </div>
  </div>`;

  const desc = $('#desc');
  if (desc && desc.scrollHeight <= desc.clientHeight + 4) $('#moreDesc').remove();

  const bindEps = list => $$('#epsList .ep').forEach(b => b.addEventListener('click', () => {
    $$('#epsList .ep').forEach(x => x.classList.remove('on'));
    b.classList.add('on');
    openPlayer(it, +b.dataset.ep, list);
  }));
  bindEps(eps);
  $$('#seasonList .ep').forEach(b => b.addEventListener('click', () => {
    $$('#seasonList .ep').forEach(x => x.classList.remove('on'));
    b.classList.add('on');
    it._se = +b.dataset.se;
    const list = episodeList(it);
    $('#epsList').innerHTML = list.map((e, i) => `<button class="ep" data-ep="${i}">${esc(e.name)}</button>`).join('');
    bindEps(list);
  }));
  $('#playBtn').addEventListener('click', () => openPlayer(it, 0, eps));
  $('#shareBtn').addEventListener('click', async () => {
    const url = location.href;
    try { if (navigator.share) await navigator.share({ title: it.name, url }); else { await navigator.clipboard.writeText(url); toast('Link copied'); } }
    catch (e) {}
  });

  loadSimilar(it);
}

async function loadSimilar(it) {
  const box = $('#similar');
  if (!box) return;
  try {
    const items = await fetchTrending(1, 20);
    const list = items.filter(x => x.id !== it.id).slice(0, 10);
    list.forEach(x => S.cache.set(x.id, x));
    box.innerHTML = list.map(cardHTML).join('');
    bindLazy(box);
  } catch (e) { box.innerHTML = ''; }
}

/* ---------- my list ---------- */
const isSaved = id => S.saved.some(x => x.id === String(id));

function toggleSave(it) {
  const id = String(it.id);
  if (isSaved(id)) S.saved = S.saved.filter(x => x.id !== id);
  else S.saved.unshift({ id, name: it.name, pic: it.pic, cat: it.cat, year: it.year, score: it.score, remarks: it.remarks });
  save('mb_saved', S.saved.slice(0, 200));
  toast(isSaved(id) ? 'Added to My List' : 'Removed from My List');
}

function renderSaved() {
  const v = $('#view');
  if (!S.saved.length) {
    v.innerHTML = `<div class="page-hd"><h1>My List</h1></div>` +
      stateBox('Your list is empty', 'Tap + on any title to keep it here.');
    return;
  }
  v.innerHTML = `<div class="page-hd"><h1>My List</h1><span class="count">${S.saved.length} titles</span></div>
    <div class="grid">${S.saved.map(cardHTML).join('')}</div>`;
  bindLazy(v);
}

/* ---------- me ---------- */
function renderMe() {
  $('#view').innerHTML = `
    <div class="me-hd">
      <div class="avatar"><svg><use href="#i-user"/></svg></div>
      <div><div class="me-name">Guest</div><div class="me-sub">Sign in to sync your list</div></div>
    </div>
    <div class="me-rows">
      <a class="me-row" href="#/saved">My List <svg class="chev"><use href="#i-chev"/></svg></a>
      <a class="me-row" href="#/">Continue Watching <svg class="chev"><use href="#i-chev"/></svg></a>
      <div class="me-row">Playback Quality <svg class="chev"><use href="#i-chev"/></svg></div>
      <div class="me-row">Language <svg class="chev"><use href="#i-chev"/></svg></div>
      <div class="me-row">Notifications <svg class="chev"><use href="#i-chev"/></svg></div>
      <div class="me-row">About <svg class="chev"><use href="#i-chev"/></svg></div>
    </div>
    <div class="me-foot">MovieBox · v1.0<br>Titles are provided by third-party sources.</div>`;
}

/* ---------- search ---------- */
function openSearch() {
  const veil = $('#searchVeil');
  veil.hidden = false;
  document.body.classList.add('no-scroll');
  $('#searchBody').innerHTML = searchIdle();
  setTimeout(() => $('#searchInput').focus(), 60);
  bindSearchIdle();
}

function closeSearch() {
  $('#searchVeil').hidden = true;
  document.body.classList.remove('no-scroll');
  $('#searchInput').value = '';
  $('#searchClear').hidden = true;
}

function searchIdle() {
  const chips = ['Action', 'Comedy', '2025', 'Anime', 'Korean', 'Thriller'];
  return `
    ${S.recent.length ? `<div class="s-title">Recent</div><div class="chips">${S.recent.map(r => `<button class="chip-btn" data-q="${esc(r)}">${esc(r)}</button>`).join('')}</div>` : ''}
    <div class="s-title">Browse by</div>
    <div class="chips">${chips.map(c => `<button class="chip-btn" data-q="${esc(c)}">${esc(c)}</button>`).join('')}</div>`;
}

function bindSearchIdle() {
  $$('#searchBody .chip-btn').forEach(b => b.addEventListener('click', () => {
    $('#searchInput').value = b.dataset.q;
    $('#searchClear').hidden = false;
    runSearch(b.dataset.q);
  }));
}

async function searchList(kw) {
  if (!S.jwt) {
    try { await mb('/subject/search-suggest', { method: 'POST', body: { keyword: kw, perPage: 5 } }); } catch (e) {}
  }
  const d = await mb('/subject/search', { method: 'POST', body: { keyword: kw, page: 1, perPage: 30 } });
  const items = normList(d && d.items);
  items.forEach(it => S.cache.set(it.id, it));
  return { items, total: items.length, pages: 1, page: 1 };
}

let searchTimer = null;
async function runSearch(kw) {
  const body = $('#searchBody');
  if (!kw) { body.innerHTML = searchIdle(); bindSearchIdle(); return; }
  body.innerHTML = `<div class="grid" style="padding:12px 0">${Array.from({ length: 9 }, () => '<div class="sk card-sk"></div>').join('')}</div>`;
  try {
    const d = await searchList(kw);
    if (!d.items.length) {
      body.innerHTML = stateBox(`No results for “${kw}”`, 'Try a different title or keyword.');
      return;
    }
    if (!S.recent.includes(kw)) { S.recent.unshift(kw); S.recent = S.recent.slice(0, 8); save('mb_recent', S.recent); }
    body.innerHTML = `<div class="s-title">${d.total.toLocaleString()} results</div>
      <div class="grid" style="padding:6px 0 20px">${d.items.map(cardHTML).join('')}</div>`;
    bindLazy(body);
    $$('.card', body).forEach(c => c.addEventListener('click', () => {
      closeSearch();
      location.hash = '#/title/' + c.dataset.id;
    }));
  } catch (e) {
    body.innerHTML = stateBox('Search failed', 'MovieBox servers did not answer. Screenshot this box if it keeps failing.');
  }
}

/* ---------- player ---------- */
let hls = null, playTimer = null;

async function openPlayer(it, idx = 0, eps = null) {
  eps = eps || episodeList(it);
  const ep = eps[idx] || { name: 'Play', se: 0, ep: 1 };
  const p = $('#player');
  p.hidden = false;
  document.body.classList.add('no-scroll');
  $('#playerTitle').textContent = it.name;
  $('#playerEp').textContent = (ep.se ? 'S' + ep.se + ' ' : '') + (eps.length > 1 ? ep.name : '');
  $('#playerEps').innerHTML = '';
  hideFallback();
  S.current = { it, eps, idx };
  const video = $('#video');
  video.removeAttribute('src');
  toast('Loading streams…');
  try {
    if (!S.jwt) {
      try { await mb('/subject/search-suggest', { method: 'POST', body: { keyword: 'a', perPage: 1 } }); } catch (e) {}
    }
    const data = await mb('/subject/play?subjectId=' + encodeURIComponent(it.id) +
      '&se=' + ep.se + '&ep=' + ep.ep +
      '&detailPath=' + encodeURIComponent(it.detailPath || '') + '&streamSignType=1');
    const streams = [];
    (data.streams || []).forEach(x => streams.push({ url: x.url, label: (x.resolutions || '') + 'P', kind: 'MP4', id: x.id, vip: x.vipLocked || x.vip_locked }));
    (data.hls || []).forEach(x => streams.push({ url: x.url, label: (x.resolutions || '') + 'P', kind: 'HLS', id: x.id, vip: x.vipLocked || x.vip_locked }));
    (data.dash || []).forEach(x => streams.push({ url: x.url, label: (x.resolutions || '') + 'P', kind: 'DASH', id: x.id, vip: x.vipLocked || x.vip_locked }));
    diag(streams.length > 0, 'play streams=' + streams.length + ' hasResource=' + data.hasResource);
    if (!streams.length) {
      showFallback(null, 'No stream returned for this title',
        'MovieBox answered but gave no playable link (hasResource=' + data.hasResource + '). It may be region/VIP locked. ' + diagText());
      return;
    }
    const direct = streams.filter(x => x.kind !== 'DASH');
    $('#playerEps').innerHTML = streams.map((x, i) =>
      `<button class="ep" data-i="${i}">${esc(x.label)} ${x.kind}${x.vip ? ' VIP' : ''}</button>`).join('');
    $$('#playerEps .ep').forEach(b => b.addEventListener('click', () => {
      $$('#playerEps .ep').forEach(x => x.classList.remove('on'));
      b.classList.add('on');
      playStream(it, streams[+b.dataset.i]);
    }));
    const first = direct.length ? streams.indexOf(direct[0]) : 0;
    const btns = $$('#playerEps .ep');
    if (btns[first]) btns[first].classList.add('on');
    if (!direct.length)
      toast('DASH only — iPhone Safari cannot play DASH');
    playStream(it, streams[first]);
  } catch (e) {
    showFallback(null, 'Couldn’t load streams', 'MovieBox servers did not answer. ' + diagText());
  }
}

async function playStream(it, stream) {
  src(stream.url, stream.kind);
  try {
    if (!stream.id) return;
    const data = await mb('/subject/caption?format=' + stream.kind + '&id=' + stream.id +
      '&subjectId=' + encodeURIComponent(it.id) + '&detailPath=' + encodeURIComponent(it.detailPath || ''));
    const caps = (data && (data.captions || data.items || data.list)) || (Array.isArray(data) ? data : []);
    const video = $('#video');
    $$('track', video).forEach(t => t.remove());
    caps.filter(c => c.url && /\.vtt/.test(c.url)).slice(0, 8).forEach(c => {
      const t = document.createElement('track');
      t.kind = 'subtitles';
      t.label = c.lanName || c.lan || c.language || 'sub';
      t.srclang = String(c.lan || 'ar').slice(0, 2);
      t.src = c.url;
      if (/ar|arab/i.test(t.label + ' ' + t.srclang)) t.default = true;
      video.appendChild(t);
    });
    if (caps.length) diag(true, 'captions=' + caps.length);
  } catch (e) { diag(false, 'caption: ' + e.message); }
}

function hideFallback() {
  clearTimeout(playTimer);
  $('#pfall').hidden = true;
  $('#video').setAttribute('controls', '');
}

function showFallback(url, why, tip) {
  $('#pfWhy').textContent = why || 'This stream won’t open';
  $('#pfTip').textContent = tip || 'The source server may be busy — try another episode or title.';
  const a = $('#pfLink');
  if (url) { a.href = url; a.hidden = false; } else a.hidden = true;
  $('#pfSwitch').hidden = false;
  $('#pfall').hidden = false;
  $('#video').removeAttribute('controls');
}

function src(url, kind) {
  const video = $('#video');
  hideFallback();
  if (hls) { hls.destroy(); hls = null; }
  clearTimeout(playTimer);
  playTimer = setTimeout(() => {
    if (video.readyState < 2) showFallback(url, 'This stream is not responding', 'Try another quality, or use an external player. ' + diagText());
  }, 12000);
  video.oncanplay = () => clearTimeout(playTimer);

  if (kind === 'DASH' || /\.mpd(\?|$)/.test(url)) {
    showFallback(url, 'DASH stream — not playable in this browser',
      'This title only returned DASH, which iPhone Safari cannot play. Try another quality/title. ' + diagText());
    return;
  }
  if ((kind === 'HLS' || /\.m3u8(\?|$)/.test(url)) && window.Hls && Hls.isSupported()) {
    hls = new Hls({ maxBufferLength: 30 });
    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
    hls.on(Hls.Events.ERROR, (_, d) => {
      if (!d.fatal) return;
      if (d.type === Hls.ErrorTypes.NETWORK_ERROR && !hls._retried) { hls._retried = true; hls.startLoad(); return; }
      if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !hls._recovered) { hls._recovered = true; hls.recoverMediaError(); return; }
      showFallback(url, 'This stream is not responding', 'Try another quality, or use an external player. ' + diagText());
    });
  } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = url;
    video.onerror = () => showFallback(url, 'This line is not responding');
  } else {
    video.src = url;
    video.onerror = () => showFallback(url, 'This line is not responding');
  }
  video.play().catch(() => {});
}

function closePlayer() {
  $('#player').hidden = true;
  document.body.classList.remove('no-scroll');
  hideFallback();
  const v = $('#video');
  v.pause(); v.removeAttribute('src'); v.load();
  if (hls) { hls.destroy(); hls = null; }
}

async function switchSource() {
  S.line = (S.line + 1) % CFG.bases.length;
  S.dead.clear();
  toast('Switched to ' + (S.line === 0 ? 'direct MovieBox' : 'proxy') + ' servers');
  const cur = S.current;
  if (cur && !$('#player').hidden) openPlayer(cur.it, cur.idx || 0, cur.eps);
  else route();
}

/* ---------- toast ---------- */
let toastEl = null, toastTimer = null;
function toast(msg) {
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.style.cssText = 'position:fixed;left:50%;bottom:calc(78px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:200;background:rgba(28,28,28,.96);border:1px solid rgba(255,255,255,.1);color:#fff;font-size:12.5px;font-weight:600;padding:10px 16px;border-radius:10px;backdrop-filter:blur(10px);opacity:0;transition:opacity .2s,transform .2s;pointer-events:none;white-space:nowrap;max-width:86vw;overflow:hidden;text-overflow:ellipsis';
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = msg;
  requestAnimationFrame(() => { toastEl.style.opacity = '1'; toastEl.style.transform = 'translateX(-50%) translateY(-4px)'; });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.style.opacity = '0'; toastEl.style.transform = 'translateX(-50%)'; }, 1900);
}

/* ---------- events ---------- */
document.addEventListener('click', e => {
  const card = e.target.closest('.card');
  if (card && !e.target.closest('.player')) { location.hash = '#/title/' + card.dataset.id; return; }

  const playBtn = e.target.closest('[data-play]');
  if (playBtn) {
    const it = (S.heroItems || []).find(x => x.id === playBtn.dataset.play);
    if (it) openPlayer(it, 0);
    return;
  }

  const saveBtn = e.target.closest('[data-save]');
  if (saveBtn) {
    const it = (S.heroItems || []).find(x => x.id === saveBtn.dataset.save);
    if (it) { toggleSave(it); saveBtn.querySelector('use').setAttribute('href', isSaved(it.id) ? '#i-check' : '#i-plus'); }
    return;
  }

  if (e.target.closest('#saveBtn')) {
    const id = parseHash().path.split('/')[2];
    const it = S.cache.get(id);
    if (it) {
      toggleSave(it);
      const b = $('#saveBtn');
      b.classList.toggle('on', isSaved(it.id));
      b.querySelector('use').setAttribute('href', isSaved(it.id) ? '#i-check' : '#i-plus');
    }
    return;
  }

  if (e.target.closest('#backBtn')) { history.length > 1 ? history.back() : (location.hash = '#/'); return; }
  if (e.target.closest('#moreDesc')) { $('#desc').classList.add('open'); e.target.remove(); return; }
  if (e.target.closest('#retryBtn')) { route(); return; }
  if (e.target.closest('#moreBtn')) { loadPage(false, S.cat); return; }
  if (e.target.closest('#searchBtn')) { openSearch(); return; }
  if (e.target.closest('#searchBack')) { closeSearch(); return; }
  if (e.target.closest('#searchClear')) {
    $('#searchInput').value = ''; $('#searchClear').hidden = true;
    $('#searchBody').innerHTML = searchIdle(); bindSearchIdle(); $('#searchInput').focus(); return;
  }
  if (e.target.closest('#playerClose')) { closePlayer(); return; }
  if (e.target.closest('#pfSwitch')) { switchSource(); return; }
});

$('#searchForm').addEventListener('submit', e => {
  e.preventDefault();
  const kw = $('#searchInput').value.trim();
  if (kw) runSearch(kw);
});

$('#searchInput').addEventListener('input', e => {
  const v = e.target.value.trim();
  $('#searchClear').hidden = !v;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => runSearch(v), 420);
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (!$('#player').hidden) closePlayer();
    else if (!$('#searchVeil').hidden) closeSearch();
  }
});

window.addEventListener('hashchange', route);

/* ---------- boot ---------- */
(async function boot() {
  await loadCats();
  route();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
})();
