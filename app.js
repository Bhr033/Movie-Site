// app.js - CineMatch (Firebase sign-in + cloud saving + OMDb data)
// Settings and keys live in config.js (do not put keys in this file).
firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();

let user = null;
// status: { imdbID: "watched" | "notwatched" }   ratings: { imdbID: 1-5 }
// meta: small saved copy of each reviewed title, so it never disappears from your lists
let state = { status: {}, ratings: {}, custom: [], meta: {}, fr: { order: [], done: [], skipped: [] }, imp: { queue: [], ids: [], meta: {} } };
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
const SKIPS_TO_LEAVE = 3;  // skip this many titles in a row and the franchise is dropped
const SUGGEST_EVERY = 8;   // a popular franchise is offered after this many regular titles
const LABELS = ["", "Awful", "Meh", "Okay", "Good", "Amazing"];
const TAP_TO_SAVE = false;  // true = tapping a rating saves instantly (like Taste). false = saved only when you press Watched
const relatedBoost = new Set();   // titles suggested because you liked something (this visit)
let lastAction = null;     // one-step Undo on the Review page
let modal = null;          // the detail pop-up: { item, stars }
let sortMode = "match";
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g,
  c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ic = (name, extra) => `<svg class="ico ${extra || ""}"><use href="#i-${name}"/></svg>`;

const TAB_TITLES = {
  "review": "Keep Rating", "watched": "Watch History", "notwatched": "Haven't Seen",
  "recs-new": "Top Matches", "recs-list": "Watch later", "add": "Search results", "hist": "My History", "never": "Never show again"
};
const TAB_INFO = {
  "review":     "Rate what you've seen. Popular collections (Marvel, DC...) come between your regular titles. Rate 4-5 to start a collection; skip 3 in a row to leave it. At least 10 of every 34 titles are Hindi, Tamil or Telugu.",
  "watched":    "Everything you've rated. Open a title to change its rating.",
  "notwatched": "Titles you said you haven't seen. Open one to rate it, or send it to Watch later.",
  "recs-new":   "New titles picked for you. The match % grows smarter with every rating you give.",
  "recs-list":  "Your Watch later list, best match first. Watched one? Open it, rate it and press Watched.",
  "hist":       "Titles you imported from your OTT watch history. Open one to rate it. These also come first in Keep Rating.",
  "never":      "Titles you removed forever. They are never shown or suggested. Open one and press Unblock if you change your mind.",
  "add":        "Open any result to rate it, put it in Watch later, or add it to your Review queue."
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
    if (stopSync) { stopSync(); stopSync = null; }
    document.getElementById("login-screen").classList.remove("hidden");
    document.getElementById("app-screen").classList.add("hidden");
  }
});

// ---------- SAVE / LOAD (Firebase, per user) ----------
let stopSync = null;   // live link to your account, so website and app stay the same
function loadState() {
  if (stopSync) stopSync();
  return new Promise((ready) => {
    let first = true;
    stopSync = db.collection("users").doc(user.uid).onSnapshot(async (doc) => {
      if (!first && doc.metadata.hasPendingWrites) return;   // our own save
      applyState(doc.exists ? doc.data() : {});
      if (first) { first = false; ready(); return; }
      lastAction = null;   // Undo must not bring back data older than the other device's
      await loadCatalog();
      render();
    }, () => {
      toast("Could not load saved data - check the Firestore rules");
      ready();
    });
  });
}
function applyState(d) {
    state.status = d.status || {};
    state.ratings = d.ratings || {};
    state.custom = d.custom || [];
    state.meta = d.meta || {};
    state.fr = (d.fr && Array.isArray(d.fr.order))
      ? { order: d.fr.order, done: d.fr.done || [], skipped: d.fr.skipped || [] }
      : { order: [], done: [], skipped: [] };
    state.imp = (d.imp && Array.isArray(d.imp.queue))
      ? { queue: d.imp.queue, ids: d.imp.ids || [], meta: d.imp.meta || {} }
      : { queue: [], ids: [], meta: {} };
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
  const ids = [...new Set([...[...(state.custom || [])].reverse(), ...state.imp.ids, ...TITLES, ...Object.keys(state.status)])];
  const results = await Promise.all(ids.map(async (id) =>
    readCache(id) || state.meta[id] || state.imp.meta[id] || await fetchTitle(id)));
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
const NEED_TTH = 10;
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
function pickSeed(biasIn) {
  if (biasIn && Math.random() < 0.7) return pick(SEEDS_IN);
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
      const term = pickSeed(wantTTH && discover.pool.filter(typeOk).filter(isTTH).length < NEED_TTH + 3), type = pick(types), page = 1 + Math.floor(Math.random() * 4);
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
    const item = catalog.find(c => c.id === el.dataset.ott) || (modal && modal.item.id === el.dataset.ott ? modal.item : null);
    if (item) el.textContent = await getOtt(item);
  });
}

// ---------- TABS / FILTER / SEARCH BAR ----------
function setActiveTab(tab) {
  document.querySelectorAll(".tab").forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
}
document.querySelectorAll(".tab").forEach(btn => {
  btn.onclick = () => {
    currentTab = btn.dataset.tab;
    batchTotal = 0; shown = PAGE;
    setActiveTab(currentTab);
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
document.getElementById("sort").onchange = (e) => { sortMode = e.target.value; shown = PAGE; render(); };
document.getElementById("top-search-form").onsubmit = (e) => {
  e.preventDefault();
  const q = document.getElementById("top-search").value.trim();
  if (!q) return;
  closeModal();
  currentTab = "add"; shown = PAGE;
  setActiveTab("add");
  render();
  doSearch(q);
};
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !document.getElementById("modal").classList.contains("hidden")) closeModal(); });
const passes = (item) => filter === "all" || item.type === filter;

