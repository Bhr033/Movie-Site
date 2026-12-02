// app.js - CineMatch (Firebase sign-in + cloud saving + OMDb data)
// Settings and keys live in config.js (do not put keys in this file).
firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();

let user = null;
// status: { imdbID: "watched" | "notwatched" }   ratings: { imdbID: 1-5 }
let state = { status: {}, ratings: {}, custom: [] };
let catalog = [];
let currentTab = "review";
let filter = "all";
let skipped = {};          // skipped only for this visit
let pending = { id: null, stars: 0 };   // star choice on the Review card, NOT saved until "Watched"

const LABELS = ["", "Disliked it", "It was okay", "Liked it", "Really liked it", "Loved it!"];
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g,
  c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- small helpers ----------
let toastTimer;
function toast(text) {
  const t = document.getElementById("toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2400);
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
    document.getElementById("grid").innerHTML = `<div class="empty"><span class="big-emoji">🍿</span>Loading your movies...</div>`;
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

// ---------- OMDb (poster, genre, plot, cast) ----------
function readCache(id) {
  try { return JSON.parse(localStorage.getItem("omdb_" + id)); } catch (e) { return null; }
}
function writeCache(id, obj) {
  try { localStorage.setItem("omdb_" + id, JSON.stringify(obj)); } catch (e) { /* ignore */ }
}
function shape(d) {
  return {
    id: d.imdbID,
    title: d.Title,
    year: d.Year,
    type: d.Type === "series" ? "series" : "movie",
    genre: d.Genre && d.Genre !== "N/A" ? d.Genre : "",
    plot: d.Plot && d.Plot !== "N/A" ? d.Plot : "",
    cast: d.Actors && d.Actors !== "N/A" ? d.Actors : "",
    rating: d.imdbRating && d.imdbRating !== "N/A" ? d.imdbRating : "N/A",
    lang: d.Language ? d.Language.split(",")[0].trim() : "",
    poster: d.Poster && d.Poster !== "N/A" ? d.Poster : ""
  };
}
async function fetchTitle(id) {
  const cached = readCache(id);
  if (cached) return cached;
  try {
    const r = await fetch(`https://www.omdbapi.com/?i=${encodeURIComponent(id)}&plot=short&apikey=${OMDB_KEY}`);
    const d = await r.json();
    if (d.Response !== "True") return null;
    const item = shape(d);
    writeCache(id, item);
    return item;
  } catch (e) { return null; }
}
async function loadCatalog() {
  const ids = [...new Set([...TITLES, ...(state.custom || [])])];
  const results = await Promise.all(ids.map(fetchTitle));
  catalog = results.filter(Boolean);
}

// ---------- WATCHMODE (which OTT app) ----------
const ottCache = {};
async function getOtt(item) {
  if (ottCache[item.id] !== undefined) return ottCache[item.id];
  if (!WATCHMODE_KEY || WATCHMODE_KEY.startsWith("PASTE")) {
    return (ottCache[item.id] = "OTT info unavailable");
  }
  try {
    const s = await fetch(`https://api.watchmode.com/v1/search/?apiKey=${WATCHMODE_KEY}&search_field=imdb_id&search_value=${item.id}`);
    const sd = await s.json();
    const wm = sd.title_results && sd.title_results[0] && sd.title_results[0].id;
    if (!wm) return (ottCache[item.id] = "Not listed");
    const r = await fetch(`https://api.watchmode.com/v1/title/${wm}/sources/?apiKey=${WATCHMODE_KEY}&regions=IN`);
    const list = await r.json();
    const names = [...new Set((Array.isArray(list) ? list : [])
      .filter(x => x.type === "sub" || x.type === "free")
      .map(x => x.name))];
    return (ottCache[item.id] = names.length ? names.join(", ") : "No OTT found in India");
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
    document.querySelectorAll(".tab").forEach(b => b.classList.toggle("active", b === btn));
    render();
  };
});
document.querySelectorAll(".seg").forEach(btn => {
  btn.onclick = () => {
    filter = btn.dataset.filter;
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
async function markWatched(id, stars) {
  state.status[id] = "watched";
  state.ratings[id] = stars;
  pending = { id: null, stars: 0 };
  await saveState();
  toast(`✅ Saved: ${stars} star${stars > 1 ? "s" : ""} - ${LABELS[stars]}`);
  render();
}
// "Not Watched" saves only the status. Any star choice is thrown away.
async function markNotWatched(id) {
  state.status[id] = "notwatched";
  delete state.ratings[id];
  pending = { id: null, stars: 0 };
  await saveState();
  toast("🚫 Added to your Not Watched list");
  render();
}
// Skip saves nothing at all.
function skip(id) {
  skipped[id] = true;
  pending = { id: null, stars: 0 };
  render();
}
// Change the rating of something already in the Watched list.
async function changeRating(id, stars) {
  state.ratings[id] = stars;
  await saveState();
  toast(`⭐ Rating updated to ${stars}`);
  render();
}
async function moveBack(id) {
  delete state.status[id];
  delete state.ratings[id];
  delete skipped[id];
  await saveState();
  toast("↩ Moved back to Review");
  render();
}

// ---------- RECOMMENDATION ENGINE ----------
// Your star ratings are the taste signal:
//   5 stars = strong match (+2.5), 4 = +1.5, 3 = +0.5, 2 = -0.5, 1 = -1.5.
// Every genre / language / type you watched collects those points,
// then each unseen title is scored against that profile.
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
  item.genre.split(",").map(g => g.trim()).filter(Boolean).forEach(g => s += (p.genre[g] || 0));
  s += (p.lang[item.lang] || 0) * 0.7;
  s += (p.type[item.type] || 0) * 0.3;
  const imdb = parseFloat(item.rating);
  if (!isNaN(imdb)) s += imdb / 10;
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
    `https://placehold.co/400x600/161c42/eef0ff?text=${encodeURIComponent(item.title)}`;
}
function starsHtml(id, current, mode) {
  let h = `<div class="stars" data-id="${esc(id)}" data-mode="${mode}">`;
  for (let s = 1; s <= 5; s++) h += `<span data-s="${s}" class="${s <= current ? "on" : ""}">★</span>`;
  return h + "</div>";
}
// One card layout used everywhere, so alignment is identical on every page.
function card(item, actionsHtml, opts) {
  opts = opts || {};
  const cls = opts.review ? "card review" : "card";
  const clamp = (c) => (opts.review ? "" : " " + c);
  return `
    <article class="${cls}">
      <div class="poster">
        <img src="${esc(posterUrl(item))}" alt="${esc(item.title)} poster" loading="lazy">
        <span class="chip type">${item.type === "series" ? "📺 Series" : "🎞️ Movie"}</span>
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
          <a class="google" href="${googleLink(item)}" target="_blank" rel="noopener">🔍 Search on Google</a>
        </div>
      </div>
    </article>`;
}
const emptyBox = (emoji, text) => `<div class="empty"><span class="big-emoji">${emoji}</span>${text}</div>`;

function render() {
  const grid = document.getElementById("grid");
  document.getElementById("filters").classList.toggle("hidden", currentTab === "add");
  updateCounts();

  if (currentTab === "add") { renderAdd(grid); return; }

  // ----- REVIEW: one title at a time -----
  if (currentTab === "review") {
    const all = catalog.filter(passes);
    const list = all.filter(i => !state.status[i.id] && !skipped[i.id]);
    if (!list.length) {
      grid.innerHTML = emptyBox("🎉", "Nothing left to review here.<br>Check the <b>For You</b> tabs, or add more titles in <b>Search &amp; Add</b>.");
      return;
    }
    const item = list[0];
    if (pending.id !== item.id) pending = { id: item.id, stars: 0 };
    const done = all.length - list.length;
    grid.innerHTML = `
      <div class="progress">
        <div class="progress-text"><span>${done} of ${all.length} reviewed</span><span>${list.length} to go</span></div>
        <div class="bar"><i style="width:${all.length ? Math.round(done / all.length * 100) : 0}%"></i></div>
      </div>
      ${card(item, `
        <div class="rate-box">
          <span class="rate-label">Have you watched it? Rate it first (required for Watched):</span>
          ${starsHtml(item.id, pending.stars, "pending")}
          <span class="rate-text" id="rate-text">${LABELS[pending.stars] || ""}</span>
        </div>
        <div class="btn-row">
          <button class="btn green" data-act="watched">✓ Watched</button>
          <button class="btn red" data-act="notwatched">✗ Not Watched</button>
          <button class="btn ghost" data-act="skip">Skip</button>
        </div>
        <p class="hint">Stars are saved only when you press Watched.</p>`, { review: true })}`;
    wire(item);
    fillOtt();
    return;
  }

  // ----- LISTS -----
  let items = [];
  let empty = emptyBox("🍿", "Nothing here yet.");
  let kind = "";

  if (currentTab === "watched") {
    items = catalog.filter(i => passes(i) && state.status[i.id] === "watched");
    empty = emptyBox("🎬", "You haven't marked anything as Watched yet.<br>Head to <b>Review</b> to start.");
    kind = "watched";
  }
  if (currentTab === "notwatched") {
    items = catalog.filter(i => passes(i) && state.status[i.id] === "notwatched");
    empty = emptyBox("🚫", "Your Not Watched list is empty.<br>Titles you mark as Not Watched show up here.");
    kind = "notwatched";
  }
  if (currentTab === "recs-new") {
    items = ranked(catalog.filter(i => passes(i) && !state.status[i.id]));
    empty = emptyBox("🎉", "No unseen titles left.");
    kind = "recs";
  }
  if (currentTab === "recs-list") {
    items = ranked(catalog.filter(i => passes(i) && state.status[i.id] === "notwatched"));
    empty = emptyBox("🔖", "Mark some titles as Not Watched first.<br>They will be ranked here by your taste.");
    kind = "recs";
  }

  if (!items.length) { grid.innerHTML = empty; return; }

  const hasTaste = Object.keys(state.ratings).length > 0;
  const note = (kind === "recs" && !hasTaste)
    ? `<div class="notice">💡 Rate a few titles (Watched + stars) so these picks match your taste. Right now they are sorted by IMDb rating.</div>` : "";

  grid.innerHTML = note + `<div class="grid">` + items.map(i => {
    let actions = "";
    if (kind === "watched") {
      actions = `<div class="rate-box"><span class="rate-label">Your rating (tap to change)</span>${starsHtml(i.id, state.ratings[i.id] || 0, "edit")}</div>
                 <button class="btn ghost small" data-back="${esc(i.id)}">↩ Move back to Review</button>`;
    } else if (kind === "notwatched") {
      actions = `<button class="btn ghost small" data-back="${esc(i.id)}">↩ Move back to Review</button>`;
    }
    return card(i, actions);
  }).join("") + `</div>`;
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
        } else {
          changeRating(row.dataset.id, n);
        }
      };
    });
    row.onmouseleave = () => paint(0, "hov");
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
          toast("⭐ Pick your stars first - how much did you like it?");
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
      <button id="search-btn" class="btn primary">Search</button>
    </div>
    <div id="search-results"></div>`;
  const go = () => doSearch(document.getElementById("search-box").value.trim());
  document.getElementById("search-btn").onclick = go;
  document.getElementById("search-box").onkeydown = (e) => { if (e.key === "Enter") go(); };
}
async function doSearch(q) {
  const out = document.getElementById("search-results");
  if (!q) return;
  out.innerHTML = emptyBox("🔎", "Searching...");
  try {
    const r = await fetch(`https://www.omdbapi.com/?s=${encodeURIComponent(q)}&apikey=${OMDB_KEY}`);
    const d = await r.json();
    if (d.Response !== "True") { out.innerHTML = emptyBox("🤷", `No results (${esc(d.Error || "try another name")}).`); return; }
    const hits = d.Search.filter(x => x.Type === "movie" || x.Type === "series");
    out.innerHTML = `<div class="grid">` + hits.map(h => {
      const have = catalog.some(c => c.id === h.imdbID);
      const poster = h.Poster && h.Poster !== "N/A" ? h.Poster
        : `https://placehold.co/400x600/161c42/eef0ff?text=${encodeURIComponent(h.Title)}`;
      return `<article class="card">
        <div class="poster"><img src="${esc(poster)}" alt="" loading="lazy">
          <span class="chip type">${h.Type === "series" ? "📺 Series" : "🎞️ Movie"}</span></div>
        <div class="body">
          <h3 class="title clamp-title">${esc(h.Title)} <small>(${esc(h.Year)})</small></h3>
          <div class="actions">
            ${have ? `<div class="hint">✔ Already in your list</div>`
                   : `<button class="btn primary" data-add="${esc(h.imdbID)}">+ Add to my list</button>`}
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
        if (!catalog.some(c => c.id === id)) catalog.push(item);
        await saveState();
        b.textContent = "✔ Added - see Review tab";
        toast("➕ Added to your Review list");
      };
    });
  } catch (e) {
    out.innerHTML = emptyBox("⚠️", "Search failed. Check your internet connection.");
  }
}
