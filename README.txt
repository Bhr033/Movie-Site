CINEMATCH UPDATE - 10 files to replace / add (this version: app.js and franchises.js changed)
===========================================

Files in this zip:
  index.html, style.css, app.js      (replace the old ones)
  franchises.js                      (NEW - franchise lists, upload it too)
  favicon.svg, favicon.ico, favicon-32.png, favicon-192.png,
  apple-touch-icon.png               (NEW - the tab icon / logo)

It deliberately does NOT contain config.js or titles.js, so your keys
and title list on GitHub stay untouched.

1. Unzip (right-click -> Extract All).
2. Go to https://github.com/Bhr033/Movie-Site
3. Add file -> Upload files -> drag ALL files from this folder
   (index.html, style.css, app.js and the 5 icon files).
4. Commit changes. Wait 2 minutes. Open the site, press Ctrl + F5.
   (If the old globe icon still shows, close the tab and reopen it -
   browsers cache tab icons for a while.)

NOTE: OMDb's free key allows about 1000 requests per day. Because new sets are
now chosen for quality and language, each set of 34 uses roughly 100-140 of them,
so expect around 7 extra sets a day. The site tells you if the limit is reached.

LATEST CHANGE (app.js only): Review is now ordered by your taste (stars) and by
language: English/Tamil/Telugu/Hindi first; other Indian languages are rarer and
must be well rated; other international titles must be Oscar winners, box-office
hits, or IMDb 7.8+ with 50,000+ votes.

LATEST CHANGE (app.js only): at least 49% of every set of 34 (17 titles) is
released after 2015 (2016 or newer). The Review card follows the same rule.

LATEST CHANGE (app.js, index.html, NEW franchises.js):
- Every set of 34: at least 17 after 2015, at least 5 Tamil/Telugu/Hindi,
  at most 3 released before 2000. The Review card follows the same rules.
- FRANCHISE MODE: give a title 4 or 5 stars and Review shows the rest of its
  franchise, oldest first, overriding all other rules, until every title is
  reviewed. Then the next liked franchise. Titles you already rated 4-5 stars
  start their franchise too. To add more franchises, edit franchises.js.
- Roughly 150-180 OMDb requests per set of 34, plus about 30-50 the first time a
  franchise loads, so expect around 5 sets a day on the free key.

LATEST CHANGE (app.js + franchises.js - upload both):
- SKIP 2 IN A ROW = LEAVE THE COLLECTION. Inside a franchise, skipping two titles
  in a row drops that franchise for good and the next one starts straight away.
  Pressing Watched or Not Watched in between resets the count. If you later give
  a 4-5 star rating to a title from that franchise, it comes back.
- POPULAR + LATEST FRANCHISES FIRST. Review now offers franchises on its own, one
  after every 8 regular titles (and straight away after you leave one).
  Collections you rated 4-5 stars still come first. The order of the rest:
  popularity (the "pop" number in franchises.js, Marvel 100, DC 92...)
  + a bonus if it has a release in the last 1 / 3 / 6 years
  + up to +/-35 from your star ratings (genres and languages you rate high go up,
  ones you rate low go down). Inside a collection titles are still oldest first.
- WATCH NEXT / NOT WATCHED: every card now has stars + a Watched button. Pick the
  stars, press Watched: the title moves to your Watched list with that rating and
  feeds your recommendations. Nothing is saved until you press Watched.

To change how often franchises appear: in app.js, SUGGEST_EVERY (8) and
SKIPS_TO_LEAVE (2) near the top. To change a franchise's popularity: edit its
"pop" number in franchises.js.