const LEVEL_EVERY = 20;          // every 20 ratings = one level
const LEVEL_NAMES = ["Newcomer", "Movie Buff", "Cinephile", "Critic", "Connoisseur", "Legend"];
function updateCounts() {
  const n = (st) => catalog.filter(c => state.status[c.id] === st).length;
  const w = n("watched"), nw = n("notwatched");
  document.querySelector('[data-count="watched"]').textContent = w || "";
  document.querySelector('[data-count="notwatched"]').textContent = nw || "";
  const nv = catalog.filter(c => state.status[c.id] === "never").length;
  document.querySelector('[data-count="never"]').textContent = nv || "";
  const hn = state.imp.ids.filter(id => !state.status[id]).length;
  document.querySelector('[data-count="hist"]').textContent = hn || "";
  const rated = Object.keys(state.status).filter(k => state.status[k] === "watched").length;
  const lv = Math.floor(rated / LEVEL_EVERY) + 1;
  const into = rated % LEVEL_EVERY;
  document.getElementById("lvl-name").textContent = `Level ${lv} · ${LEVEL_NAMES[Math.min(lv - 1, LEVEL_NAMES.length - 1)]}`;
  document.getElementById("lvl-pct").textContent = Math.round(into / LEVEL_EVERY * 100) + "%";
  document.getElementById("lvl-bar").style.width = Math.round(into / LEVEL_EVERY * 100) + "%";
  document.getElementById("lvl-sub").textContent = `${rated} rated · ${LEVEL_EVERY - into} more to reach level ${lv + 1}`;
}

// ---------- ACTIONS ----------
// Last Review action, so "Undo" can put it back exactly as it was.
function snapshot(id) {
  lastAction = { id, status: state.status[id], rating: state.ratings[id], meta: state.meta[id],
    fr: JSON.stringify(state.fr), frSkips: Object.assign({}, frSkips), skipped: Object.assign({}, skipped), frKey: currentFrKey };
}
async function undoLast() {
  const a = lastAction;
  if (!a) return;
  lastAction = null;
  if (a.status === undefined) delete state.status[a.id]; else state.status[a.id] = a.status;
  if (a.rating === undefined) delete state.ratings[a.id]; else state.ratings[a.id] = a.rating;
  if (a.meta === undefined) delete state.meta[a.id]; else state.meta[a.id] = a.meta;
  state.fr = JSON.parse(a.fr);
  frSkips = a.frSkips; skipped = a.skipped;
  reviewCurrent = a.id; currentFrKey = a.frKey; pending = { id: a.id, stars: 0 };
  render();
  await saveState();
  toast("Undone - rate it again");
}
function ensureCatalog(item) {
  if (!catalog.some(c => c.id === item.id)) catalog.unshift(item);
}
// Only called when the user presses "Watched" WITH a rating chosen.
async function markWatched(id, stars, fromList, related) {
  if (!fromList) snapshot(id);
  const wasFr = !fromList && currentFrKey;
  state.status[id] = "watched";
  state.ratings[id] = stars;
  remember(id);
  const started = stars >= 4 ? likeTrigger(id) : null;     // liked it -> its franchise comes next
  if (wasFr) frSkips = { key: null, n: 0 };
  delete listPending[id];
  if (!fromList || reviewCurrent === id) { pending = { id: null, stars: 0 }; reviewCurrent = null; currentFrKey = null; }
  render();                       // show the next title straight away
  await saveState();
  toast(started ? `Saved: ${LABELS[stars]} - up next: ${frLabel(started)}` : `Saved: ${LABELS[stars]} (${stars}/5)`);
  if (related && stars >= 4) {
    const it = catalog.find(c => c.id === id);
    if (it) fetchRelated(it).then(n => {
      if (!n) return;
      toast(`Found ${n} related titles for you`);
      if (currentTab === "review" || currentTab === "recs-new") render();
    });
  }
}
// "Haven't Seen" and "Watch later" save only a status. Any rating choice is thrown away.
async function setStatusOnly(id, status, msg, fromList) {
  if (!fromList) snapshot(id);
  const wasFr = !fromList && currentFrKey;
  state.status[id] = status;
  delete state.ratings[id];
  remember(id);
  delete listPending[id];
  if (wasFr) frSkips = { key: null, n: 0 };
  if (!fromList || reviewCurrent === id) { pending = { id: null, stars: 0 }; reviewCurrent = null; currentFrKey = null; }
  render();
  await saveState();
  toast(msg);
}
const markNotWatched = (id, fromList) => setStatusOnly(id, "notwatched", "Added to Haven't Seen", fromList);
const markLater = (id, fromList) => setStatusOnly(id, "later", "Added to Watch later", fromList);
// "Never show again": status "never" keeps it out of Review, suggestions, franchises, searches for new titles - forever
const markNever = (id, fromList) => setStatusOnly(id, "never", "Removed forever - it will never be shown or suggested again", fromList);
// Skip saves nothing at all.
function skip(id) {
  snapshot(id);
  skipped[id] = true;
  pending = { id: null, stars: 0 };
  reviewCurrent = null;
  const key = currentFrKey;
  currentFrKey = null;
  if (key) {
    // count skips in a row inside the same franchise (other titles in between do not reset it)
    frSkips = { key, n: frSkips.key === key ? frSkips.n + 1 : 1 };
    if (frSkips.n >= SKIPS_TO_LEAVE) {
      const name = frLabel(key);
      leaveFranchise(key);
      toast(`Skipped the ${name} collection - moving on to the next one`);
    }
  }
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
// Your ratings are the taste signal (3 = neutral):
//   5 = strong match (+2.5), 4 = +1.5, 3 = +0.5, 2 = -0.5, 1 = -1.5.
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
  if (relatedBoost.has(item.id)) s += 3;           // suggested because you liked something similar
  return s;
}
function ranked(list) {
  const p = profile();
  return list.map(i => ({ i, s: scoreItem(i, p) })).sort((a, b) => b.s - a.s).map(x => x.i);
}
// "87% Match": the score squeezed into 35-99
function matchPct(item, p) {
  return Math.max(35, Math.min(99, Math.round(68 + 30 * Math.tanh((scoreItem(item, p) - 4.5) / 4))));
}

// ---------- RELATED TITLES (learn from what you rate) ----------
// After you rate something 4-5 (from Search or a title pop-up) we look for more like it:
// same genres / language, plus sequels. Found titles get a boost in Review and Top Matches.
const GENRE_SEEDS = { Action: ["fury", "strike", "warrior", "mission"], Adventure: ["quest", "journey", "island"],
  Animation: ["toy", "adventure", "magic"], Comedy: ["wedding", "party", "funny"], Crime: ["crime", "gangster", "police"],
  Drama: ["life", "story", "family"], Fantasy: ["magic", "dragon", "kingdom"], Horror: ["haunted", "evil", "ghost"],
  Mystery: ["mystery", "secret", "murder"], Romance: ["love", "heart", "wedding"], "Sci-Fi": ["space", "alien", "galaxy"],
  Thriller: ["killer", "murder", "night"], War: ["war", "soldier"], Biography: ["life", "story"], Family: ["family", "adventure"],
  Musical: ["music", "song"], Sport: ["champion", "match"] };
