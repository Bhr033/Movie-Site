package com.cinematch.app;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.*;
import android.text.InputType;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.net.*;
import org.json.*;

public class MainActivity extends Activity {
    static final String HOST = "appassets.androidplatform.net";
    static final String HOME = "https://" + HOST + "/index.html";
    WebView web;
    SharedPreferences prefs;
    ValueCallback<Uri[]> fileCallback;
    boolean busy;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("app", MODE_PRIVATE);
        // A newly installed APK replaces files downloaded by the old one
        try {
            long installed = getPackageManager().getPackageInfo(getPackageName(), 0).lastUpdateTime;
            if (prefs.getLong("installed", 0) != installed) {
                delete(dir("web"));
                prefs.edit().putLong("installed", installed).remove("sha").apply();
            }
        } catch (Exception ignored) { }

        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setSupportMultipleWindows(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return HOST.equals(r.getUrl().getHost()) ? local(r.getUrl().getPath()) : null;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (HOST.equals(r.getUrl().getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (Exception ignored) { }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                try { startActivityForResult(i, 1); } catch (Exception e) { fileCallback = null; return false; }
                return true;
            }
        });
        web.loadUrl(HOME);
    }

    @Override protected void onActivityResult(int req, int res, Intent data) {
        if (req == 1 && fileCallback != null) {
            fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data));
            fileCallback = null;
        }
    }

    @Override public void onBackPressed() {
        if (web.canGoBack()) web.goBack(); else super.onBackPressed();
    }

    File dir(String name) { return new File(getFilesDir(), name); }

    static void delete(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) delete(k);
        f.delete();
    }

    WebResourceResponse local(String path) {
        String name = path.substring(path.lastIndexOf('/') + 1);
        if (name.isEmpty()) name = "index.html";
        String type = name.endsWith(".html") ? "text/html" : name.endsWith(".js") ? "application/javascript"
            : name.endsWith(".css") ? "text/css" : name.endsWith(".svg") ? "image/svg+xml"
            : name.endsWith(".png") ? "image/png" : "application/octet-stream";
        try {
            File f = new File(dir("web"), name);
            InputStream in = f.exists() ? new FileInputStream(f) : getAssets().open(name);
            return new WebResourceResponse(type, "UTF-8", in);
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
        }
    }

    @Override public boolean onCreateOptionsMenu(Menu m) {
        m.add(0, 1, 0, "Update").setShowAsAction(MenuItem.SHOW_AS_ACTION_ALWAYS);
        m.add(0, 2, 1, "GitHub settings");
        return true;
    }

    @Override public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == 1) update(); else settings();
        return true;
    }

    void settings() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(48, 24, 48, 0);
        EditText repo = new EditText(this);
        repo.setSingleLine();
        repo.setHint("owner/repository");
        repo.setText(prefs.getString("repo", "Bhr033/Movie-Site"));
        EditText token = new EditText(this);
        token.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        token.setHint(prefs.getString("token", "").isEmpty() ? "GitHub token" : "Token saved (blank = keep)");
        box.addView(repo);
        box.addView(token);
        new AlertDialog.Builder(this).setTitle("GitHub settings").setView(box)
            .setPositiveButton("Save", (d, w) -> {
                SharedPreferences.Editor e = prefs.edit().putString("repo", repo.getText().toString().trim()).remove("sha");
                String t = token.getText().toString().trim();
                if (!t.isEmpty()) e.putString("token", t);
                e.apply();
            })
            .setNeutralButton("Remove token", (d, w) -> prefs.edit().remove("token").apply())
            .setNegativeButton("Cancel", null).show();
    }

    void toast(String msg) { runOnUiThread(() -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show()); }

    byte[] get(String path, String accept) throws IOException {
        String url = "https://api.github.com/repos/" + prefs.getString("repo", "Bhr033/Movie-Site") + path;
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setRequestProperty("Accept", accept);
        c.setRequestProperty("User-Agent", "CineMatch-app");
        String t = prefs.getString("token", "");
        if (!t.isEmpty()) c.setRequestProperty("Authorization", "Bearer " + t);
        int code = c.getResponseCode();
        if (code != 200) throw new IOException(code == 401 ? "Token is wrong or expired"
            : code == 404 ? "Repository not found, or token has no access" : "GitHub error " + code);
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] b = new byte[8192];
            for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
            return out.toByteArray();
        }
    }

    void update() {
        if (busy) return;
        busy = true;
        toast("Checking GitHub...");
        new Thread(() -> {
            try {
                String json = "application/vnd.github+json";
                String sha = new JSONObject(new String(get("/commits/HEAD", json), "UTF-8")).getString("sha");
                if (sha.equals(prefs.getString("sha", ""))) { toast("Already up to date"); return; }
                JSONArray list = new JSONArray(new String(get("/contents?ref=" + sha, json), "UTF-8"));
                File tmp = dir("web_new");
                delete(tmp);
                tmp.mkdirs();
                for (int i = 0; i < list.length(); i++) {
                    JSONObject o = list.getJSONObject(i);
                    String name = o.getString("name");
                    if (!o.getString("type").equals("file") || !name.matches("[^/]+\\.(html|js|css|svg|png|ico)")) continue;
                    byte[] data = get("/contents/" + Uri.encode(name) + "?ref=" + sha, "application/vnd.github.raw+json");
                    try (FileOutputStream out = new FileOutputStream(new File(tmp, name))) { out.write(data); }
                }
                if (!new File(tmp, "index.html").exists()) throw new IOException("index.html is missing in the repository");
                // Swap only after every file downloaded, so a failed update changes nothing
                runOnUiThread(() -> {
                    delete(dir("web"));
                    if (tmp.renameTo(dir("web"))) {
                        prefs.edit().putString("sha", sha).apply();
                        web.clearCache(true);
                        web.loadUrl(HOME);
                        toast("Updated");
                    } else toast("Update failed");
                });
            } catch (Exception e) {
                toast("Update failed: " + e.getMessage());
            } finally {
                busy = false;
            }
        }).start();
    }
}
