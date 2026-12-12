/* ============================================================
   MovieBox — front-end app
   ============================================================ */

const CFG = {
  apis: ['/api/', '/api2/', '/api3/'],   // primary + fallbacks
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
  heroTimer: null, heroIdx: 0
};

/* ---------- data layer ---------- */
async function api(params, allowFailover = true) {
  const build = base => {
    const u = new URL(base, location.origin);
    Object.entries(params).forEach(([k, v]) => { if (v !== null && v !== undefined && v !== '') u.searchParams.set(k, v); });
    return u;
  };
  try {
    const r = await fetch(build(CFG.apis[S.line]), { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } catch (e) {
    if (allowFailover) {
      for (let i = S.line + 1; i < CFG.apis.length; i++) {
        if (S.dead.has(i)) continue;
        try {
          const r2 = await fetch(build(CFG.apis[i]), { headers: { Accept: 'application/json' } });
          if (!r2.ok) { S.dead.add(i); continue; }
          S.line = i;
          return await r2.json();
        } catch (_) { S.dead.add(i); }
      }
    }
    throw e;
  }
}

function norm(v) {
  return {
    id: String(v.vod_id),
    name: stripHtml(v.vod_name || ''),
    pic: v.vod_pic || v.vod_pic_slide || '',
    remarks: stripHtml(v.vod_remarks || ''),
    cat: stripHtml(v.type_name || ''),
    year: String(v.vod_year || (v.vod_time || '').slice(0, 4) || ''),
    area: stripHtml(v.vod_area || ''),
    score: parseFloat(v.vod_score) || 0,
    desc: stripHtml(v.vod_content || v.vod_blurb || ''),
    actor: stripHtml(v.vod_actor || ''),
    director: stripHtml(v.vod_director || ''),
    play: v.vod_play_url || ''
  };
}

/* keep the catalogue clean: no recap/sports/preview filler, no missing artwork */
const BLOCK_CAT = /解说|体育|预告|花絮|资讯/;
const BLOCK_NAME = /电影解说|预告片|花絮|集锦|录像|回放|浙BA|NBA|足球联赛|篮球联赛/;
const usable = it => !!it.pic && !BLOCK_CAT.test(it.cat) && !BLOCK_NAME.test(it.name);

async function fetchList(opts = {}) {
  const d = await api({
    ac: 'detail',
    pg: opts.pg || 1,
    pagesize: opts.pagesize || CFG.pageSize,
    t: opts.t || null,
    wd: opts.wd || null
  });
  return {
    items: (d.list || []).map(norm).filter(usable),
    page: d.page || 1,
    pages: d.pagecount || 1,
    total: d.total || 0
  };
}

async function loadCats() {
  try {
    const d = await api({ ac: 'list' });
    S.cats = (d.class || []).map(c => ({
      id: String(c.type_id), pid: String(c.type_pid), name: String(c.type_name || '')
    }));
  } catch (e) { S.cats = []; }
  buildNav();
}

/* keyword → category id, resolved against whatever source is live */
function catBy(keyword) {
  if (!keyword) return '';
  const leaves = S.cats.filter(c => S.cats.some(x => x.pid === c.id) === false);
  const hit = leaves.find(c => c.name.includes(keyword)) || S.cats.find(c => c.name.includes(keyword));
  return hit ? hit.id : '';
}

const TAB_DEFS = [
  ['Home', ''], ['Action', '动作'], ['Comedy', '喜剧'], ['Romance', '爱情'],
  ['Sci-Fi', '科幻'], ['Horror', '恐怖'], ['Drama', '剧情'], ['K-Drama', '韩国剧'],
  ['Anime', '动漫'], ['Variety', '综艺'], ['Documentary', '记录']
];

const RAIL_DEFS = [
  ['Trending Now', ''], ['Action Movies', '动作'], ['Comedy Picks', '喜剧'],
  ['K-Drama', '韩国剧'], ['Anime Spotlight', '动漫'], ['Variety Shows', '综艺']
];

function buildNav() {
  S.tabs = TAB_DEFS.map(([label, kw]) => ({ label, id: kw ? catBy(kw) : '' , kw}));
  S.rails = RAIL_DEFS.map(([label, kw]) => ({ label, id: kw ? catBy(kw) : '', kw }));
  renderTabs();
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
  <p>${esc(title)}</p><small>${esc(sub)}</small>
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
    <div class="rails">${S.rails.map((r, i) => railSkeleton(r.label, i)).join('')}</div>`;

  let heroData = null;
  try {
    heroData = await fetchList({ pg: 1, pagesize: 10, t: catBy('动作') || null });
    if (!heroData.items.length) heroData = await fetchList({ pg: 1, pagesize: 8 });
  } catch (e) {
    $('#hero').innerHTML = stateBox('Couldn’t load the catalogue', 'The source is not responding right now.', true);
  }
  if (heroData && heroData.items.length) renderHero(heroData.items.slice(0, CFG.heroCount));

  S.rails.forEach((r, i) => loadRail(r, i));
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

async function loadRail(def, i) {
  const box = $('#rail-' + i);
  if (!box) return;
  try {
    const d = await fetchList({ pg: 1, pagesize: CFG.railCount, t: def.id || null });
    if (!d.items.length) { box.remove(); return; }
    box.innerHTML = `
      <div class="rail-hd">
        <h2>${esc(def.label)}</h2>
        <a href="#/browse${def.id ? '?t=' + encodeURIComponent(def.id) + '&name=' + encodeURIComponent(def.label) : ''}">See all</a>
      </div>
      <div class="rail-scroll">${d.items.map(cardHTML).join('')}</div>`;
    bindLazy(box);
  } catch (e) {
    box.innerHTML = `<div class="rail-hd"><h2>${esc(def.label)}</h2></div>
      <div class="state" style="padding:26px 16px"><small>Couldn’t load this row.</small></div>`;
  }
}

/* ---------- browse ---------- */
async function renderBrowse(q) {
  const t = q.get('t') || '';
  const name = q.get('name') || (S.tabs.find(x => x.id === t)?.label) || 'All titles';
  S.page = 1; S.list = []; S.cat = t; S.kw = '';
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
    const d = await fetchList({ pg: S.page, t: t || null });
    if (reset) grid.innerHTML = '';
    if (!d.items.length && S.page === 1) {
      grid.outerHTML = stateBox('Nothing here yet', 'This category has no titles on the current source.');
      S.busy = false; return;
    }
    grid.insertAdjacentHTML('beforeend', d.items.map(cardHTML).join(''));
    bindLazy(grid);
    S.pages = d.pages; S.total = d.total;
    const cnt = $('#cnt'); if (cnt) cnt.textContent = d.total.toLocaleString() + ' titles';
    const old = $('#moreBtn'); if (old) old.remove();
    if (S.page < S.pages) {
      grid.insertAdjacentHTML('afterend', '<button class="load-more" id="moreBtn">Load more</button>');
    }
  } catch (e) {
    grid.innerHTML = stateBox('Couldn’t load titles', 'Check your connection and try again.');
  } finally { S.busy = false; }
}

/* ---------- episodes ---------- */
function parseEps(playUrl) {
  const lines = String(playUrl || '').split('$$$').filter(Boolean);
  if (!lines.length) return [];
  const weight = l => (l.includes('.m3u8') ? 4 : 0) + (l.includes('/share/') ? -3 : 0) + (l.startsWith('http') ? 1 : 0);
  const best = lines.slice().sort((a, b) => weight(b) - weight(a))[0];
  return best.split('#').map(seg => {
    const i = seg.lastIndexOf('$');
    if (i < 0) return null;
    const url = seg.slice(i + 1).trim();
    if (!/^https?:|^\/\//.test(url)) return null;
    return { name: (seg.slice(0, i) || 'Play').trim(), url };
  }).filter(Boolean);
}

/* ---------- detail ---------- */
async function renderTitle(id) {
  const v = $('#view');
  v.innerHTML = `<div class="detail"><div class="d-backdrop sk" style="max-height:46vw"></div>
    <div class="d-body"><div class="d-poster sk"></div><div class="d-head">
    <div class="sk sk-line" style="height:20px;width:70%"></div>
    <div class="sk sk-line" style="width:45%"></div></div></div></div>`;

  let it = S.cache.get(id);
  if (!it) {
    try {
      const d = await api({ ac: 'detail', ids: id });
      const raw = (d.list || [])[0];
      if (!raw) throw new Error('not found');
      it = norm(raw);
      S.cache.set(id, it);
    } catch (e) {
      v.innerHTML = stateBox('Title not available', 'It may have been removed from this source.') +
        `<div class="d-actions"><a class="btn-play" href="#/" style="justify-content:center">Back home</a></div>`;
      return;
    }
  }
  const eps = parseEps(it.play);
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
    ${eps.length ? `<div class="d-section"><h3>${eps.length > 1 ? 'Episodes' : 'Source'} <span style="color:#6f6f6f;font-weight:600">${eps.length > 1 ? eps.length + ' episodes' : ''}</span></h3>
      <div class="eps" id="epsList">${eps.map((e, i) => `<button class="ep" data-ep="${i}">${esc(short(e.name, 12))}</button>`).join('')}</div></div>` : ''}
    <div class="d-section"><h3>Details</h3>
      <div class="d-meta">
        ${it.director ? `<span>Director: ${esc(it.director)}</span>` : ''}
        ${it.actor ? `<span>Cast: ${esc(short(it.actor, 90))}</span>` : ''}
      </div>
    </div>
    <div class="d-rail">
      <div class="rail-hd"><h2>More like this</h2></div>
      <div class="rail-scroll" id="similar">${cardSkeleton(5)}</div>
    </div>
  </div>`;

  const desc = $('#desc');
  if (desc && desc.scrollHeight <= desc.clientHeight + 4) $('#moreDesc').remove();

  $$('#epsList .ep').forEach(b => b.addEventListener('click', () => {
    $$('#epsList .ep').forEach(x => x.classList.remove('on'));
    b.classList.add('on');
    openPlayer(it, +b.dataset.ep, eps);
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
    const d = await fetchList({ pg: 1, pagesize: 12, t: null });
    const list = d.items.filter(x => x.id !== it.id).slice(0, 10);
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

/* some sources ignore the keyword — walk the lines until one really answers the query */
async function searchList(kw) {
  const old = S.line;
  let fallback = null;
  for (let i = 0; i < CFG.apis.length; i++) {
    if (S.dead.has(i)) continue;
    S.line = i;
    try {
      const d = await fetchList({ pg: 1, pagesize: 24, wd: kw });
      if (d.items.length && d.total > 0 && d.total < 20000) return d;
      if (d.items.length && !fallback) fallback = d;
    } catch (e) { S.dead.add(i); }
  }
  S.line = old;
  return fallback || { items: [], total: 0, pages: 1, page: 1 };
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
    body.innerHTML = stateBox('Search failed', 'The source is not responding. Try again in a moment.');
  }
}

/* ---------- player ---------- */
let hls = null, playTimer = null;

function openPlayer(it, idx = 0, eps = null) {
  eps = eps || parseEps(it.play);
  if (!eps.length) { toast('No stream available for this title'); return; }
  const p = $('#player');
  p.hidden = false;
  document.body.classList.add('no-scroll');
  $('#playerTitle').textContent = it.name;
  $('#playerEp').textContent = eps.length > 1 ? (eps[idx]?.name || '') : '';
  $('#playerEps').innerHTML = eps.length > 1
    ? eps.map((e, i) => `<button class="ep${i === idx ? ' on' : ''}" data-i="${i}">${esc(short(e.name, 8))}</button>`).join('')
    : '';
  $$('#playerEps .ep').forEach(b => b.addEventListener('click', () => {
    $$('#playerEps .ep').forEach(x => x.classList.remove('on'));
    b.classList.add('on');
    const i = +b.dataset.i;
    $('#playerEp').textContent = eps[i].name;
    src(eps[i].url);
  }));
  S.current = { it, eps };
  src(eps[idx].url);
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
  $('#pfSwitch').hidden = !CFG.apis.some((_, i) => i !== S.line && !S.dead.has(i));
  $('#pfall').hidden = false;
  $('#video').removeAttribute('controls');
}

function src(url) {
  const video = $('#video');
  hideFallback();
  if (hls) { hls.destroy(); hls = null; }
  clearTimeout(playTimer);
  playTimer = setTimeout(() => {
    if (video.readyState < 2) showFallback(url, 'This line is not responding', 'Try another episode, or use an external player.');
  }, 12000);
  video.oncanplay = () => clearTimeout(playTimer);

  if (window.Hls && Hls.isSupported()) {
    hls = new Hls({ maxBufferLength: 30 });
    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
    hls.on(Hls.Events.ERROR, (_, d) => {
      if (!d.fatal) return;
      if (d.type === Hls.ErrorTypes.NETWORK_ERROR && !hls._retried) { hls._retried = true; hls.startLoad(); return; }
      if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !hls._recovered) { hls._recovered = true; hls.recoverMediaError(); return; }
      showFallback(url, 'This line is not responding', 'Try another episode, or use an external player.');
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
  for (let i = 0; i < CFG.apis.length; i++) {
    if (i === S.line || S.dead.has(i)) continue;
    S.line = i;
    try {
      const d = await api({ ac: 'list' }, false);
      if (!d) throw new Error('empty');
      const cur = S.current;
      closePlayer();
      await loadCats();
      route();
      if (cur) {
        try {
          const r = await api({ ac: 'detail', ids: cur.it.id });
          const raw = (r.list || [])[0];
          if (raw) { const it = norm(raw); S.cache.set(it.id, it); openPlayer(it, 0); return; }
        } catch (e) {}
      }
      toast('Switched to another source');
      return;
    } catch (e) { S.dead.add(i); }
  }
  toast('No other source is available right now');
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
  if (e.target.closest('#moreBtn')) { S.page++; loadPage(false, S.cat); return; }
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
