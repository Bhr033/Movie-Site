const firebaseConfig = {
  apiKey: "AIzaSyBhLHpDUPvmkVUja0AatUT1aXQYWA2wP-o",
  authDomain: "movie-site-e2008.firebaseapp.com",
  projectId: "movie-site-e2008",
  storageBucket: "movie-site-e2008.firebasestorage.app",
  messagingSenderId: "36086185387",
  appId: "1:36086185387:web:1eb137abf7c32e6efc26ee"
};
firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();

// Starter list (you can add more later)
const CONTENT = [
  { id: "m1", title: "Inception", year: 2010, lang: "English", type: "movie", genres: ["Sci-Fi","Thriller"] },
  { id: "m2", title: "The Dark Knight", year: 2008, lang: "English", type: "movie", genres: ["Action","Crime"] },
  { id: "m3", title: "Interstellar", year: 2014, lang: "English", type: "movie", genres: ["Sci-Fi","Drama"] },
  { id: "m4", title: "3 Idiots", year: 2009, lang: "Hindi", type: "movie", genres: ["Comedy","Drama"] },
  { id: "m5", title: "Drishyam", year: 2015, lang: "Hindi", type: "movie", genres: ["Thriller","Drama"] },
  { id: "m6", title: "Vikram", year: 2022, lang: "Tamil", type: "movie", genres: ["Action","Thriller"] },
  { id: "m7", title: "RRR", year: 2022, lang: "Telugu", type: "movie", genres: ["Action","Drama"] },
  { id: "m8", title: "Pushpa: The Rise", year: 2021, lang: "Telugu", type: "movie", genres: ["Action","Drama"] },
  { id: "s1", title: "Breaking Bad", year: 2008, lang: "English", type: "series", genres: ["Crime","Drama"] },
  { id: "s2", title: "Mirzapur", year: 2018, lang: "Hindi", type: "series", genres: ["Crime","Action"] },
  { id: "s3", title: "Panchayat", year: 2020, lang: "Hindi", type: "series", genres: ["Comedy","Drama"] },
  { id: "s4", title: "Stranger Things", year: 2016, lang: "English", type: "series", genres: ["Sci-Fi","Thriller"] },
  { id: "s5", title: "Money Heist", year: 2017, lang: "Spanish", type: "series", genres: ["Crime","Thriller"] },
  { id: "s6", title: "Suits", year: 2011, lang: "English", type: "series", genres: ["Drama","Comedy"] }
];

let user = null;
let state = { ratings: {}, notWatched: {} };
let currentTab = "rate";

// ----- AUTH -----
document.getElementById("signup-btn").onclick = () => run(() =>
  auth.createUserWithEmailAndPassword(v("email"), v("password")));
document.getElementById("signin-btn").onclick = () => run(() =>
  auth.signInWithEmailAndPassword(v("email"), v("password")));
document.getElementById("logout-btn").onclick = () => auth.signOut();

function v(id) { return document.getElementById(id).value.trim(); }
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
    await loadState();
    render();
  } else {
    document.getElementById("login-screen").classList.remove("hidden");
    document.getElementById("app-screen").classList.add("hidden");
  }
});

// ----- SAVE / LOAD (per user, in the cloud) -----
async function loadState() {
  const doc = await db.collection("users").doc(user.uid).get();
  state = doc.exists ? doc.data() : { ratings: {}, notWatched: {} };
  state.ratings = state.ratings || {};
  state.notWatched = state.notWatched || {};
}
async function saveState() {
  await db.collection("users").doc(user.uid).set(state);
}

// ----- TABS / FILTER -----
document.querySelectorAll(".tab").forEach(btn => {
  btn.onclick = () => {
    currentTab = btn.dataset.tab;
    document.querySelectorAll(".tab").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    render();
  };
});
document.getElementById("filter-type").onchange = render;

function passesFilter(item) {
  const f = document.getElementById("filter-type").value;
  return f === "all" || item.type === f;
}

