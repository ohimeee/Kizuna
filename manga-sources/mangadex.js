// MangaDex (mangadex.org) through its official public API, api.mangadex.org. JSON only, no
// scraping, no Cloudflare. A Kizuna *manga* plugin: same functions as a novel plugin, plus
// pageList(chapterUrl), which returns the chapter's image URLs instead of chapter text.
//
// API notes (https://api.mangadex.org/docs/):
//   * Lists: GET /manga with includes[]=cover_art; covers live at
//     uploads.mangadex.org/covers/{mangaId}/{fileName}.256.jpg (thumbnail size).
//   * Chapters: GET /manga/{id}/feed, at most 500 per request, paged with offset/total.
//     Chapters hosted elsewhere (externalUrl set, no pages on MangaDex) are left out, as Mihon's
//     MangaDex extension does: there is nothing to read in the app. Licensed titles (Solo
//     Leveling, My Dress-Up Darling...) often have only those; then chapterList says so instead
//     of returning an empty list that looks like a broken source.
//   * Pages: GET /at-home/server/{chapterId} gives a server baseUrl, the chapter hash and file
//     names; images are {baseUrl}/data/{hash}/{file}. The at-home URL is short-lived, so this is
//     asked for each time a chapter is opened rather than stored.
//   * Content ratings: safe, suggestive and erotica by default; no pornographic titles.
//   * Rate limit is ~5 requests/second per client; the app makes one request per action.
//   * API requests carry an honest "Kizuna/..." User-Agent (see HEADERS).
//
// URLs stored by the app: "/title/{mangaId}" for manga, "/chapter/{chapterId}" for chapters
// (the same paths as mangadex.org, so WebView opens the right page).

Register(JSON.stringify({
  id: "mangadex",
  name: "MangaDex",
  lang: "en",
  baseUrl: "https://mangadex.org",
  version: "1.2.0",
  kind: "manga",
  supportsLatest: true,
  // The cover host (uploads.mangadex.org) also turns browser User-Agents away.
  imageHeaders: { "User-Agent": "Kizuna/1.0 (+https://github.com/ohimeee/Kizuna-iOS)" },
  iconUrl: "https://mangadex.org/favicon.ico",
  filters: [
    {
      id: "status",
      name: "Status",
      options: [
        { label: "Any", value: "" },
        { label: "Ongoing", value: "ongoing" },
        { label: "Completed", value: "completed" },
        { label: "Hiatus", value: "hiatus" },
      ],
    },
  ],
}));

var API = "https://api.mangadex.org";
var PAGE_SIZE = 24;
var RATINGS = "&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica";
var LANG = "en";

// MangaDex wants API clients to name themselves and turns away browser User-Agents ("if this
// isn't a browser, don't send a browser UA"), so the app's default browser UA is replaced here.
var HEADERS = { "User-Agent": "Kizuna/1.0 (+https://github.com/ohimeee/Kizuna-iOS)" };

function api(path) {
  var data = fetchApi(API + path, { headers: HEADERS }).json();
  if (data.result === "error") {
    var e = (data.errors && data.errors[0]) || {};
    throw new Error("MangaDex: " + (e.detail || e.title || "request failed"));
  }
  return data;
}

function title(attrs) {
  var t = attrs.title || {};
  if (t.en) return t.en;
  var alt = attrs.altTitles || [];
  for (var i = 0; i < alt.length; i++) if (alt[i].en) return alt[i].en;
  for (var k in t) return t[k];
  return "Untitled";
}

function coverOf(manga, size) {
  var rels = manga.relationships || [];
  for (var i = 0; i < rels.length; i++) {
    if (rels[i].type === "cover_art" && rels[i].attributes) {
      return "https://uploads.mangadex.org/covers/" + manga.id + "/" + rels[i].attributes.fileName + (size || ".256.jpg");
    }
  }
  return null;
}