async function fetchRelated(seed) {
  if (omdbLimitHit) return 0;
  const known = new Set([...catalog.map(c => c.id), ...Object.keys(state.status)]);
  const gs = (seed.genre || "").split(",").map(g => g.trim()).filter(Boolean);
  const terms = [];
  const base = baseName(seed.title);
  if (base.replace(/[^a-z]/gi, "").length >= 5) terms.push(base);
  gs.slice(0, 3).forEach(g => { if (GENRE_SEEDS[g]) terms.push(pick(GENRE_SEEDS[g])); });
  if (isTTH(seed)) terms.push(pick(SEEDS_IN));
  const found = [];
  for (const term of [...new Set(terms)].slice(0, 4)) {
    if (omdbLimitHit) break;
    let d;
    try { d = await omdb({ s: term, page: 1 + Math.floor(Math.random() * 2) }); } catch (e) { continue; }
    if (d.Response !== "True") continue;
    const cands = d.Search.filter(x => (x.Type === "movie" || x.Type === "series") && x.Poster && x.Poster !== "N/A"
      && !known.has(x.imdbID) && !discover.tried.has(x.imdbID)).slice(0, 8);
    cands.forEach(x => discover.tried.add(x.imdbID));
    const details = await Promise.all(cands.map(x => fetchTitle(x.imdbID)));
    for (const it of details) {
      if (!it || known.has(it.id) || !qualifies(it)) continue;
      known.add(it.id);
      found.push(it);
    }
  }
  const sg = new Set(gs);
  const sim = (it) => (it.genre || "").split(",").map(g => g.trim()).filter(g => sg.has(g)).length * 2
    + (it.lang && it.lang === seed.lang ? 1 : 0);
  const p = profile();
  const top = found.filter(it => sim(it) >= 2)
    .map(it => ({ it, s: sim(it) + scoreItem(it, p) * 0.3 }))
    .sort((a, b) => b.s - a.s).slice(0, 8).map(x => x.it);
  top.forEach(it => { catalog.push(it); relatedBoost.add(it.id); });
  return top.length;
}

// ---------- DRAWING ----------
function googleLink(item) {
  return "https://www.google.com/search?q=" +
    encodeURIComponent(`${item.title} ${item.year} ${item.type}`);
}
function posterUrl(item) {
  return item.poster ||
    `https://placehold.co/400x600/171c2b/f1f3fb?text=${encodeURIComponent(item.title)}`;
}
// Rating bubbles (Awful / Meh / Okay / Good / Amazing) = the 1-5 ratings.
const BUB = ["", "\u{1F616}", "\u{1F610}", "\u{1F642}", "\u{1F600}", "\u{1F929}"];
function starsHtml(id, current, mode) {
  let h = `<div class="stars" data-id="${esc(id)}" data-mode="${mode}">`;
  for (let s = 1; s <= 5; s++) h += `<span data-s="${s}" data-e="${BUB[s]}" data-l="${LABELS[s]}" class="b${s}${s === current ? " on" : ""}"></span>`;
  return h + "</div>";
}
const typeLabel = (t) => t === "series" ? "Series" : "Movie";
const emptyBox = (icon, text, extra) =>
  `<div class="empty"><span class="empty-ico">${ic(icon, icon === "loader" ? "spin" : "")}</span>${text}${extra || ""}</div>`;

// A poster tile (click = open the detail pop-up)
function tile(item, p) {
  const st = state.status[item.id], r = state.ratings[item.id];
  let m;
  if (st === "watched") m = `<span class="m rated">★ ${r || "-"}/5 ${esc(LABELS[r] || "")}</span>`;
  else if (st === "notwatched") m = `<span class="m seen">Haven't seen</span>`;
  else if (st === "never") m = `<span class="m seen">Blocked</span>`;
  else m = `<span class="m">${matchPct(item, p)}% Match${st === "later" ? ` <span class="seen">· Later</span>` : ""}</span>`;
  return `<button class="tile" data-open="${esc(item.id)}">
      <div class="poster"><img src="${esc(posterUrl(item))}" alt="${esc(item.title)} poster" loading="lazy">
        <span class="chip type">${typeLabel(item.type)}</span></div>
      <div class="meta"><div class="t" title="${esc(item.title)}">${esc(item.title)}</div>${m}</div>
    </button>`;
}
function detailsHtml(item) {
  return `<p class="genre">${esc(item.genre)}${item.lang ? " • " + esc(item.lang) : ""}</p>
    ${item.plot ? `<p>${esc(item.plot)}</p>` : ""}
    ${item.cast ? `<p><b>Cast:</b> ${esc(item.cast)}</p>` : ""}
    <p><b>Watch on:</b> <span data-ott="${esc(item.id)}">Checking...</span></p>
    <a class="google" href="${googleLink(item)}" target="_blank" rel="noopener">Find on Google${ic("external", "")}</a>`;
}
function sortItems(items, p, byRating) {
  const arr = items.slice();
  if (sortMode === "imdb") return arr.sort((a, b) => (parseFloat(b.rating) || 0) - (parseFloat(a.rating) || 0));
  if (sortMode === "new") return arr.sort((a, b) => startYear(b) - startYear(a));
  if (byRating) return arr.sort((a, b) => (state.ratings[b.id] || 0) - (state.ratings[a.id] || 0));
  return ranked(arr);
}
function frInfo(key) {
  const mem = frMembers[key];
  if (!mem) return null;
  return { key, left: mem.filter(i => !state.status[i.id]).length, total: mem.length };
}

