// app.js - Movie Recommender (Firebase sign-in + cloud saving + OMDb data)
firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();

let user = null;
// status: { imdbID: "watched" | "notwatched" }   ratings: { imdbID: 1-5 }
let state = { status: {}, ratings: {}, custom: [] };
let catalog = [];
let currentTab = "review";
let reviewIndex = 0;
let skipped = {};            // skipped only for this visit

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g,
  c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- SIGN IN ----------
document.getElementById("signup-btn").onclick = () => run(() =>
  auth.createUserWithEmailAndPassword(val("email"), val("password")));
document.getElementById("signin-btn").onclick = () => run(() =>
  auth.signInWithEmailAndPassword(val("email"), val("password")));
document.getElementById("logout-btn").onclick = () => auth.signOut();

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
    document.getElementById("grid").innerHTML = "<p>Loading your data...</p>";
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
    showProblem("Could not load your saved data: " + e.message +
      " (Most likely the Firestore rules in Step 2 of the README are not set yet.)");
  }
}
async function saveState() {
  try {
    await db.collection("users").doc(user.uid).set(state);
  } catch (e) {
    showProblem("Could not save: " + e.message +
      " (Check the Firestore rules in Step 2 of the README.)");
  }
}
function showProblem(text) {
  const n = document.createElement("div");
  n.className = "notice";
  n.textContent = text;
  document.getElementById("grid").prepend(n);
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
    genre: d.Genre || "",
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
    return (ottCache[item.id] = "OTT info unavailable (add your Watchmode key in config.js)");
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
    document.querySelectorAll(".tab").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    reviewIndex = 0;
    render();
  };
});
document.getElementById("filter-type").onchange = () => { reviewIndex = 0; render(); };

function passes(item) {
  const f = document.getElementById("filter-type").value;
  return f === "all" || item.type === f;
}

// ---------- ACTIONS ----------
async function setStatus(id, value) {
  state.status[id] = value;
  if (value !== "watched") delete state.ratings[id];
  await saveState();
  render();
}
async function setRating(id, stars) {
  state.ratings[id] = stars;
  state.status[id] = "watched";
  await saveState();
  render();
}
async function undo(id) {
  delete state.status[id];
  delete state.ratings[id];
  delete skipped[id];
  await saveState();
  render();
}