function listing(query) {
  return function (page) {
    var offset = (page - 1) * PAGE_SIZE;
    var data = api(
      "/manga?limit=" + PAGE_SIZE + "&offset=" + offset + "&includes[]=cover_art" + RATINGS +
        "&availableTranslatedLanguage[]=" + LANG + "&hasAvailableChapters=true" + query
    );
    return {
      novels: data.data.map(function (m) {
        return { title: title(m.attributes), url: "/title/" + m.id, cover: coverOf(m) };
      }),
      hasNextPage: offset + data.data.length < data.total,
    };
  };
}

function mangaId(url) {
  var m = /\/title\/([0-9a-f-]{36})/.exec(url);
  if (!m) throw new Error("not a MangaDex title url: " + url);
  return m[1];
}

function chapterId(url) {
  var m = /\/chapter\/([0-9a-f-]{36})/.exec(url);
  if (!m) throw new Error("not a MangaDex chapter url: " + url);
  return m[1];
}

function popularNovels(page) {
  return listing("&order[followedCount]=desc")(page);
}

function latestNovels(page) {
  return listing("&order[latestUploadedChapter]=desc")(page);
}

function searchNovels(query, page, filtersJson) {
  var filters = JSON.parse(filtersJson || "{}");
  var q = "&order[relevance]=desc";
  if (query) q += "&title=" + encodeURIComponent(query);
  if (filters.status) q += "&status[]=" + encodeURIComponent(filters.status);
  return listing(q)(page);
}

function novelDetails(url) {
  var m = api("/manga/" + mangaId(url) + "?includes[]=cover_art&includes[]=author&includes[]=artist").data;
  var a = m.attributes;
  var people = [];
  (m.relationships || []).forEach(function (r) {
    if ((r.type === "author" || r.type === "artist") && r.attributes && people.indexOf(r.attributes.name) < 0) {
      people.push(r.attributes.name);
    }
  });
  var desc = a.description || {};
  var status = { ongoing: "Ongoing", completed: "Completed", hiatus: "On hiatus", cancelled: "Cancelled" }[a.status];
  return {
    title: title(a),
    cover: coverOf(m, ".512.jpg"),
    author: people.join(", ") || null,
    description: desc.en || (function () { for (var k in desc) return desc[k]; return null; })(),
    genres: (a.tags || [])
      .filter(function (t) { return t.attributes && t.attributes.group === "genre"; })
      .map(function (t) { return t.attributes.name.en; }),
    status: status || null,
  };
}

function chapterList(url) {
  var id = mangaId(url);
  var out = [];
  var externalHost = null;
  var offset = 0;
  var total = 1;
  while (offset < total) {
    var data = api(
      "/manga/" + id + "/feed?limit=500&offset=" + offset + "&translatedLanguage[]=" + LANG +
        "&order[volume]=asc&order[chapter]=asc" + RATINGS
    );
    total = data.total;
    offset += data.data.length;
    if (data.data.length === 0) break;
    data.data.forEach(function (c) {
      var a = c.attributes;
      if (a.externalUrl || a.pages === 0) {
        if (a.externalUrl) externalHost = externalHost || host(a.externalUrl);
        return;
      }
      var name = (a.volume ? "Vol. " + a.volume + " " : "") + (a.chapter ? "Ch. " + a.chapter : "Oneshot");
      if (a.title) name += " - " + a.title;
      out.push({
        name: name,
        url: "/chapter/" + c.id,
        chapterNumber: a.chapter ? parseFloat(a.chapter) : -1,
        dateUpload: a.publishAt ? Date.parse(a.publishAt) : 0,
      });
    });
  }
  if (!out.length && externalHost) {
    throw new Error(
      "MangaDex doesn't host this title's English chapters: it's an official, licensed release, " +
        "published on " + externalHost + "."
    );
  }
  return out;
}

function chapterContent(url) {
  return "";
}

function host(url) {
  var m = /^https?:\/\/(?:www\.)?([^\/?#]+)/.exec(url);
  return m ? m[1] : "another site";
}

function pageList(url) {
  if (/^https?:/.test(url)) {
    throw new Error("This chapter is published on " + host(url) + ", not on MangaDex. Open it in the browser to read it there.");
  }
  var data = api("/at-home/server/" + chapterId(url));
  var base = data.baseUrl + "/data/" + data.chapter.hash + "/";
  return data.chapter.data.map(function (file) {
    return base + file;
  });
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