function render() {
  const grid = document.getElementById("grid");
  const isReview = currentTab === "review", isAdd = currentTab === "add";
  document.getElementById("hero").classList.toggle("hidden", isReview);
  document.getElementById("hero-title").textContent = TAB_TITLES[currentTab] || "";
  document.getElementById("tab-info").textContent = TAB_INFO[currentTab] || "";
  document.getElementById("filters").classList.toggle("hidden", isAdd);
  document.getElementById("sort-wrap").classList.toggle("hidden", isReview || isAdd);
  document.getElementById("controls").classList.toggle("hidden", isAdd);
  updateCounts();

  if (isAdd) { renderAdd(grid); return; }

  // ----- KEEP RATING: one title at a time, endless -----
  if (isReview) {
    const all = catalog.filter(passes);
    const list = all.filter(i => !state.status[i.id] && !skipped[i.id]);
    const fs = franchiseStep();                      // liked a franchise? that comes next
    if (list.length <= 5 && !(fs && fs.loading)) refill();   // running low? fetch the next 34 quietly

    let item = list.find(i => i.id === reviewCurrent);
    const pos = win.total + 1;
    const needT = filter !== "series" && win.tth < Math.ceil(NEED_TTH * pos / BATCH);
    if (!item) {
      if (fs && fs.loading) {
        grid.innerHTML = emptyBox("loader", `Loading the ${esc(frLabel(fs.loading))} collection...`);
        return;
      }
      if (!list.length) {
        if (discover.loading) {
          grid.innerHTML = emptyBox("loader", `Finding your next ${BATCH} titles...`);
        } else if (omdbLimitHit) {
          grid.innerHTML = emptyBox("alert", "The free daily OMDb limit has been reached.<br>New titles will load again tomorrow. Meanwhile, check <b>Top Matches</b> or <b>Watch later</b>.");
        } else {
          grid.innerHTML = emptyBox("alert", "Couldn't find more titles right now.<br>Check your connection and try again.",
            `<br><button class="btn primary" id="retry-btn">Try again</button>`);
          document.getElementById("retry-btn").onclick = () => { discover.dry = false; render(); };
        }
        return;
      }
      const prof = profile();
      const histSet = new Set(state.imp.ids);
      const sc = (i) => scoreItem(i, prof) + (state.custom.includes(i.id) ? 1000 : 0) + (histSet.has(i.id) ? 2000 : 0);
      // MINIMUM 10 of every 34 are Hindi / Tamil / Telugu - this beats the franchise rule too
      let tthPick = null;
      if (needT) {
        const t = list.filter(i => isTTH(i) && !(fs && fs.key && franchiseOf(i) === fs.key))
          .map(i => ({ i, s: sc(i) })).sort((a, b) => b.s - a.s);
        if (t.length) tthPick = t[0].i;
      }
      if (tthPick) {
        item = tthPick; currentFrKey = null; sinceFranchise++;
      } else if (list.some(i => histSet.has(i.id))) {
        // WHAT YOU ALREADY WATCHED (imported from your OTT history) comes first
        item = list.filter(i => histSet.has(i.id)).map(i => ({ i, s: sc(i) })).sort((a, b) => b.s - a.s)[0].i;
        currentFrKey = null; sinceFranchise++;
      } else if (fs && fs.item) {
        item = fs.item; currentFrKey = fs.key; sinceFranchise = 0;       // FRANCHISE MODE
      } else {
        // NORMAL MODE: best match for your taste, kept inside the set rules:
        //   17 of 34 after 2015 | 10 of 34 Tamil/Telugu/Hindi | max 3 of 34 before 2000
        let cands = list.map(i => ({ i, s: sc(i) })).sort((a, b) => b.s - a.s);
        if (cands[0].s < 1000) {                     // (titles you added via Search & Add jump the queue)
          if (win.old >= MAX_OLD) {
            const young = cands.filter(x => !isOld(x.i));
            if (young.length) cands = young;
          }
          const needR = win.recent < Math.ceil(NEED_RECENT * pos / BATCH);
          cands = cands.map(x => ({ i: x.i, s: x.s + (needR && isRecent(x.i) ? 100 : 0) }))
                       .sort((a, b) => b.s - a.s);
        }
        item = cands[0].i; currentFrKey = null; sinceFranchise++;
      }
      win.total++;
      if (isRecent(item)) win.recent++;
      if (isTTH(item)) win.tth++;
      if (isOld(item)) win.old++;
      if (win.total >= BATCH) win = { total: 0, recent: 0, tth: 0, old: 0 };
      reviewCurrent = item.id;
      // need a Hindi/Tamil/Telugu title but none is left in the queue: fetch more
      if (needT && !tthPick && !list.some(isTTH)) refill();
    }
    if (list.length > batchTotal) batchTotal = list.length;
    if (pending.id !== item.id) pending = { id: item.id, stars: 0 };
    const frNow = currentFrKey ? frInfo(currentFrKey) : null;
    const reviewedTotal = Object.keys(state.status).length;
    const pct = frNow ? Math.round((frNow.total - frNow.left) / frNow.total * 100)
                      : Math.round((batchTotal - list.length) / Math.max(batchTotal, 1) * 100);
    const leftTxt = frNow ? `<span>${frNow.left} left in this collection</span>`
                          : `<span>${reviewedTotal} reviewed in total</span><span>${list.length} left in this set</span>`;
    const skipHint = frNow ? (frSkips.key === frNow.key && frSkips.n >= 1
      ? `Skip ${SKIPS_TO_LEAVE - frSkips.n} more in a row to leave this collection.`
      : `Skip ${SKIPS_TO_LEAVE} in a row to leave this collection.`) : "";
    grid.innerHTML = `
      <div class="progress">
        <div class="progress-text">${leftTxt}</div>
        <div class="bar"><i style="width:${pct}%"></i></div>
      </div>
      ${state.imp.ids.includes(item.id) ? `<div class="frchip">${ic("tv")}From your watch history</div>` : ""}
      ${frNow ? `<div class="frchip">${ic("film")}${esc(frLabel(frNow.key))} collection</div>` : ""}
      <div class="rv">
        <div class="rv-card">
          <img src="${esc(posterUrl(item))}" alt="${esc(item.title)} poster">
          <div class="ov"><h2>${esc(item.title)}</h2><p>${esc(item.year)} • ${typeLabel(item.type)} • ★ ${esc(item.rating)}</p></div>
        </div>
        <div class="rv-panel">
          <div class="box rate-box">
            <p class="rv-q">Seen it? How was it?</p>
            ${starsHtml(item.id, pending.stars, "pending")}
            <span class="rate-text" id="rate-text">${LABELS[pending.stars] || ""}</span>
            <button class="btn green big" data-act="watched">${ic("check")}Watched</button>
            <div class="btn-row">
              <button class="btn red" data-act="notwatched">${ic("x")}Haven't Seen</button>
              <button class="btn ghost" data-act="later">${ic("bookmark")}Watch later</button>
            </div>
            <div class="btn-row">
              <button class="btn ghost" data-act="skip">Skip</button>
              <button class="btn ghost" data-act="undo" ${lastAction ? "" : "disabled"}>${ic("undo")}Undo</button>
            </div>
            <button class="btn ghost danger" data-act="never">${ic("x")}Never show this again</button>
            <p class="hint">Your rating is saved only when you press Watched.${skipHint ? "<br>" + skipHint : ""}</p>
          </div>
          <div class="box details">${detailsHtml(item)}</div>
        </div>
      </div>`;
    wire(item);
    fillOtt();
    return;
  }

  // ----- LISTS (poster grids) -----
  const p = profile();
  let items = [], empty = emptyBox("film", "Nothing here yet."), byRating = false;
  if (currentTab === "watched") {
    items = catalog.filter(i => passes(i) && state.status[i.id] === "watched");
    empty = emptyBox("film", "You haven't rated anything yet.<br>Tap <b>Keep Rating</b> to start.");
    byRating = true;
  }
  if (currentTab === "notwatched") {
    items = catalog.filter(i => passes(i) && state.status[i.id] === "notwatched");
    empty = emptyBox("x", "Nothing here yet.<br>Titles you mark <b>Haven't Seen</b> show up here.");
  }
  if (currentTab === "recs-new") {
    items = catalog.filter(i => passes(i) && !state.status[i.id]);
    empty = emptyBox("sparkles", "No new titles right now.<br>Tap <b>Keep Rating</b> to load a fresh set.");
  }
  if (currentTab === "never") {
    items = catalog.filter(i => passes(i) && state.status[i.id] === "never");
    empty = emptyBox("x", "Nothing blocked.<br>Use <b>Never show this again</b> on any title to remove it forever.");
  }
  if (currentTab === "hist") {
    const hs = new Set(state.imp.ids);
    items = catalog.filter(i => passes(i) && hs.has(i.id) && !state.status[i.id]);
    empty = emptyBox("tv", "Nothing waiting to be rated.<br>Press <b>Import watch history</b> in the sidebar to add titles you watched.");
  }
  if (currentTab === "recs-list") {
    items = catalog.filter(i => passes(i) && state.status[i.id] === "later");
    empty = emptyBox("bookmark", "Your Watch later list is empty.<br>Press <b>Watch later</b> on any title in Keep Rating or in a title's pop-up.");
  }
  if (!items.length) { grid.innerHTML = empty; return; }

  const hasTaste = Object.keys(state.ratings).length > 0;
  const note = (!hasTaste && (currentTab === "recs-new" || currentTab === "recs-list"))
    ? `<div class="notice">${ic("bulb")}<span>Rate a few titles so the match % fits your taste. Right now it leans on IMDb ratings.</span></div>` : "";
  const sorted = sortItems(items, p, byRating);
  const visible = sorted.slice(0, shown);
  grid.innerHTML = note + `<div class="grid">${visible.map(i => tile(i, p)).join("")}</div>` +
    (sorted.length > shown
      ? `<div class="more"><button class="btn ghost" id="more-btn">Show more (${sorted.length - shown} left)</button></div>` : "");
  const more = document.getElementById("more-btn");
  if (more) more.onclick = () => { shown += PAGE; render(); };
  wireTiles(grid);
}
function wireTiles(root) {
  root.querySelectorAll("[data-open]").forEach(b => {
    b.onclick = () => {
      const it = catalog.find(c => c.id === b.dataset.open);
      if (it) openDetail(it);
    };
  });
}

