// app.js - CineMatch (Firebase sign-in + cloud saving + OMDb data)
// Settings and keys live in config.js (do not put keys in this file).
firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();

let user = null;
// status: { imdbID: "watched" | "notwatched" }   ratings: { imdbID: 1-5 }
// meta: small saved copy of each reviewed title, so it never disappears from your lists
let state = { status: {}, ratings: {}, custom: [], meta: {}, fr: { order: [], done: [], skipped: [] } };
let catalog = [];
let currentTab = "review";
let filter = "all";
let skipped = {};          // skipped only for this visit
let pending = { id: null, stars: 0 };   // star choice on the Review card, NOT saved until "Watched"
let reviewCurrent = null;  // the title currently on the Review card (kept steady while you rate)
let batchTotal = 0;        // size of the current review batch (for the progress bar)
let shown = 48;            // how many cards to show on list pages
let listPending = {};      // stars chosen on Watch Next / Not Watched cards (saved only when you press Watched)
let currentFrKey = null;   // franchise of the title on the Review card (null = a regular title)
let frSkips = { key: null, n: 0 };   // consecutive skips inside one franchise
let forceSuggest = false;  // true right after leaving a franchise: start the next one straight away
let sinceFranchise = 0;    // regular titles shown since the last franchise card

const BATCH = 34;          // how many new titles are fetched each time the queue runs out
const PAGE = 48;           // list pages show this many cards, then a "Show more" button
const SKIPS_TO_LEAVE = 2;  // skip this many titles in a row and the franchise is dropped
const SUGGEST_EVERY = 8;   // a popular franchise is offered after this many regular titles
const LABELS = ["", "Disliked it", "It was okay", "Liked it", "Really liked it", "Loved it!"];
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g,
  c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ic = (name, extra) => `<svg class="ico ${extra || ""}"><use href="#i-${name}"/></svg>`;

const TAB_INFO = {
  "review":     "Popular collections (Marvel, DC...) are offered between your regular titles: most popular and most recent first, re-ordered by your star ratings. Rate a title 4 or 5 stars and its collection comes next. Skip 2 in a row to leave a collection.",
  "watched":    "Everything you've rated. Tap the stars to change a rating.",
  "notwatched": "Titles you haven't seen yet: your personal shortlist. Seen one now? Rate it and press Watched.",
  "recs-new":   "Brand-new titles you haven't reviewed yet, ranked by your taste.",
  "recs-list":  "Your Not Watched shortlist, ranked so the best match for you comes first. Watched one? Rate it and press Watched to move it to your Watched list.",
  "add":        "Look up any movie or series by name and add it to the front of your Review queue."
};

