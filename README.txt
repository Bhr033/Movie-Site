CINEMATCH UPDATE - Import watch history (on top of the Taste-style look)
=======================================

Files in this zip (upload ALL of them):
  index.html, style.css, app.js, franchises.js   (replace the old ones)
  favicon.svg, favicon.ico, favicon-32.png, favicon-192.png, apple-touch-icon.png

It deliberately does NOT contain config.js or titles.js, so your keys and
title list on GitHub stay untouched. Your saved ratings/lists are NOT touched.

HOW TO UPLOAD
1. Unzip (right-click -> Extract All).
2. Go to https://github.com/Bhr033/Movie-Site
3. Add file -> Upload files -> drag ALL files from the unzipped folder.
4. Commit changes. Wait 2 minutes. Open the site, press Ctrl + F5.

WHAT IS NEW
- New layout like Taste: left sidebar (your level, orange "Keep Rating" button,
  library: Top Matches, Watch later, Rated, Haven't Seen), search bar at the top,
  poster grids with "% Match" under each poster, click a poster for details.
- Rating uses 5 bubbles: Awful, Meh, Okay, Good, Amazing (= your old 1-5 stars,
  so old ratings carry over). Still saved ONLY when you press Watched.
- Keep Rating card: Watched, Haven't Seen, WATCH LATER (new), Skip, Undo.
- "Watch Next" is now "Watch later". Titles go there when YOU press Watch later.
  Your old Not Watched titles are still in "Haven't Seen" (open one and press
  Watch later to move it).
- Every 34 titles in Keep Rating include at least 10 Hindi/Tamil/Telugu titles,
  even while a franchise is running.
- Leave a franchise after 3 skips in a row (was 2).
- Search: type in the top bar, press Enter, open a result and rate it right
  there (or Watch later / Add to Review queue). Rate it Good/Amazing and the site
  looks for related movies and series and puts them higher in your lists.
- Streaming (OTT) info now loads only when you open a title, which saves your
  Watchmode monthly credits.

SETTINGS (top of app.js): SKIPS_TO_LEAVE (3), NEED_TTH (10), SUGGEST_EVERY (8),
TAP_TO_SAVE (false; set true to save as soon as you tap a bubble).

NOTE: OMDb's free key allows about 1000 requests per day. The site tells you if
the limit is reached.

NEW: IMPORT WATCH HISTORY
- Sidebar button "Import watch history" + new "My History" page.
- Netflix: Account > your profile > Viewing activity > Download all (CSV), then
  choose that file in the Import window.
- Prime Video: website only (amazon.in > Prime Video > gear icon > Settings >
  Watch history). Select the list, copy, paste into the Import box.
- JioHotstar, ZEE5, SonyLIV and others have no download or full history page.
  Type or paste the titles you remember (one per line, e.g. Kantara (2022)).
- Imported titles come FIRST in Keep Rating. Rate them there or in My History.
- OMDb allows about 1000 lookups a day: big lists are matched in chunks of 150;
  press the button again to continue (progress is saved in your account).