// ---------- RECOMMENDATION ENGINE ----------
// Taste profile: every genre/language/type you watched gets points.
// 4-5 stars = positive, 3 (or watched without rating) = small positive,
// 1-2 stars = negative. Then each unseen title is scored against that profile.
function profile() {
  const p = { genre: {}, lang: {}, type: {} };
  catalog.forEach(c => {
    if (state.status[c.id] !== "watched") return;
    const r = state.ratings[c.id] || 3;
    const w = r - 2.5;          // 5 -> +2.5, 3 -> +0.5, 1 -> -1.5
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
  if (!isNaN(imdb)) s += imdb / 10;     // small boost for well-rated titles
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
function stars(id) {
  const cur = state.ratings[id] || 0;
  let h = `<div class="stars" data-id="${esc(id)}">`;
  for (let s = 1; s <= 5; s++) h += `<span data-s="${s}" class="${s <= cur ? "on" : ""}">★</span>`;
  return h + "</div>";
}
function card(item, extra) {
  const poster = item.poster ||
    `https://placehold.co/300x450/1a1f3a/e5e7eb?text=${encodeURIComponent(item.title)}`;
  return `
    <div class="card">
      <img src="${esc(poster)}" alt="${esc(item.title)}" loading="lazy">
      <h3>${esc(item.title)} <span class="meta">(${esc(item.year)})</span></h3>
      <div class="meta">${esc(item.genre)} • ${esc(item.type)}${item.lang ? " • " + esc(item.lang) : ""}</div>
      <div><span class="badge">IMDb ${esc(item.rating)}</span></div>
      ${item.plot ? `<p class="desc">${esc(item.plot)}</p>` : ""}
      ${item.cast ? `<div class="meta"><b>Cast:</b> ${esc(item.cast)}</div>` : ""}
      <div class="meta"><b>Watch on:</b> <span data-ott="${esc(item.id)}">Checking...</span></div>
      ${extra || ""}
      <a class="google" href="${googleLink(item)}" target="_blank" rel="noopener">🔍 Search on Google</a>
    </div>`;
}
const undoBtn = (id) => `<button class="secondary" data-undo="${esc(id)}">↩ Move back to Review</button>`;

function render() {
  const grid = document.getElementById("grid");
  document.getElementById("filters").classList.toggle("hidden", currentTab === "add");

  if (currentTab === "add") { renderAdd(grid); return; }

  if (currentTab === "review") {
    const list = catalog.filter(i => passes(i) && !state.status[i.id] && !skipped[i.id]);
    if (!list.length) {
      grid.innerHTML = "<p>Nothing left to review here. 🎉 Use <b>Search &amp; Add</b> to add more titles, or look at the Recommended tabs.</p>";
      return;
    }
    const item = list[reviewIndex % list.length];
    grid.innerHTML = `
      <div class="review-wrap">
        ${card(item, `
          <div class="row">
            <button class="btn-watched" data-act="watched">✓ Watched</button>
            <button class="btn-not" data-act="notwatched">✗ Not Watched</button>
            <button class="secondary" data-act="skip">Skip</button>
          </div>
          <div class="meta">If watched, rate it (optional):</div>
          ${stars(item.id)}`)}
        <p class="meta">${list.length} left to review</p>
      </div>`;
    wire(item);
    fillOtt();
    return;
  }

  let items = [];
  let empty = "Nothing here yet.";
  let withStars = false, withUndo = false;

  if (currentTab === "watched") {
    items = catalog.filter(i => passes(i) && state.status[i.id] === "watched");
    empty = "Nothing marked Watched yet. Go to Review.";
    withStars = true; withUndo = true;
  }
  if (currentTab === "notwatched") {
    items = catalog.filter(i => passes(i) && state.status[i.id] === "notwatched");
    empty = "Nothing marked Not Watched yet. Go to Review.";
    withUndo = true;
  }
  if (currentTab === "recs-new") {
    items = ranked(catalog.filter(i => passes(i) && !state.status[i.id]));
    empty = "No unseen titles left.";
  }
  if (currentTab === "recs-list") {
    items = ranked(catalog.filter(i => passes(i) && state.status[i.id] === "notwatched"));
    empty = "Mark some titles as Not Watched first. They will be ranked here by your taste.";
  }

  if (!items.length) { grid.innerHTML = `<p>${empty}</p>`; return; }
  const hasTaste = Object.values(state.status).includes("watched");
  const note = (currentTab.startsWith("recs") && !hasTaste)
    ? `<div class="notice">Tip: mark a few titles as Watched and rate them, so these picks match your taste.</div>` : "";
  grid.innerHTML = note + `<div class="grid">` +
    items.map(i => card(i, (withStars ? stars(i.id) : "") + (withUndo ? undoBtn(i.id) : ""))).join("") +
    `</div>`;
  wire(null);
  fillOtt();
}

function wire(item) {
  document.querySelectorAll(".stars span").forEach(sp => {
    sp.onclick = () => setRating(sp.parentElement.dataset.id, parseInt(sp.dataset.s, 10));
  });
  document.querySelectorAll("[data-undo]").forEach(b => {
    b.onclick = () => undo(b.dataset.undo);
  });
  document.querySelectorAll("[data-act]").forEach(b => {
    b.onclick = () => {
      if (!item) return;
      if (b.dataset.act === "skip") { skipped[item.id] = true; render(); return; }
      setStatus(item.id, b.dataset.act);
    };
  });
}

// ---------- SEARCH & ADD ----------
function renderAdd(grid) {
  grid.innerHTML = `
    <div class="searchbar">
      <input id="search-box" placeholder="Type a movie or series name, e.g. Kantara">
      <button id="search-btn">Search</button>
    </div>
    <div id="search-results"></div>`;
  const go = () => doSearch(document.getElementById("search-box").value.trim());
  document.getElementById("search-btn").onclick = go;
  document.getElementById("search-box").onkeydown = (e) => { if (e.key === "Enter") go(); };
}
async function doSearch(q) {
  const out = document.getElementById("search-results");
  if (!q) return;
  out.innerHTML = "<p>Searching...</p>";
  try {
    const r = await fetch(`https://www.omdbapi.com/?s=${encodeURIComponent(q)}&apikey=${OMDB_KEY}`);
    const d = await r.json();
    if (d.Response !== "True") { out.innerHTML = `<p>No results (${esc(d.Error || "try another name")}).</p>`; return; }
    const hits = d.Search.filter(x => x.Type === "movie" || x.Type === "series");
    out.innerHTML = `<div class="grid">` + hits.map(h => {
      const have = catalog.some(c => c.id === h.imdbID);
      const poster = h.Poster && h.Poster !== "N/A" ? h.Poster
        : `https://placehold.co/300x450/1a1f3a/e5e7eb?text=${encodeURIComponent(h.Title)}`;
      return `<div class="card">
        <img src="${esc(poster)}" alt="" loading="lazy">
        <h3>${esc(h.Title)} <span class="meta">(${esc(h.Year)})</span></h3>
        <div class="meta">${esc(h.Type)}</div>
        ${have ? `<div class="meta">✔ Already in your list</div>`
               : `<button data-add="${esc(h.imdbID)}">+ Add to my list</button>`}
      </div>`;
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
        b.textContent = "✔ Added (see Review tab)";
      };
    });
  } catch (e) {
    out.innerHTML = "<p>Search failed. Check your internet connection and OMDb key.</p>";
  }
}