// ---------- RATING BUBBLES ----------
function wireStars(root) {
  root.querySelectorAll(".stars").forEach(row => {
    const spans = [...row.querySelectorAll("span")];
    const mode = row.dataset.mode;
    const paint = (n, cls) => spans.forEach((sp, idx) => sp.classList.toggle(cls, idx === n - 1));
    const txt = () => row.parentElement.querySelector(".rate-text");
    spans.forEach(sp => {
      const n = parseInt(sp.dataset.s, 10);
      sp.onmouseenter = () => paint(n, "hov");
      sp.onclick = () => {
        if (mode === "pending") {
          pending.stars = n;                 // only remembered on screen - NOTHING is saved yet
          paint(n, "on");
          if (txt()) txt().textContent = LABELS[n];
          if (TAP_TO_SAVE) markWatched(row.dataset.id, n);
        } else if (mode === "list") {
          listPending[row.dataset.id] = n;
          paint(n, "on");
          if (txt()) txt().textContent = LABELS[n];
        } else if (mode === "modal") {
          modal.stars = n;
          paint(n, "on");
          if (txt()) txt().textContent = LABELS[n];
        } else {
          changeRatingQuiet(row.dataset.id, n);
        }
      };
    });
    row.onmouseleave = () => paint(0, "hov");
  });
}
async function changeRatingQuiet(id, stars) {
  state.ratings[id] = stars;
  await saveState();
  toast(`Rating updated: ${LABELS[stars]}`);
  render();
}
const shakeRow = (root) => {
  const row = root.querySelector(".stars");
  if (row) { row.classList.remove("shake"); void row.offsetWidth; row.classList.add("shake"); }
};

// ---------- BUTTONS ON THE REVIEW CARD ----------
function wire(item) {
  wireStars(document.getElementById("grid"));
  if (!item) return;
  document.querySelectorAll("[data-act]").forEach(b => {
    b.onclick = () => {
      const act = b.dataset.act;
      if (act === "watched") {
        if (!pending.stars) {                         // a rating is compulsory for Watched
          shakeRow(document.getElementById("grid"));
          toast("Pick a rating first - how was it?");
          return;
        }
        b.disabled = true;
        markWatched(item.id, pending.stars);
      } else if (act === "notwatched") {
        b.disabled = true; markNotWatched(item.id);
      } else if (act === "later") {
        b.disabled = true; markLater(item.id);
      } else if (act === "never") {
        b.disabled = true; markNever(item.id);
      } else if (act === "undo") {
        undoLast();
      } else {
        skip(item.id);
      }
    };
  });
}

