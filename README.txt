CINEMATCH UPDATE - 10 files to replace / add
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