// ---------- small helpers ----------
let toastTimer;
function toast(text) {
  const t = document.getElementById("toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}

// ---------- SIGN IN ----------
document.getElementById("signup-btn").onclick = () => run(() =>
  auth.createUserWithEmailAndPassword(val("email"), val("password")));
document.getElementById("signin-btn").onclick = () => run(() =>
  auth.signInWithEmailAndPassword(val("email"), val("password")));
document.getElementById("logout-btn").onclick = () => auth.signOut();
document.getElementById("password").onkeydown = (e) => {
  if (e.key === "Enter") document.getElementById("signin-btn").click();
};

function val(id) { return document.getElementById(id).value.trim(); }
async function run(fn) {
  const msg = document.getElementById("login-msg");
  msg.textContent = "Please wait...";
  try { await fn(); msg.textContent = ""; }
  catch (e) { msg.textContent = e.message; }
}

auth.onAuthStateChanged(async (u) => {
  user = u;
  if (u) {
    document.getElementById("login-screen").classList.add("hidden");
    document.getElementById("app-screen").classList.remove("hidden");
    document.getElementById("grid").innerHTML = emptyBox("film", "Loading your movies...");
    await loadState();
    await loadCatalog();
    render();
  } else {
    document.getElementById("login-screen").classList.remove("hidden");
    document.getElementById("app-screen").classList.add("hidden");
  }
});

// ---------- SAVE / LOAD (Firebase, per user) ----------
async function loadState() {
  try {
    const doc = await db.collection("users").doc(user.uid).get();
    const d = doc.exists ? doc.data() : {};
    state.status = d.status || {};
    state.ratings = d.ratings || {};
    state.custom = d.custom || [];
    state.meta = d.meta || {};
    state.fr = (d.fr && Array.isArray(d.fr.order))
      ? { order: d.fr.order, done: d.fr.done || [], skipped: d.fr.skipped || [] }
      : { order: [], done: [], skipped: [] };
  } catch (e) {
    toast("Could not load saved data - check the Firestore rules");
  }
}
async function saveState() {
  try {
    await db.collection("users").doc(user.uid).set(state);
    return true;
  } catch (e) {
    toast("Could not save - check the Firestore rules");
    return false;
  }
}
// A tiny copy of a title (no plot / cast) kept in your account.
function compact(i) {
  return { id: i.id, title: i.title, year: i.year, type: i.type, genre: i.genre,
           lang: i.lang, langs: i.langs || [], rating: i.rating, votes: i.votes || 0, poster: i.poster,
           plot: "", cast: "" };
}
function remember(id) {
  const item = catalog.find(c => c.id === id);
  if (item) state.meta[id] = compact(item);
}

// ---------- OMDb (poster, genre, plot, cast) ----------
let omdbLimitHit = false;   // true when OMDb says the daily free limit is used up
async function omdb(params) {
  const qs = new URLSearchParams(Object.assign({}, params, { apikey: OMDB_KEY }));
  const r = await fetch("https://www.omdbapi.com/?" + qs.toString());
  const d = await r.json();
  if (d.Response === "False" && /limit/i.test(d.Error || "")) omdbLimitHit = true;
  return d;
}
function readCache(id) {
  try { return JSON.parse(localStorage.getItem("omdb_" + id)); } catch (e) { return null; }
}
function writeCache(id, obj) {
  try { localStorage.setItem("omdb_" + id, JSON.stringify(obj)); } catch (e) { /* ignore */ }
}
function shape(d) {
  const votes = parseInt(String(d.imdbVotes || "0").replace(/,/g, ""), 10);
  return {
    id: d.imdbID,
    title: d.Title,
    year: d.Year,
    type: d.Type === "series" ? "series" : "movie",
    genre: d.Genre && d.Genre !== "N/A" ? d.Genre : "",
    plot: d.Plot && d.Plot !== "N/A" ? d.Plot : "",
    cast: d.Actors && d.Actors !== "N/A" ? d.Actors : "",
    rating: d.imdbRating && d.imdbRating !== "N/A" ? d.imdbRating : "N/A",
    votes: isNaN(votes) ? 0 : votes,
    lang: d.Language ? d.Language.split(",")[0].trim() : "",
    langs: d.Language && d.Language !== "N/A" ? d.Language.split(",").map(x => x.trim()) : [],
    awards: d.Awards && d.Awards !== "N/A" ? d.Awards : "",
    boxOffice: d.BoxOffice && d.BoxOffice !== "N/A" ? d.BoxOffice : "",
    poster: d.Poster && d.Poster !== "N/A" ? d.Poster : ""
  };
}
async function fetchTitle(id) {
  const cached = readCache(id);
  if (cached) return cached;
  try {
    const d = await omdb({ i: id, plot: "short" });
    if (d.Response !== "True") return null;
    const item = shape(d);
    writeCache(id, item);
    return item;
  } catch (e) { return null; }
}
async function loadCatalog() {
  // newest searched titles first, then your built-in list, then anything you reviewed earlier
  const ids = [...new Set([...[...(state.custom || [])].reverse(), ...TITLES, ...Object.keys(state.status)])];
  const results = await Promise.all(ids.map(async (id) =>
    readCache(id) || state.meta[id] || await fetchTitle(id)));
  catalog = results.filter(Boolean);
  seedFranchises();      // titles you already rated 4-5 stars start their franchise
}

// ---------- LANGUAGE PRIORITY ----------
// Tier 1: English, Tamil, Telugu, Hindi          -> top priority
// Tier 2: other Indian languages                 -> lower priority, must be well rated
// Tier 3: international languages                -> only top class (Oscar winners,
//         box-office blockbusters, or IMDb 7.8+ with 50,000+ votes)
const TIER1 = ["english", "tamil", "telugu", "hindi"];
const INDIAN_OTHER = ["malayalam", "kannada", "bengali", "marathi", "punjabi", "gujarati",
  "bhojpuri", "urdu", "odia", "oriya", "assamese", "sanskrit", "konkani", "tulu", "kashmiri"];
const LANG_BONUS = { 1: 2.5, 2: 0.5, 3: 0 };

// ---------- RECENT RELEASES ----------
// At least 49% of every set of 34 (= 17 titles) must be released after 2015.
const RECENT_FROM = 2016;
const RECENT_SHARE = 0.49;
const startYear = (it) => parseInt(String(it.year || "").slice(0, 4), 10) || 0;   // series: "2019-2023" -> 2019
const isRecent = (it) => startYear(it) >= RECENT_FROM;
// Rules for every set of 34:  17+ released after 2015,  5+ Tamil/Telugu/Hindi,  max 3 before 2000.
const NEED_RECENT = Math.ceil(RECENT_SHARE * BATCH);   // 17
const NEED_TTH = 5;
const MAX_OLD = 3;
const OLD_BEFORE = 2000;
const OTHER_SLOTS = 8;                                  // max slots for other-Indian / international titles
const isOldYear = (y) => y > 0 && y < OLD_BEFORE;
const isOld = (it) => isOldYear(startYear(it));
const isTTH = (it) => (it.langs && it.langs.length ? it.langs : [it.lang || ""])
  .some(l => ["tamil", "telugu", "hindi"].includes(String(l).toLowerCase()));
let win = { total: 0, recent: 0, tth: 0, old: 0 };      // what you have been shown in the current set of 34

function langTier(item) {
  const langs = (item.langs && item.langs.length ? item.langs : [item.lang || ""]).map(l => l.toLowerCase());
  const primary = langs[0] || "";
  if (TIER1.includes(primary)) return 1;
  if (langs.some(l => ["tamil", "telugu", "hindi"].includes(l))) return 1;   // e.g. "Kannada, Hindi"
  if (langs.some(l => INDIAN_OTHER.includes(l)) || !primary) return 2;
  return 3;
}
function boxOfficeValue(txt) {
  const n = parseInt(String(txt || "").replace(/[^0-9]/g, ""), 10);
  return isNaN(n) ? 0 : n;
}
// Is this title good enough to be offered for review?
function qualifies(it) {
  const r = parseFloat(it.rating);
  if (isNaN(r) || !it.poster) return false;
  const t = langTier(it);
  if (t === 1) return r >= 6.5 && it.votes >= 3000;
  if (t === 2) return r >= 7.0 && it.votes >= 1000;
  const oscar = /won\s+(\d+\s+oscars?|an\s+oscar)/i.test(it.awards || "");
  const blockbuster = boxOfficeValue(it.boxOffice) >= 100000000;
  if (oscar || blockbuster) return r >= 6.5;
  return r >= 7.8 && it.votes >= 50000;          // otherwise: top-class only
}

// ---------- ENDLESS DISCOVERY: fetch the next set of titles ----------
// OMDb has no "browse" feature, so we search title words, keep only titles that pass
// qualifies(), collect a pool, then hand over the BEST MATCH FOR YOUR TASTE first.
const SEEDS_IN = ["kadhal", "raja", "vetri", "thalaivar", "veera", "nila", "anbu", "aasai", "singam",
  "kaaval", "maaran", "kaithi", "prema", "raju", "simha", "rudra", "jai", "bhale", "ammayi", "pellam",
  "dil", "pyaar", "ishq", "mohabbat", "khan", "singh", "sher", "jaan", "dost", "bhai", "zindagi",
  "kahani", "badla", "hero", "ram", "krishna", "love", "mass", "ponnu", "vikram"];
const SEEDS_EN = ["night", "dark", "king", "war", "story", "life", "man", "woman", "world", "blood",
  "fire", "dream", "day", "last", "secret", "city", "road", "house", "girl", "boy", "time", "heart",
  "dead", "game", "star", "death", "black", "red", "home", "magic", "space", "brother", "father",
  "friend", "gold", "ghost", "police", "crime", "summer", "island", "mission", "dragon", "knight"];
const SEEDS_WORLD = ["amour", "amor", "vida", "noche", "liebe", "nacht", "sakura", "seoul", "tokyo",
  "paris", "berlin", "roma", "samurai", "madrid"];
const STOP = ["the", "and", "of", "for", "with", "from", "part", "movie", "film", "season"];
const discover = { loading: false, dry: false, usedSearch: new Set(), tried: new Set(), pool: [] };
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// words from titles you rated 4-5 stars (finds sequels / same-franchise titles)
function likedSeeds() {
  const out = new Set();
  catalog.forEach(c => {
    if (state.status[c.id] === "watched" && (state.ratings[c.id] || 0) >= 4) {
      c.title.toLowerCase().split(/[^a-z]+/).filter(w => w.length >= 4 && !STOP.includes(w)).forEach(w => out.add(w));
    }
  });
  return [...out];
}
function pickSeed() {
  const r = Math.random();
  const liked = likedSeeds();
  if (liked.length && r < 0.2) return pick(liked);
  if (r < 0.65) return pick(SEEDS_IN);        // Tamil / Telugu / Hindi flavoured words
  if (r < 0.95) return pick(SEEDS_EN);
  return pick(SEEDS_WORLD);
}

// Pick the 34 for a set, obeying the rules (best taste-match first inside each rule).
function selectBatch(sorted, wantTTH) {
  const chosen = [], ids = new Set();
  let nOld = 0, nOther = 0;
  const can = (it) => !ids.has(it.id)
    && !(isOld(it) && nOld >= MAX_OLD)
    && !(langTier(it) !== 1 && nOther >= OTHER_SLOTS);
  const add = (it) => { chosen.push(it); ids.add(it.id); if (isOld(it)) nOld++; if (langTier(it) !== 1) nOther++; };
  const count = (f) => chosen.filter(f).length;
  if (wantTTH) {                                           // 1) five Tamil / Telugu / Hindi (recent ones first)
    const t = sorted.filter(isTTH);
    for (const it of [...t.filter(isRecent), ...t.filter(i => !isRecent(i))]) {
      if (count(isTTH) >= NEED_TTH) break;
      if (can(it)) add(it);
    }
  }
  for (const it of sorted) {                               // 2) 17 released after 2015
    if (count(isRecent) >= NEED_RECENT) break;
    if (isRecent(it) && can(it)) add(it);
  }
  for (const it of sorted) {                               // 3) fill up to 34 (max 3 older than 2000)
    if (chosen.length >= BATCH) break;
    if (can(it)) add(it);
  }
  return ranked(chosen);
}

async function fetchMoreTitles(want) {
  if (discover.loading) return 0;
  discover.loading = true;
  const known = new Set([...catalog.map(c => c.id), ...Object.keys(state.status)]);
  const typeOk = (it) => want === "all" || it.type === want;
  const types = want === "movie" ? ["movie"] : want === "series" ? ["series"] : ["movie", "movie", "series"];
  const wantTTH = want !== "series";
  discover.pool = discover.pool.filter(it => !known.has(it.id));
  const TARGET = BATCH + 16;                  // gather extras so the best 34 can be chosen
  let rounds = 0;
  try {
    const poolOk = () => {
      const p = discover.pool.filter(typeOk);
      return p.length >= TARGET
        && p.filter(isRecent).length >= NEED_RECENT + 4
        && p.filter(it => !isOld(it)).length >= BATCH - MAX_OLD + 3
        && (!wantTTH || p.filter(isTTH).length >= NEED_TTH + 3);
    };
    const thisYear = new Date().getFullYear();
    while (!poolOk() && rounds++ < 90 && !omdbLimitHit) {
      const term = pickSeed(), type = pick(types), page = 1 + Math.floor(Math.random() * 4);
      const year = Math.random() < 0.65 ? RECENT_FROM + Math.floor(Math.random() * (thisYear - RECENT_FROM + 1)) : 0;
      const key = `${term}|${type}|${page}|${year}`;
      if (discover.usedSearch.has(key)) continue;
      discover.usedSearch.add(key);
      let d;
      try { d = await omdb(year ? { s: term, type, page, y: year } : { s: term, type, page }); } catch (e) { continue; }
      if (d.Response !== "True") continue;
      const oldInPool = discover.pool.filter(isOld).length;
      const cands = d.Search.filter(x => x.Poster && x.Poster !== "N/A"
        && !known.has(x.imdbID) && !discover.tried.has(x.imdbID)
        // pre-2000 titles are capped at 3 per set, so don't waste requests on lots of them
        && (!isOldYear(startYear({ year: x.Year })) || oldInPool < MAX_OLD + 3));
      cands.forEach(x => discover.tried.add(x.imdbID));
      const details = await Promise.all(cands.map(x => fetchTitle(x.imdbID)));
      for (const it of details) {
        if (!it || known.has(it.id)) continue;
        if (qualifies(it)) { discover.pool.push(it); known.add(it.id); }
      }
    }
  } finally {
    discover.loading = false;
  }
  const top = selectBatch(ranked(discover.pool.filter(typeOk)), wantTTH);
  const ids = new Set(top.map(i => i.id));
  discover.pool = discover.pool.filter(i => !ids.has(i.id));
  catalog.push(...top);
  discover.dry = top.length === 0;
  return top.length;
}
function refill() {
  if (discover.loading || discover.dry || omdbLimitHit) return;
  fetchMoreTitles(filter).then(() => { if (currentTab === "review") render(); });
}

// ---------- FRANCHISES: "liked it? then give me the whole collection" ----------
// Rate a title 4 or 5 stars and Review shows the rest of its franchise (oldest first),
// ignoring every other rule, until all of it is reviewed. Then the next liked franchise.
const FR = (typeof FRANCHISES === "undefined") ? [] : FRANCHISES;
const norm = (t) => String(t || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").replace(/\band\b/g, " ").replace(/\s+/g, " ").trim();
const frMembers = {};      // key -> loaded list of titles
const frLoading = {};
const frFailed = {};

function franchiseOf(item) {
  const n = norm(item.title), y = startYear(item);
  for (const f of FR) {
    if (f.titles.some(t => norm(t[0]) === n && (!y || Math.abs(t[1] - y) <= 1))) return "f:" + f.name;
    if ((f.kw || []).some(k => (" " + n + " ").includes(" " + norm(k) + " "))) return "f:" + f.name;
  }
  return "a:" + item.id;            // not in the lists: find sequels / same cast + genre instead
}
function frLabel(key) {
  if (key.startsWith("f:")) return key.slice(2);
  const it = catalog.find(c => c.id === key.slice(2));
  return it ? "more like " + it.title : "similar titles";
}
// called when you give 4-5 stars: this franchise jumps to the front of the line
function likeTrigger(id) {
  const item = catalog.find(c => c.id === id);
  if (!item) return null;
  const key = franchiseOf(item);
  if (state.fr.done.includes(key)) return null;
  state.fr.skipped = state.fr.skipped.filter(k => k !== key);   // you liked it after all: bring it back
  state.fr.order = state.fr.order.filter(k => k !== key);
  state.fr.order.unshift(key);
  return key;
}
// titles you rated 4-5 stars before this update also start their franchise
function seedFranchises() {
  const liked = catalog.filter(c => state.status[c.id] === "watched" && (state.ratings[c.id] || 0) >= 4)
    .sort((a, b) => (state.ratings[b.id] || 0) - (state.ratings[a.id] || 0));
  liked.forEach(c => {
    const key = franchiseOf(c);
    if (!state.fr.order.includes(key) && !state.fr.done.includes(key) && !state.fr.skipped.includes(key)) state.fr.order.push(key);
  });
}

async function lookupTitle(t, y, type) {
  const ck = "omdbt_" + norm(t) + "_" + y;
  let id = null;
  try { id = localStorage.getItem(ck); } catch (e) { /* ignore */ }
  if (id) { const it = await fetchTitle(id); if (it) return it; }
  try {
    const d = await omdb({ t, y, type: type || "movie" });
    if (d.Response !== "True") return null;
    const a = norm(t), b = norm(d.Title);
    if (!(a === b || a.includes(b) || b.includes(a))) return null;      // wrong match, ignore
    const it = shape(d);
    writeCache(it.id, it);
    try { localStorage.setItem(ck, it.id); } catch (e) { /* ignore */ }
    return it;
  } catch (e) { return null; }
}
async function loadCurated(name) {
  const f = FR.find(x => x.name === name);
  if (!f) return [];
  const out = new Map();
  for (let i = 0; i < f.titles.length && !omdbLimitHit; i += 6) {
    const chunk = f.titles.slice(i, i + 6);
    const got = await Promise.all(chunk.map(t => lookupTitle(t[0], t[1], t[2])));
    got.filter(Boolean).forEach(it => out.set(it.id, it));
  }
  catalog.forEach(c => { if (franchiseOf(c) === "f:" + name) out.set(c.id, c); });   // anything else already known
  return [...out.values()];
}
const baseName = (title) => title.split(/[:\u2013\-]/)[0]
  .replace(/\b(part|chapter|vol\.?|volume|season)\s*\w+$/i, "").replace(/\s+(\d+|[ivx]+)$/i, "").trim();
async function loadAuto(id) {
  const known = catalog.find(c => c.id === id);
  const seed = (await fetchTitle(id)) || known;
  if (!seed) return [];
  const out = new Map();
  const base = baseName(seed.title);
  // 1) sequels / same-name titles
  if (base.replace(/[^a-z]/gi, "").length >= 5) {
    for (const page of [1, 2]) {
      let d;
      try { d = await omdb({ s: base, page }); } catch (e) { break; }
      if (d.Response !== "True") break;
      const hits = d.Search.filter(x => (x.Type === "movie" || x.Type === "series") && x.imdbID !== id
        && (" " + norm(x.Title) + " ").startsWith(" " + norm(base) + " "));
      const items = await Promise.all(hits.slice(0, 10).map(x => fetchTitle(x.imdbID)));
      items.filter(Boolean).forEach(it => out.set(it.id, it));
      if (d.Search.length < 10) break;
    }
  }
  // 2) same lead cast AND same genre, from titles we already know about
  const leads = (seed.cast || "").split(",").map(x => x.trim()).filter(Boolean).slice(0, 2);
  const genres = (seed.genre || "").split(",").map(x => x.trim()).filter(Boolean);
  if (leads.length) {
    [...catalog, ...discover.pool].forEach(x => {
      if (x.id === id || out.size >= 14) return;
      if (leads.some(a => (x.cast || "").includes(a)) && (x.genre || "").split(",").some(g => genres.includes(g.trim()))) out.set(x.id, x);
    });
  }
  return [...out.values()].slice(0, 14);
}
async function loadFranchise(key) {
  frLoading[key] = true;
  let members = [];
  try { members = key.startsWith("f:") ? await loadCurated(key.slice(2)) : await loadAuto(key.slice(2)); } catch (e) { /* ignore */ }
  frLoading[key] = false;
  if (!members.length && omdbLimitHit) {
    frFailed[key] = true;
    toast("OMDb daily limit reached - franchise will load tomorrow");
  } else {
    const have = new Map(catalog.map(c => [c.id, c]));
    frMembers[key] = members.map(m => have.get(m.id) || (catalog.push(m), m));
    const ids = new Set(members.map(m => m.id));
    discover.pool = discover.pool.filter(p => !ids.has(p.id));
  }
  if (currentTab === "review") render();
}
// Which franchise title is next? (oldest first). Returns {item,...}, {loading:key} or null.
function scanFranchises() {
  for (const key of state.fr.order) {
    if (state.fr.done.includes(key) || state.fr.skipped.includes(key) || frFailed[key]) continue;
    if (!frMembers[key]) {
      if (!frLoading[key]) loadFranchise(key);
      return { loading: key };
    }
    const open = frMembers[key].filter(i => !state.status[i.id]);
    if (!open.length) { state.fr.done.push(key); saveState(); continue; }       // franchise completed
    const vis = open.filter(i => !skipped[i.id] && passes(i));
    if (!vis.length) continue;                                                    // only skipped / filtered ones left
    vis.sort((a, b) => startYear(a) - startYear(b) || a.title.localeCompare(b.title));
    return { key, item: vis[0], left: vis.length, total: frMembers[key].length };
  }
  return null;
}
// Franchises you liked come first. After that, the best-scoring popular franchise is
// offered every SUGGEST_EVERY regular titles, or straight away after you leave one.
function franchiseStep() {
  let r = scanFranchises();
  if (r) return r;
  if (forceSuggest || sinceFranchise >= SUGGEST_EVERY) {
    forceSuggest = false;
    const key = nextSuggested();
    if (key) {
      state.fr.order.push(key);
      saveState();
      return scanFranchises();
    }
  }
  return null;
}

// ---------- WHICH FRANCHISE IS SUGGESTED NEXT ----------
// score = popularity (set in franchises.js)
//       + recency bonus (+20 if the latest release is from the last year, +12 within 3, +6 within 6)
//       + taste bonus from your star ratings (up to +/-35): genres and language you rated high go up.
function suggestScore(f, p) {
  const gap = new Date().getFullYear() - Math.max.apply(null, f.titles.map(t => t[1] || 0));
  const recency = gap <= 1 ? 20 : gap <= 3 ? 12 : gap <= 6 ? 6 : 0;
  const gs = f.genre || [];
  const raw = (gs.length ? gs.reduce((a, g) => a + (p.genre[g] || 0), 0) / Math.sqrt(gs.length) : 0)
            + (p.lang[f.lang] || 0) * 0.7;
  return (f.pop || 50) + recency + 35 * Math.tanh(raw / 6);
}
function nextSuggested() {
  const taken = new Set([...state.fr.order, ...state.fr.done, ...state.fr.skipped]);
  const typeOk = (f) => filter === "all" || f.titles.some(t => (t[2] === "series") === (filter === "series"));
  const p = profile();
  const cands = FR.filter(f => !taken.has("f:" + f.name) && typeOk(f))
    .map(f => ({ f, s: suggestScore(f, p) }))
    .sort((a, b) => b.s - a.s);
  return cands.length ? "f:" + cands[0].f.name : null;
}
// You skipped SKIPS_TO_LEAVE titles in a row: drop this franchise for good and move on.
function leaveFranchise(key) {
  state.fr.order = state.fr.order.filter(k => k !== key);
  if (!state.fr.skipped.includes(key)) state.fr.skipped.push(key);
  (frMembers[key] || []).forEach(m => { if (!state.status[m.id]) skipped[m.id] = true; });
  frSkips = { key: null, n: 0 };
  currentFrKey = null;
  forceSuggest = true;
  saveState();
}

// ---------- WATCHMODE (which OTT app) ----------
const ottCache = {};
const OTT_DAYS = 7;
function readOtt(id) {
  try {
    const o = JSON.parse(localStorage.getItem("ott_" + id));
    if (o && Date.now() - o.t < OTT_DAYS * 864e5) return o.v;
  } catch (e) { /* ignore */ }
  return null;
}
function writeOtt(id, v) {
  try { localStorage.setItem("ott_" + id, JSON.stringify({ t: Date.now(), v })); } catch (e) { /* ignore */ }
}
async function getOtt(item) {
  if (ottCache[item.id] !== undefined) return ottCache[item.id];
  if (!WATCHMODE_KEY || WATCHMODE_KEY.startsWith("PASTE")) {
    return (ottCache[item.id] = "OTT info unavailable");
  }
  const saved = readOtt(item.id);
  if (saved) return (ottCache[item.id] = saved);
  try {
    const s = await fetch(`https://api.watchmode.com/v1/search/?apiKey=${WATCHMODE_KEY}&search_field=imdb_id&search_value=${item.id}`);
    const sd = await s.json();
    const wm = sd.title_results && sd.title_results[0] && sd.title_results[0].id;
    if (!wm) { writeOtt(item.id, "Not listed"); return (ottCache[item.id] = "Not listed"); }
    const r = await fetch(`https://api.watchmode.com/v1/title/${wm}/sources/?apiKey=${WATCHMODE_KEY}&regions=IN`);
    const list = await r.json();
    if (!Array.isArray(list)) return (ottCache[item.id] = "OTT info unavailable");
    const names = [...new Set(list.filter(x => x.type === "sub" || x.type === "free").map(x => x.name))];
    const text = names.length ? names.join(", ") : "No OTT found in India";
    writeOtt(item.id, text);
    return (ottCache[item.id] = text);
  } catch (e) {
    return (ottCache[item.id] = "OTT info unavailable");
  }
}
function fillOtt() {
  document.querySelectorAll("[data-ott]").forEach(async (el) => {
    const item = catalog.find(c => c.id === el.dataset.ott);
    if (item) el.textContent = await getOtt(item);
  });
}

// ---------- TABS / FILTER ----------
document.querySelectorAll(".tab").forEach(btn => {
  btn.onclick = () => {
    currentTab = btn.dataset.tab;
    batchTotal = 0; shown = PAGE;
    document.querySelectorAll(".tab").forEach(b => b.classList.toggle("active", b === btn));
    render();
  };
});
document.querySelectorAll(".seg").forEach(btn => {
  btn.onclick = () => {
    filter = btn.dataset.filter;
    batchTotal = 0; shown = PAGE; discover.dry = false;
    document.querySelectorAll(".seg").forEach(b => b.classList.toggle("active", b === btn));
    render();
  };
});
const passes = (item) => filter === "all" || item.type === filter;

function updateCounts() {
  const w = catalog.filter(c => state.status[c.id] === "watched").length;
  const n = catalog.filter(c => state.status[c.id] === "notwatched").length;
  document.querySelector('[data-count="watched"]').textContent = w || "";
  document.querySelector('[data-count="notwatched"]').textContent = n || "";
}

// ---------- ACTIONS ----------
// Only called when the user presses "Watched" WITH stars chosen.
async function markWatched(id, stars, fromList) {
  state.status[id] = "watched";
  state.ratings[id] = stars;
  remember(id);
  const started = stars >= 4 ? likeTrigger(id) : null;     // liked it -> its franchise comes next
  frSkips = { key: null, n: 0 };
  delete listPending[id];
  if (!fromList) { pending = { id: null, stars: 0 }; reviewCurrent = null; }
  render();                       // show the next title straight away
  await saveState();
  toast(started ? `Saved ${stars} stars - up next: ${frLabel(started)}` : `Saved: ${stars} star${stars > 1 ? "s" : ""} - ${LABELS[stars]}`);
}
// "Not Watched" saves only the status. Any star choice is thrown away.
async function markNotWatched(id) {
  state.status[id] = "notwatched";
  delete state.ratings[id];
  remember(id);
  frSkips = { key: null, n: 0 };
  pending = { id: null, stars: 0 };
  reviewCurrent = null;
  render();
  await saveState();
  toast("Added to your Not Watched list");
}
// Skip saves nothing at all.
function skip(id) {
  skipped[id] = true;
  pending = { id: null, stars: 0 };
  reviewCurrent = null;
  if (currentFrKey) {
    // count skips in a row inside the same franchise
    frSkips = { key: currentFrKey, n: frSkips.key === currentFrKey ? frSkips.n + 1 : 1 };
    if (frSkips.n >= SKIPS_TO_LEAVE) {
      const name = frLabel(currentFrKey);
      leaveFranchise(currentFrKey);
      toast(`Skipped the ${name} collection - moving on to the next one`);
    }
  } else {
    frSkips = { key: null, n: 0 };
  }
  render();
}
// Change the rating of something already in the Watched list.
async function changeRating(id, stars) {
  state.ratings[id] = stars;
  await saveState();
  toast(`Rating updated to ${stars}`);
  render();
}
async function moveBack(id) {
  delete state.status[id];
  delete state.ratings[id];
  delete state.meta[id];
  delete skipped[id];
  delete listPending[id];
  reviewCurrent = null;
  const mv = catalog.find(c => c.id === id);
  if (mv) {                                                 // reopen its franchise if it had been completed
    const k = franchiseOf(mv);
    if (state.fr.done.includes(k)) { state.fr.done = state.fr.done.filter(x => x !== k); state.fr.order.unshift(k); }
  }
  await saveState();
  toast("Moved back to Review");
  render();
}

// ---------- RECOMMENDATION ENGINE ----------
// Your star ratings are the taste signal:
//   5 stars = strong match (+2.5), 4 = +1.5, 3 = +0.5, 2 = -0.5, 1 = -1.5.
// Every genre / language / type you watched collects those points,
// then each title is scored against that profile.
function profile() {
  const p = { genre: {}, lang: {}, type: {} };
  catalog.forEach(c => {
    if (state.status[c.id] !== "watched") return;
    const w = (state.ratings[c.id] || 3) - 2.5;
    c.genre.split(",").map(g => g.trim()).filter(Boolean).forEach(g => p.genre[g] = (p.genre[g] || 0) + w);
    if (c.lang) p.lang[c.lang] = (p.lang[c.lang] || 0) + w;
    p.type[c.type] = (p.type[c.type] || 0) + w;
  });
  return p;
}
function scoreItem(item, p) {
  let s = 0;
  const gs = item.genre.split(",").map(g => g.trim()).filter(Boolean);
  if (gs.length) s += gs.reduce((a, g) => a + (p.genre[g] || 0), 0) / Math.sqrt(gs.length);
  s += (p.lang[item.lang] || 0) * 0.7;
  s += (p.type[item.type] || 0) * 0.3;
  s += LANG_BONUS[langTier(item)];                 // English/Tamil/Telugu/Hindi first
  const imdb = parseFloat(item.rating);
  if (!isNaN(imdb)) s += imdb * 0.15;              // quality counts too
  return s;
}
function ranked(list) {
  const p = profile();
  return list.map(i => ({ i, s: scoreItem(i, p) })).sort((a, b) => b.s - a.s).map(x => x.i);
}

// ---------- DRAWING ----------
function googleLink(item) {
  return "https://www.google.com/search?q=" +
    encodeURIComponent(`${item.title} ${item.year} ${item.type}`);
}
function posterUrl(item) {
  return item.poster ||
    `https://placehold.co/400x600/141a3d/eef0ff?text=${encodeURIComponent(item.title)}`;
}
function starsHtml(id, current, mode) {
  let h = `<div class="stars" data-id="${esc(id)}" data-mode="${mode}">`;
  for (let s = 1; s <= 5; s++) h += `<span data-s="${s}" class="${s <= current ? "on" : ""}">★</span>`;
  return h + "</div>";
}
const typeChip = (t) => t === "series" ? `${ic("tv")}Series` : `${ic("film")}Movie`;
// One card layout used everywhere, so alignment is identical on every page.
function card(item, actionsHtml, opts) {
  opts = opts || {};
  const cls = opts.review ? "card review" : "card";
  const clamp = (c) => (opts.review ? "" : " " + c);
  return `
    <article class="${cls}">
      <div class="poster">
        <img src="${esc(posterUrl(item))}" alt="${esc(item.title)} poster" loading="lazy">
        <span class="chip type">${typeChip(item.type)}</span>
        <span class="chip imdb">★ ${esc(item.rating)}</span>
      </div>
      <div class="body">
        <h3 class="title${clamp("clamp-title")}" title="${esc(item.title)}">${esc(item.title)} <small>(${esc(item.year)})</small></h3>
        <p class="genre">${esc(item.genre)}${item.lang ? " • " + esc(item.lang) : ""}</p>
        ${item.plot ? `<p class="desc${clamp("clamp-desc")}">${esc(item.plot)}</p>` : ""}
        ${item.cast ? `<p class="cast${clamp("clamp-cast")}"><b>Cast:</b> ${esc(item.cast)}</p>` : ""}
        <p class="ott"><b>Watch on:</b> <span data-ott="${esc(item.id)}">Checking...</span></p>
        <div class="actions">
          ${actionsHtml || ""}
          <a class="google" href="${googleLink(item)}" target="_blank" rel="noopener">Find on Google${ic("external", "")}</a>
        </div>
      </div>
    </article>`;
}
const emptyBox = (icon, text, extra) =>
  `<div class="empty"><span class="empty-ico">${ic(icon, icon === "loader" ? "spin" : "")}</span>${text}${extra || ""}</div>`;

function render() {
  const grid = document.getElementById("grid");
  document.getElementById("filters").classList.toggle("hidden", currentTab === "add");
  document.getElementById("tab-info").textContent = TAB_INFO[currentTab] || "";
  updateCounts();

  if (currentTab === "add") { renderAdd(grid); return; }

  // ----- REVIEW: one title at a time, endless -----
  if (currentTab === "review") {
    const all = catalog.filter(passes);
    const list = all.filter(i => !state.status[i.id] && !skipped[i.id]);

    const fs = franchiseStep();                      // liked a franchise? that comes first
    // running low? quietly fetch the next 34 in the background
    if (list.length <= 5 && !(fs && fs.loading)) refill();
    if (fs && fs.loading) {
      grid.innerHTML = emptyBox("loader", `Loading the ${esc(frLabel(fs.loading))} collection...`);
      return;
    }

    if (!list.length) {
      if (discover.loading) {
        grid.innerHTML = emptyBox("loader", `Finding your next ${BATCH} titles...`);
      } else if (omdbLimitHit) {
        grid.innerHTML = emptyBox("alert", "The free daily OMDb limit has been reached.<br>New titles will load again tomorrow. Meanwhile, check <b>Discover</b> or <b>Watch Next</b>.");
      } else {
        grid.innerHTML = emptyBox("alert", "Couldn't find more titles right now.<br>Check your connection and try again.",
          `<br><button class="btn primary" id="retry-btn">Try again</button>`);
        document.getElementById("retry-btn").onclick = () => { discover.dry = false; render(); };
      }
      return;
    }
    if (list.length > batchTotal) batchTotal = list.length;
    let item = list.find(i => i.id === reviewCurrent);
    let frNow = null;
    currentFrKey = null;
    if (fs && fs.item) {
      // FRANCHISE MODE: overrides every other rule
      item = fs.item; frNow = fs; reviewCurrent = item.id;
      currentFrKey = fs.key; sinceFranchise = 0;
    } else if (!item) {
      // NORMAL MODE: best match for your taste, kept inside the set rules:
      //   17 of 34 after 2015 | 5 of 34 Tamil/Telugu/Hindi | max 3 of 34 before 2000
      const prof = profile();
      let cands = list.map(i => ({ i, s: scoreItem(i, prof) + (state.custom.includes(i.id) ? 1000 : 0) }))
                      .sort((a, b) => b.s - a.s);
      if (cands[0].s < 1000) {                       // (titles you added via Search & Add jump the queue)
        if (win.old >= MAX_OLD) {
          const young = cands.filter(x => !isOld(x.i));
          if (young.length) cands = young;
        }
        const pos = win.total + 1;
        const needT = win.tth < Math.ceil(NEED_TTH * pos / BATCH);
        const needR = win.recent < Math.ceil(NEED_RECENT * pos / BATCH);
        cands = cands.map(x => ({ i: x.i, s: x.s + (needT && isTTH(x.i) ? 100 : 0) + (needR && isRecent(x.i) ? 100 : 0) }))
                     .sort((a, b) => b.s - a.s);
      }
      item = cands[0].i;
      sinceFranchise++;
      win.total++;
      if (isRecent(item)) win.recent++;
      if (isTTH(item)) win.tth++;
      if (isOld(item)) win.old++;
      if (win.total >= BATCH) win = { total: 0, recent: 0, tth: 0, old: 0 };
      reviewCurrent = item.id;
    }
    if (pending.id !== item.id) pending = { id: item.id, stars: 0 };
    const reviewedTotal = Object.keys(state.status).length;
    const pct = frNow ? Math.round((frNow.total - frNow.left) / frNow.total * 100)
                      : Math.round((batchTotal - list.length) / batchTotal * 100);
    const leftTxt = frNow ? `<span>${esc(frLabel(frNow.key))} collection</span><span>${frNow.left} left in this collection</span>`
                          : `<span>${reviewedTotal} reviewed in total</span><span>${list.length} left in this set</span>`;
    grid.innerHTML = `
      <div class="progress">
        <div class="progress-text">${leftTxt}</div>
        <div class="bar"><i style="width:${pct}%"></i></div>
      </div>
      ${card(item, `
        <div class="rate-box">
          <span class="rate-label">Have you watched it? Rate it first (required for Watched):</span>
          ${starsHtml(item.id, pending.stars, "pending")}
          <span class="rate-text" id="rate-text">${LABELS[pending.stars] || ""}</span>
        </div>
        <div class="btn-row">
          <button class="btn green" data-act="watched">${ic("check")}Watched</button>
          <button class="btn red" data-act="notwatched">${ic("x")}Not Watched</button>
          <button class="btn ghost" data-act="skip">Skip</button>
        </div>
        <p class="hint">Stars are saved only when you press Watched.</p>
        ${frNow ? `<p class="hint">${frSkips.key === frNow.key && frSkips.n >= 1
          ? "Skip once more to leave this collection."
          : `Skip ${SKIPS_TO_LEAVE} in a row to leave this collection.`}</p>` : ""}`, { review: true })}`;
    wire(item);
    fillOtt();
    return;
  }

  // ----- LISTS -----
  let items = [];
  let empty = emptyBox("film", "Nothing here yet.");
  let kind = "";

  if (currentTab === "watched") {
    items = catalog.filter(i => passes(i) && state.status[i.id] === "watched");
    empty = emptyBox("film", "You haven't marked anything as Watched yet.<br>Head to <b>Review</b> to start.");
    kind = "watched";
  }
  if (currentTab === "notwatched") {
    items = catalog.filter(i => passes(i) && state.status[i.id] === "notwatched");
    empty = emptyBox("x", "Your Not Watched list is empty.<br>Titles you mark as Not Watched show up here.");
    kind = "notwatched";
  }
  if (currentTab === "recs-new") {
    items = ranked(catalog.filter(i => passes(i) && !state.status[i.id]));
    empty = emptyBox("sparkles", "No unseen titles right now.<br>Open <b>Review</b> to load a fresh set.");
    kind = "recs";
  }
  if (currentTab === "recs-list") {
    items = ranked(catalog.filter(i => passes(i) && state.status[i.id] === "notwatched"));
    empty = emptyBox("bookmark", "Mark some titles as Not Watched first.<br>They will be ranked here by your taste.");
    kind = "recs";
  }

  if (!items.length) { grid.innerHTML = empty; return; }

  const hasTaste = Object.keys(state.ratings).length > 0;
  const note = (kind === "recs" && !hasTaste)
    ? `<div class="notice">${ic("bulb")}<span>Rate a few titles (Watched + stars) so these picks match your taste. Right now they are sorted by IMDb rating.</span></div>` : "";

  const visible = items.slice(0, shown);
  const watchBox = (id) => `<div class="rate-box"><span class="rate-label">Seen it now? Rate it, then press Watched</span>${starsHtml(id, listPending[id] || 0, "list")}<span class="rate-text">${LABELS[listPending[id] || 0] || ""}</span></div>
                 <button class="btn green small" data-watch-list="${esc(id)}">${ic("check")}Watched</button>`;
  grid.innerHTML = note + `<div class="grid">` + visible.map(i => {
    let actions = "";
    if (kind === "recs" && currentTab === "recs-list") {
      actions = watchBox(i.id);
    } else if (kind === "watched") {
      actions = `<div class="rate-box"><span class="rate-label">Your rating (tap to change)</span>${starsHtml(i.id, state.ratings[i.id] || 0, "edit")}</div>
                 <button class="btn ghost small" data-back="${esc(i.id)}">${ic("undo")}Move back to Review</button>`;
    } else if (kind === "notwatched") {
      actions = watchBox(i.id) + `
                 <button class="btn ghost small" data-back="${esc(i.id)}">${ic("undo")}Move back to Review</button>`;
    }
    return card(i, actions);
  }).join("") + `</div>` +
  (items.length > shown
    ? `<div class="more"><button class="btn ghost" id="more-btn">Show more (${items.length - shown} left)</button></div>` : "");
  const more = document.getElementById("more-btn");
  if (more) more.onclick = () => { shown += PAGE; render(); };
  wire(null);
  fillOtt();
}

// ---------- BUTTONS ON CARDS ----------
function wire(item) {
  // star rows
  document.querySelectorAll(".stars").forEach(row => {
    const spans = [...row.querySelectorAll("span")];
    const mode = row.dataset.mode;
    const paint = (n, cls) => spans.forEach((sp, idx) => sp.classList.toggle(cls, idx < n));
    spans.forEach(sp => {
      const n = parseInt(sp.dataset.s, 10);
      sp.onmouseenter = () => paint(n, "hov");
      sp.onclick = () => {
        if (mode === "pending") {
          // only remember the choice on screen - NOTHING is saved yet
          pending.stars = n;
          paint(n, "on");
          const t = document.getElementById("rate-text");
          if (t) t.textContent = LABELS[n];
        } else if (mode === "list") {
          // Watch Next / Not Watched cards: remember the stars on screen only, saved when you press Watched
          listPending[row.dataset.id] = n;
          paint(n, "on");
          const t = row.parentElement.querySelector(".rate-text");
          if (t) t.textContent = LABELS[n];
        } else {
          changeRating(row.dataset.id, n);
        }
      };
    });
    row.onmouseleave = () => paint(0, "hov");
  });

  document.querySelectorAll("[data-watch-list]").forEach(b => {
    b.onclick = () => {
      const id = b.dataset.watchList;
      const n = listPending[id] || 0;
      if (!n) {                                        // stars are compulsory for Watched
        const row = b.closest(".actions").querySelector(".stars");
        if (row) { row.classList.remove("shake"); void row.offsetWidth; row.classList.add("shake"); }
        toast("Pick your stars first - how much did you like it?");
        return;
      }
      b.disabled = true;
      markWatched(id, n, true);
    };
  });

  document.querySelectorAll("[data-back]").forEach(b => {
    b.onclick = () => moveBack(b.dataset.back);
  });

  if (!item) return;
  document.querySelectorAll("[data-act]").forEach(b => {
    b.onclick = () => {
      const act = b.dataset.act;
      if (act === "watched") {
        if (!pending.stars) {
          // stars are compulsory for Watched
          const row = document.querySelector('.stars[data-mode="pending"]');
          if (row) { row.classList.remove("shake"); void row.offsetWidth; row.classList.add("shake"); }
          toast("Pick your stars first - how much did you like it?");
          return;
        }
        b.disabled = true;
        markWatched(item.id, pending.stars);
      } else if (act === "notwatched") {
        b.disabled = true;
        markNotWatched(item.id);
      } else {
        skip(item.id);
      }
    };
  });
}

// ---------- SEARCH & ADD ----------
function renderAdd(grid) {
  grid.innerHTML = `
    <div class="searchbar">
      <input id="search-box" placeholder="Type a movie or series name, e.g. Kantara">
      <button id="search-btn" class="btn primary">${ic("search")}Search</button>
    </div>
    <div id="search-results"></div>`;
  const go = () => doSearch(document.getElementById("search-box").value.trim());
  document.getElementById("search-btn").onclick = go;
  document.getElementById("search-box").onkeydown = (e) => { if (e.key === "Enter") go(); };
  document.getElementById("search-box").focus();
}
async function doSearch(q) {
  const out = document.getElementById("search-results");
  if (!q) return;
  out.innerHTML = emptyBox("loader", "Searching...");
  try {
    const d = await omdb({ s: q });
    if (d.Response !== "True") { out.innerHTML = emptyBox("search", `No results (${esc(d.Error || "try another name")}).`); return; }
    const hits = d.Search.filter(x => x.Type === "movie" || x.Type === "series");
    out.innerHTML = `<div class="grid">` + hits.map(h => {
      const have = catalog.some(c => c.id === h.imdbID);
      const poster = h.Poster && h.Poster !== "N/A" ? h.Poster
        : `https://placehold.co/400x600/141a3d/eef0ff?text=${encodeURIComponent(h.Title)}`;
      return `<article class="card">
        <div class="poster"><img src="${esc(poster)}" alt="" loading="lazy">
          <span class="chip type">${typeChip(h.Type)}</span></div>
        <div class="body">
          <h3 class="title clamp-title">${esc(h.Title)} <small>(${esc(h.Year)})</small></h3>
          <div class="actions">
            ${have ? `<div class="hint">${ic("check")}Already in your list</div>`
                   : `<button class="btn primary" data-add="${esc(h.imdbID)}">${ic("plus")}Add to my list</button>`}
          </div>
        </div>
      </article>`;
    }).join("") + `</div>`;
    out.querySelectorAll("[data-add]").forEach(b => {
      b.onclick = async () => {
        b.disabled = true; b.textContent = "Adding...";
        const id = b.dataset.add;
        const item = await fetchTitle(id);
        if (!item) { b.textContent = "Could not add"; return; }
        if (!state.custom.includes(id)) state.custom.push(id);
        if (!catalog.some(c => c.id === id)) catalog.unshift(item);   // goes to the FRONT of Review
        await saveState();
        b.innerHTML = `${ic("check")}Added - open Review`;
        toast("Added to the front of your Review list");
      };
    });
  } catch (e) {
    out.innerHTML = emptyBox("alert", "Search failed. Check your internet connection.");
  }
}