// ---------- DETAIL POP-UP (rate any title right here) ----------
function openDetail(item) {
  modal = { item, stars: state.status[item.id] === "watched" ? (state.ratings[item.id] || 0) : 0 };
  drawModal();
}
function closeModal() {
  modal = null;
  const m = document.getElementById("modal");
  m.classList.add("hidden");
  m.innerHTML = "";
}
function drawModal() {
  if (!modal) return;
  const it = modal.item, st = state.status[it.id];
  const m = document.getElementById("modal");
  m.classList.remove("hidden");
  m.innerHTML = `
    <div class="modal-back" data-close></div>
    <div class="modal-box" role="dialog" aria-label="${esc(it.title)}">
      <button class="modal-x" data-close aria-label="Close">&times;</button>
      <div class="modal-poster"><img src="${esc(posterUrl(it))}" alt="${esc(it.title)} poster"></div>
      <div class="modal-body">
        <h2>${esc(it.title)} <small>(${esc(it.year)})</small></h2>
        <div class="facts"><span class="fact gold">★ ${esc(it.rating)}</span><span class="fact">${typeLabel(it.type)}</span>
          ${st === "watched" ? `<span class="fact">You: ${esc(LABELS[state.ratings[it.id]] || "")}</span>` : ""}
          ${st === "later" ? `<span class="fact">In Watch later</span>` : ""}
          ${st === "notwatched" ? `<span class="fact">Haven't seen</span>` : ""}
          ${st === "never" ? `<span class="fact">Blocked: never shown</span>` : ""}</div>
        <div class="details">${detailsHtml(it)}</div>
        <div class="box rate-box">
          <span class="rate-label">${st === "watched" ? "Change your rating, then press Watched" : "Seen it? Rate it, then press Watched"}</span>
          ${starsHtml(it.id, modal.stars, "modal")}
          <span class="rate-text">${LABELS[modal.stars] || ""}</span>
          <button class="btn green big" data-m="watched">${ic("check")}Watched</button>
          <div class="btn-row">
            <button class="btn red" data-m="notwatched">${ic("x")}Haven't Seen</button>
            <button class="btn ghost" data-m="later">${ic("bookmark")}Watch later</button>
          </div>
          <div class="btn-row">
            ${st ? `<button class="btn ghost" data-m="back">${ic("undo")}${st === "never" ? "Unblock (move back to Review)" : "Move back to Review"}</button>`
                 : `<button class="btn ghost" data-m="queue">${ic("plus")}Add to Review queue</button>`}
          </div>
          ${st === "never" ? "" : `<button class="btn ghost danger" data-m="never">${ic("x")}Never show this again</button>`}
        </div>
      </div>
    </div>`;
  m.querySelectorAll("[data-close]").forEach(b => { b.onclick = closeModal; });
  wireStars(m);
  m.querySelectorAll("[data-m]").forEach(b => {
    b.onclick = async () => {
      const act = b.dataset.m, it2 = modal.item;
      if (act === "watched") {
        if (!modal.stars) { shakeRow(m); toast("Pick a rating first - how was it?"); return; }
        ensureCatalog(it2);
        const n = modal.stars;
        closeModal();
        markWatched(it2.id, n, true, true);
      } else if (act === "notwatched") {
        ensureCatalog(it2); closeModal(); markNotWatched(it2.id, true);
      } else if (act === "later") {
        ensureCatalog(it2); closeModal(); markLater(it2.id, true);
      } else if (act === "never") {
        ensureCatalog(it2); closeModal(); markNever(it2.id, true);
      } else if (act === "back") {
        closeModal(); moveBack(it2.id);
      } else if (act === "queue") {
        if (!state.custom.includes(it2.id)) state.custom.push(it2.id);
        ensureCatalog(it2);
        b.disabled = true;
        await saveState();
        toast("Added to the front of your Review queue");
        closeModal();
        render();
      }
    };
  });
  fillOtt();      // streaming info is looked up only when you open a title (saves Watchmode credits)
}

// ---------- SEARCH (top bar) ----------
function renderAdd(grid) {
  grid.innerHTML = `<div id="search-results">${emptyBox("search", "Type a movie or series name in the search bar at the top and press Enter.")}</div>`;
}
async function doSearch(q) {
  const out = document.getElementById("search-results");
  if (!out || !q) return;
  out.innerHTML = emptyBox("loader", "Searching...");
  try {
    const d = await omdb({ s: q });
    if (d.Response !== "True" && omdbLimitHit) { searchSaved(q, out); return; }
    if (d.Response !== "True") { out.innerHTML = emptyBox("search", `No results (${esc(d.Error || "try another name")}).`); return; }
    const hits = d.Search.filter(x => x.Type === "movie" || x.Type === "series");
    const p = profile();
    out.innerHTML = `<div class="grid">` + hits.map(h => {
      const st = state.status[h.imdbID];
      const poster = h.Poster && h.Poster !== "N/A" ? h.Poster
        : `https://placehold.co/400x600/171c2b/f1f3fb?text=${encodeURIComponent(h.Title)}`;
      const tag = st === "watched" ? `<span class="m rated">★ ${state.ratings[h.imdbID] || "-"}/5 Rated</span>`
        : st === "later" ? `<span class="m seen">In Watch later</span>`
        : st === "notwatched" ? `<span class="m seen">Haven't seen</span>`
        : st === "never" ? `<span class="m seen">Blocked</span>`
        : `<span class="m">Tap to rate</span>`;
      return `<button class="tile" data-search="${esc(h.imdbID)}">
        <div class="poster"><img src="${esc(poster)}" alt="" loading="lazy"><span class="chip type">${typeLabel(h.Type)}</span></div>
        <div class="meta"><div class="t" title="${esc(h.Title)}">${esc(h.Title)}</div>
          <div class="seen" style="font-size:12px">${esc(h.Year)}</div>${tag}</div></button>`;
    }).join("") + `</div>`;
    out.querySelectorAll("[data-search]").forEach(b => {
      b.onclick = async () => {
        const id = b.dataset.search;
        const item = catalog.find(c => c.id === id) || await fetchTitle(id);
        if (!item) { toast("Could not load that title - try again"); return; }
        openDetail(item);
      };
    });
  } catch (e) {
    searchSaved(q, out);
  }
}
setActiveTab("review");