// ----- ACTIONS -----
async function setRating(id, stars) {
  state.ratings[id] = stars;
  delete state.notWatched[id];
  await saveState();
  render();
}
async function markWatched(id) {
  state.ratings[id] = state.ratings[id] || 0;   // watched, no star rating
  delete state.notWatched[id];
  await saveState();
  render();
}
async function markNotWatched(id) {
  state.notWatched[id] = true;
  delete state.ratings[id];
  await saveState();
  render();
}

// ----- RECOMMENDATIONS -----
function similarScore(item) {
  // Compare genres/language/type with items rated 4+ stars
  const liked = CONTENT.filter(c => (state.ratings[c.id] || 0) >= 4);
  let score = 0;
  liked.forEach(l => {
    if (l.type === item.type) score += 1;
    if (l.lang === item.lang) score += 2;
    score += item.genres.filter(g => l.genres.includes(g)).length * 2;
  });
  return score;
}

// ----- DRAW -----
function googleLink(item) {
  const q = encodeURIComponent(`${item.title} ${item.year} ${item.type}`);
  return `https://www.google.com/search?q=${q}`;
}

function starsHtml(id) {
  const cur = state.ratings[id] || 0;
  let html = `<div class="stars" data-id="${id}">`;
  for (let s = 1; s <= 5; s++) {
    html += `<span data-s="${s}" class="${s <= cur ? "on" : ""}">★</span>`;
  }
  return html + `</div>`;
}

function card(item, extra = "") {
  const posterText = encodeURIComponent(item.title);
  return `
    <div class="card">
      <img src="https://placehold.co/300x450/1a1f3a/e5e7eb?text=${posterText}" alt="">
      <h3>${item.title}</h3>
      <div class="meta">${item.year} • ${item.lang} • ${item.type}</div>
      ${extra}
      <a class="google" href="${googleLink(item)}" target="_blank">🔍 Search on Google</a>
    </div>`;
}

function render() {
  const grid = document.getElementById("grid");
  let html = "";

  if (currentTab === "rate") {
    CONTENT.filter(i => passesFilter(i) && !(i.id in state.ratings) && !state.notWatched[i.id])
      .forEach(i => {
        html += card(i, `${starsHtml(i.id)}
          <div class="row">
            <button class="btn-watched" data-watched="${i.id}">✓ Watched</button>
            <button class="btn-not" data-not="${i.id}">✗ Haven't</button>
          </div>`);
      });
  }

  if (currentTab === "watched") {
    CONTENT.filter(i => passesFilter(i) && i.id in state.ratings)
      .forEach(i => {
        html += card(i, `${starsHtml(i.id)}`);
      });
    if (!html) html = "<p>Nothing watched yet.</p>";
  }

  if (currentTab === "recs-watched") {
    CONTENT.filter(i => passesFilter(i) && !(i.id in state.ratings) && !state.notWatched[i.id])
      .map(i => ({ item: i, s: similarScore(i) }))
      .filter(x => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .forEach(x => { html += card(x.item); });
    if (!html) html = "<p>Rate a few titles 4 or 5 stars first.</p>";
  }

  if (currentTab === "recs-new") {
    CONTENT.filter(i => passesFilter(i) && !(i.id in state.ratings))
      .sort((a, b) => (state.notWatched[b.id] ? 1 : 0) - (state.notWatched[a.id] ? 1 : 0))
      .forEach(i => { html += card(i); });
  }

  grid.innerHTML = html;
  wireUp();
}

// Attach click handlers after drawing
function wireUp() {
  document.querySelectorAll(".stars span").forEach(sp => {
    sp.onclick = () => setRating(sp.parentElement.dataset.id, parseInt(sp.dataset.s));
  });
  document.querySelectorAll("[data-watched]").forEach(b => {
    b.onclick = () => markWatched(b.dataset.watched);
  });
  document.querySelectorAll("[data-not]").forEach(b => {
    b.onclick = () => markNotWatched(b.dataset.not);
  });
}