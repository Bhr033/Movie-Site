MOVIE RECOMMENDER - SETUP (about 5 minutes)
===========================================

STEP 1 - Unzip
  Right-click the downloaded zip -> "Extract All..." -> Extract.
  Open the new MovieSite folder. You should see: index.html, style.css,
  app.js, titles.js, config.js, firestore.rules, README.txt

STEP 2 - Allow saving in Firebase (REQUIRED, otherwise nothing saves)
  1. Go to https://console.firebase.google.com and open your project.
  2. Left menu: Build -> Firestore Database -> click the "Rules" tab.
  3. Select everything in the box (Ctrl + A), delete it.
  4. Open firestore.rules from this folder in Notepad, copy all, paste it in.
  5. Click "Publish".

STEP 3 - (Optional) Add your Watchmode key
  1. Open config.js in Notepad.
  2. Replace PASTE_WATCHMODE_KEY_HERE with the key from my-key.txt
     (keep the quotes). Save.

STEP 4 - Upload to GitHub
  1. Go to https://github.com/Bhr033/Movie-Site
  2. Click "Add file" -> "Upload files".
  3. Open the extracted MovieSite folder, select ALL the files inside it
     (Ctrl + A) and drag them into the GitHub page.
     (Do NOT drag the zip itself and do NOT drag the folder - drag the files.)
  4. Scroll down, click "Commit changes".
  5. Wait 1-2 minutes, open https://bhr033.github.io/Movie-Site/
     and press Ctrl + F5.

Files with the same name (index.html, style.css, app.js) get replaced.