// When OMDb can't answer (daily limit or no internet): search what's already in your account
function searchSaved(q, out) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (t) => words.every(w => String(t || "").toLowerCase().includes(w));
  const names = { watched: "Watch History", later: "Watch later", notwatched: "Haven't Seen", never: "Blocked" };
  const found = [...new Set([...Object.keys(state.status), ...state.imp.ids])].map(id => {
    const item = catalog.find(c => c.id === id) || state.meta[id] || state.imp.meta[id] || readCache(id);
    const where = names[state.status[id]] || (state.imp.ids.includes(id) ? "My History" : "");
    return item && where && hit(item.title) ? { item, where } : null;
  }).filter(Boolean);
  const unmatched = state.imp.queue.filter(e => hit(e.n));
  const note = `<p class="tab-info">Online search isn't available (daily limit or no internet), so these are matches from your saved lists.</p>`;
  if (!found.length && !unmatched.length) { out.innerHTML = note + emptyBox("search", "Nothing in your saved lists matches."); return; }
  out.innerHTML = note + `<div class="grid">` + found.map(({ item, where }) => {
    const poster = item.poster && item.poster !== "N/A" ? item.poster
      : `https://placehold.co/400x600/171c2b/f1f3fb?text=${encodeURIComponent(item.title)}`;
    return `<button class="tile" data-saved="${esc(item.id)}">
      <div class="poster"><img src="${esc(poster)}" alt="" loading="lazy"><span class="chip type">${typeLabel(item.type)}</span></div>
      <div class="meta"><div class="t" title="${esc(item.title)}">${esc(item.title)}</div>
        <div class="seen" style="font-size:12px">${esc(item.year)}</div><span class="m seen">${where}</span></div></button>`;
  }).join("") + `</div>` + (unmatched.length
    ? `<p class="tab-info">Also in My History (not matched yet): ${unmatched.map(e => esc(e.n)).join(", ")}</p>` : "");
  out.querySelectorAll("[data-saved]").forEach(b => {
    b.onclick = () => openDetail(found.find(f => f.item.id === b.dataset.saved).item);
  });
}

