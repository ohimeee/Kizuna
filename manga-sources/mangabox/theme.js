// MangaBox: the site engine behind Mangakakalot, NatoManga, Mangabat and their mirrors (Keiyoushi
// calls it "mangabox"). scripts/gen-themes.mjs puts `var SITE = {...}` above this code for each
// site in mangabox/sites.json.
//
// Site layout:
//   * Lists: /manga-list/{hot|latest}-manga?page=N, items `div.list-comic-item-wrap` (title
//     `h3 a`, cover `img[data-src]`); "Last(N)" in the pager gives the page count.
//     Search: /search/story/{words_joined_by_underscores}?page=N (same items).
//   * Title page: `ul.manga-info-text li` rows ("Author(s) :", "Status :", "Genres :"), cover in
//     `div.manga-info-pic img`, summary in `#contentBox`.
//   * Chapters: JSON API /api/manga/{slug}/chapters?limit=1000&offset=N (newest first).
//   * Pages: the chapter page's script has `cdns = [...]` and `chapterImages = [...]`;
//     `div.container-chapter-reader img` is the fallback.
//   * Some mirrors (Mangakakalot, NatoManga) put lists and chapters behind a Cloudflare check: the
//     app's verification window handles that (the user solves it once); nothing here works around it.
//
// URLs stored by the app are site paths ("/manga/martial-peak").

var S = SITE;
var BASE = S.baseUrl.replace(/\/+$/, "");

Register(JSON.stringify({
  id: S.id,
  name: S.name,
  lang: S.lang || "en",
  baseUrl: BASE,
  version: S.version,
  kind: "manga",
  supportsLatest: true,
  iconUrl: BASE + "/favicon.ico",
  filters: [],
}));

function get(url) {
  return fetchApi(url, { headers: { Referer: BASE + "/" } }).text();
}

function abs(u) {
  u = (u || "").trim();
  if (!u) return u;
  if (/^https?:\/\//i.test(u)) return u;
  if (u.indexOf("//") === 0) return "https:" + u;
  return BASE + (u.charAt(0) === "/" ? "" : "/") + u;
}

function rel(u) {
  var a = abs(u);
  var host = BASE.replace(/^https?:\/\/(www\.)?/i, "");
  var m = /^https?:\/\/(www\.)?([^/]+)(\/.*)?$/i.exec(a);
  return m && m[2] === host ? m[3] || "/" : a;
}

function slugOf(url) {
  var m = /\/manga\/([^/?#]+)/.exec(url);
  if (!m) throw new Error("not a title url: " + url);
  return m[1];
}

function cards(html) {
  var item = "div.list-comic-item-wrap";
  var hrefs = Html.selectAllAttr(html, item + " h3 a", "href");
  var titles = Html.selectAllText(html, item + " h3 a");
  var lazy = Html.selectAllAttr(html, item + " img", "data-src");
  var src = Html.selectAllAttr(html, item + " img", "src");
  var out = [];
  for (var i = 0; i < hrefs.length; i++) {
    var cover = lazy.length === hrefs.length ? lazy[i] || src[i] : null;
    out.push({ title: titles[i] || "Untitled", url: rel(hrefs[i]), cover: cover ? abs(cover) : null });
  }
  var last = /Last\((\d+)\)/.exec(html);
  return { items: out, lastPage: last ? Number(last[1]) : 1 };
}

function listing(path, page) {
  var r = cards(get(BASE + path + (path.indexOf("?") < 0 ? "?" : "&") + "page=" + page));
  return { novels: r.items, hasNextPage: page < r.lastPage };
}

function popularNovels(page) {
  return listing("/manga-list/hot-manga", page);
}

function latestNovels(page) {
  return listing("/manga-list/latest-manga", page);
}

function searchNovels(query, page, filtersJson) {
  if (!query) return popularNovels(page);
  // The site joins search words with underscores and drops punctuation.
  var words = query.toLowerCase().replace(/[^a-z0-9\s]/g, " ").trim().split(/\s+/).join("_");
  return listing("/search/story/" + encodeURIComponent(words), page);
}

function novelDetails(url) {
  var html = get(abs(url));
  var rows = Html.selectAllText(html, "ul.manga-info-text li");
  var field = function (label) {
    for (var i = 0; i < rows.length; i++) {
      var m = new RegExp("^" + label + "\\s*:\\s*(.*)$", "i").exec(rows[i]);
      if (m) return m[1].trim();
    }
    return "";
  };
  var status = field("Status").toLowerCase();
  var desc = Html.selectText(html, "#contentBox") || Html.selectText(html, "div.panel-story-info-description");
  return {
    title: Html.selectText(html, "ul.manga-info-text li h1") || Html.selectText(html, "h1"),
    cover: abs(Html.selectAttr(html, "div.manga-info-pic img", "src")) || null,
    author: field("Author\\(s\\)") || null,
    // "Martial Peak summary: ..." -> drop the site's prefix
    description: desc ? desc.replace(/^.{0,120}?summary:\s*/i, "") : null,
    genres: field("Genres").split(",").map(function (g) { return g.trim(); }).filter(Boolean),
    status: /complet/.test(status) ? "Completed" : status ? "Ongoing" : null,
  };
}

function chapterList(url) {
  var slug = slugOf(url);
  var out = [];
  var seen = {};
  for (var offset = 0, guard = 0; guard < 30; guard++) {
    var data = JSON.parse(get(BASE + "/api/manga/" + slug + "/chapters?limit=1000&offset=" + offset)).data || {};
    var list = data.chapters || [];
    list.forEach(function (c) {
      if (!c.chapter_slug || seen[c.chapter_slug]) return;
      seen[c.chapter_slug] = true;
      out.push({
        name: c.chapter_name || "Chapter " + c.chapter_num,
        url: "/manga/" + slug + "/" + c.chapter_slug,
        chapterNumber: typeof c.chapter_num === "number" ? c.chapter_num : parseFloat(c.chapter_num) || -1,
        dateUpload: c.updated_at ? Date.parse(c.updated_at) || 0 : 0,
      });
    });
    var p = data.pagination || {};
    if (!p.has_more || !list.length) break;
    offset += list.length;
  }
  return out.reverse(); // oldest first
}

function chapterContent(url) {
  return "";
}

function pageList(url) {
  var html = get(abs(url));
  var cdns = /cdns\s*=\s*(\[[^\]]*\])/.exec(html);
  var imgs = /chapterImages\s*=\s*(\[[^\]]*\])/.exec(html);
  if (cdns && imgs) {
    var cdn = (JSON.parse(cdns[1])[0] || "").replace(/\/?$/, "/");
    var files = JSON.parse(imgs[1]);
    if (cdn && files.length) return files.map(function (f) { return /^https?:/.test(f) ? f : cdn + f.replace(/^\//, ""); });
  }
  var srcs = Html.selectAllAttr(html, "div.container-chapter-reader img", "data-src");
  var plain = Html.selectAllAttr(html, "div.container-chapter-reader img", "src");
  var pages = [];
  for (var i = 0; i < plain.length; i++) {
    var u = (srcs[i] || plain[i] || "").trim();
    if (u && pages.indexOf(abs(u)) < 0) pages.push(abs(u));
  }
  if (!pages.length) throw new Error("No pages found on this chapter.");
  return pages;
}

globalThis.source = {
  popularNovels: popularNovels,
  latestNovels: latestNovels,
  searchNovels: searchNovels,
  novelDetails: novelDetails,
  chapterList: chapterList,
  chapterContent: chapterContent,
  pageList: pageList,
};