// ---------- IMPORT WHAT YOU WATCHED (Netflix file or pasted titles) ----------
function csvRows(text) {
  const rows = []; let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
const SEASONISH = /^(season|series|part|volume|vol\.?|chapter|book|limited series|miniseries|collection)\b/i;
const EP_TAIL = /[\s:\-\u2013|,]+(?:s\d{1,2}\s*[:.\-]?\s*e\d{1,3}|season\s*\d+.*|episode\s*\d+.*|ep\.?\s*\d+.*)\s*$/i;
// "Dark: Season 1: Secrets" -> series "Dark";  "Kantara (2022)" -> movie-or-series "Kantara", year 2022
function classifyTitle(raw) {
  let s = String(raw || "").replace(/\s+/g, " ").trim();
  if (!s || s.length > 140) return null;
  if (/^[\d\/\-.:, ]+$/.test(s)) return null;                         // a date or number on its own
  if (/^(continue watching|watch history|resume|watched|today|yesterday|earlier|history)\b/i.test(s) && s.length < 25) return null;
  let year = null, type = null;
  const ym = /\((\d{4})\)\s*$/.exec(s);
  if (ym) { year = ym[1]; s = s.replace(ym[0], "").trim(); }
  const parts = s.split(":").map(x => x.trim());
  if (parts.length >= 2 && SEASONISH.test(parts[1])) { s = parts[0]; type = "series"; }
  else { const m = EP_TAIL.exec(s); if (m) { s = s.slice(0, m.index).trim(); type = "series"; } }
  s = s.replace(/^[\s\-\u2022*\d.]+(?=[A-Za-z])/, m => /^\d/.test(m.trim()) ? m : "").replace(/[\s\-\u2013|:]+$/, "").trim();
  if (s.length < 2) return null;
  return { n: s, y: year, t: type };
}
function parseImport(text) {
  let raws = [];
  const first = (text.split(/\r?\n/)[0] || "").toLowerCase();
  if (/(^|,)\s*"?title"?\s*(,|$)/.test(first) && first.includes(",")) {      // Netflix "Title,Date" file
    const rows = csvRows(text), ti = rows[0].map(x => x.trim().toLowerCase()).indexOf("title");
    raws = rows.slice(1).map(r => r[ti >= 0 ? ti : 0]);
  } else {
    raws = text.split(/\r?\n/).map(l => l.split("\t")[0]);
  }
  const map = new Map();
  raws.forEach(r => {
    const c = classifyTitle(r);
    if (!c) return;
    const k = norm(c.n) + "|" + (c.y || "");
    const e = map.get(k);
    if (e) { e.c++; if (c.t) e.t = c.t; } else map.set(k, { n: c.n, y: c.y, t: c.t, c: 1 });
  });
  return [...map.values()];
}
async function importLookup(e) {
  const ck = "imp_" + norm(e.n) + "_" + (e.y || "") + "_" + (e.t || "");
  let cached = null;
  try { cached = localStorage.getItem(ck); } catch (x) { /* ignore */ }
  if (cached === "-") return null;
  if (cached) { const it = await fetchTitle(cached); if (it) return it; }
  let it = null;
  try {
    const prm = { t: e.n };
    if (e.y) prm.y = e.y;
    if (e.t) prm.type = e.t;
    const d = await omdb(prm);
    if (d.Response === "True" && d.Type !== "episode") {
      const a = norm(e.n), b = norm(d.Title);
      if (a === b || a.includes(b) || b.includes(a)) { it = shape(d); writeCache(it.id, it); }
    }
    if (!it && !omdbLimitHit) {
      const sp = { s: e.n };
      if (e.t) sp.type = e.t;
      const sd = await omdb(sp);
      if (sd.Response === "True") {
        const h = sd.Search.find(x => (x.Type === "movie" || x.Type === "series") && norm(x.Title) === norm(e.n));
        if (h) it = await fetchTitle(h.imdbID);
      }
    }
  } catch (x) { /* ignore */ }
  if (!omdbLimitHit) { try { localStorage.setItem(ck, it ? it.id : "-"); } catch (x) { /* ignore */ } }
  return it;
}
const importMissed = [];
async function runImport(onProgress) {
  const q = state.imp.queue, LIMIT = 150;
  let processed = 0, matched = 0, already = 0, batches = 0;
  while (q.length && processed < LIMIT && !omdbLimitHit) {
    const batch = q.splice(0, 5);
    const res = await Promise.all(batch.map(importLookup));
    batch.forEach((e, i) => {
      const it = res[i];
      if (it) {
        if (state.status[it.id]) already++;
        else if (!state.imp.ids.includes(it.id)) { state.imp.ids.push(it.id); state.imp.meta[it.id] = compact(it); ensureCatalog(it); matched++; }
      } else if (omdbLimitHit) q.unshift(e);
      else importMissed.push(e.n);
    });
    processed += batch.length;
    if (++batches % 4 === 0) await saveState();
    if (onProgress) onProgress({ processed, matched, already, left: q.length });
  }
  await saveState();
  return { processed, matched, already, left: q.length };
}
function openImport() {
  modal = null;
  const m = document.getElementById("modal");
  m.classList.remove("hidden");
  const left = state.imp.queue.length;
  m.innerHTML = `
    <div class="modal-back" data-close></div>
    <div class="modal-box imp" role="dialog" aria-label="Import watch history">
      <button class="modal-x" data-close aria-label="Close">&times;</button>
      <div class="modal-body">
        <h2>Import what you watched</h2>
        <p class="tab-info">CineMatch can't log in to Netflix, Prime and the others, so you bring the list to it. Imported titles come <b>first</b> in Keep Rating and appear under <b>My History</b>. Nothing is saved as watched until you rate it and press Watched.</p>
        <div class="box">
          <b>Step 1: get your list from your OTT app</b>
          <details open><summary>Netflix (a real download)</summary><ol>
            <li>On a computer, open netflix.com and sign in.</li><li>Click your profile picture, then <b>Account</b>.</li>
            <li>Under <b>Profile &amp; Parental Controls</b> click your profile name.</li><li>Click <b>Viewing activity</b>.</li>
            <li>Scroll to the very bottom and click <b>Download all</b>. A file called NetflixViewingHistory.csv is saved.</li>
            <li>Repeat for each profile you want to include.</li></ol></details>
          <details><summary>Amazon Prime Video (copy and paste)</summary><ol>
            <li>On a computer, open amazon.in and sign in.</li><li>Click the <b>Prime Video</b> tab at the top.</li>
            <li>Click the gear icon (top right), then <b>Settings</b>. Enter your password if asked.</li>
            <li>Click the <b>Watch history</b> tab.</li>
            <li>Select the whole list with the mouse (or press Ctrl+A), press Ctrl+C, then paste it in the box below. It can be messy: CineMatch cleans it.</li>
            <li>The Prime Video <i>app</i> does not show watch history, so use the website.</li></ol></details>
          <details><summary>JioHotstar, ZEE5, SonyLIV, Aha, Sun NXT, MX Player, others</summary><ol>
            <li>These apps do not offer a download or a full history page. The only list they show is <b>Continue Watching</b> (and your Watchlist).</li>
            <li>Open the app or website, copy those titles by typing them, one per line, in the box below.</li>
            <li>Tip: also type the movies and series you remember watching on them. Spelling does not need to be perfect.</li></ol></details>
          <details><summary>Anything else (a list from memory)</summary><ol>
            <li>Type one title per line. Add the year in brackets to be exact, for example: Kantara (2022)</li>
            <li>Episode lines such as "Money Heist S2 E4" are merged into the series automatically.</li></ol></details>
        </div>
        <div class="box">
          <b>Step 2: add it here</b>
          <p class="hint" style="text-align:left">Choose the Netflix file:</p>
          <input type="file" id="imp-file" accept=".csv,.txt,text/csv,text/plain">
          <p class="hint" style="text-align:left">...or paste titles, one per line:</p>
          <textarea id="imp-text" rows="6" placeholder="Kantara (2022)&#10;Money Heist&#10;Dark"></textarea>
          <button class="btn primary big" id="imp-go">${left ? `Continue finding titles (${left} left)` : "Find my titles"}</button>
          <div id="imp-status" class="hint" style="text-align:left"></div>
        </div>
      </div>
    </div>`;
  m.querySelectorAll("[data-close]").forEach(b => { b.onclick = closeModal; });
  const st = document.getElementById("imp-status"), go = document.getElementById("imp-go");
  go.onclick = async () => {
    go.disabled = true;
    let text = document.getElementById("imp-text").value;
    const f = document.getElementById("imp-file").files[0];
    if (f) { try { text += "\n" + await f.text(); } catch (e) { /* ignore */ } }
    const found = parseImport(text);
    const have = new Set(state.imp.queue.map(e => norm(e.n) + "|" + (e.y || "")));
    found.forEach(e => { if (!have.has(norm(e.n) + "|" + (e.y || ""))) state.imp.queue.push(e); });
    if (!state.imp.queue.length) { st.textContent = "I could not find any titles. Add a Netflix file or paste some titles."; go.disabled = false; return; }
    if (omdbLimitHit) { await saveState(); st.textContent = `Saved ${state.imp.queue.length} titles. OMDb's daily limit is used up, so press this button again tomorrow.`; go.disabled = false; return; }
    importMissed.length = 0;
    st.textContent = `Found ${state.imp.queue.length} titles in your list. Matching them (this takes a minute)...`;
    const r = await runImport(p => { st.textContent = `Matching... ${p.processed} done, ${p.matched} added, ${p.left} to go`; });
    render();
    let msg = `Done: ${r.matched} titles added to My History and Keep Rating.`;
    if (r.already) msg += ` ${r.already} were already rated.`;
    if (importMissed.length) msg += ` Not found (${importMissed.length}): ${importMissed.slice(0, 12).join(", ")}${importMissed.length > 12 ? "..." : ""}`;
    if (r.left) msg += ` ${r.left} more are waiting: press the button again to continue (OMDb allows about 1000 lookups a day).`;
    st.textContent = msg;
    go.textContent = r.left ? `Continue finding titles (${r.left} left)` : "Find my titles";
    go.disabled = false;
  };
}
document.getElementById("import-btn").onclick = openImport;

// ---------- BACK BUTTON + LOGO = HOME (Keep Rating) ----------
const popupOpen = () => !document.getElementById("modal").classList.contains("hidden");
const depthNow = () => (history.state && history.state.d) || 0;
const depthWanted = () => (currentTab !== "review" ? 1 : 0) + (popupOpen() ? 1 : 0);
let rewinding = false;

// Keep one history step for "not on home" and one for "pop-up open", so Back has something to undo
function syncBack() {
  if (rewinding) return;
  const want = depthWanted(), have = depthNow();
  for (let d = have + 1; d <= want; d++) history.pushState({ d }, "");
  if (want < have) { rewinding = true; history.go(want - have); }
}
function goHome() {
  closeModal();
  document.getElementById("top-search").value = "";
  if (currentTab !== "review") document.querySelector('.tab[data-tab="review"]').click();
  window.scrollTo(0, 0);
}
window.addEventListener("popstate", () => {
  if (rewinding) { rewinding = false; syncBack(); return; }
  if (popupOpen()) closeModal(); else goHome();
});
["click", "submit", "keydown"].forEach(t => document.addEventListener(t, () => setTimeout(syncBack)));

const homeLogo = document.querySelector(".topbar .logo");
homeLogo.style.cursor = "pointer";
homeLogo.onclick = goHome;
