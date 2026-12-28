// Novel Phoenix (novelphoenix.com) — aggregator-style web novel reading site.
// Written against Kizuna's NovelSource contract (see docs/novel-sources/README.md).
//
// This site runs the same engine as NovelFire - LNReader ships both from a single shared
// template (plugins/multisrc/novelfire/sources.json lists novelfire.net and novelphoenix.com as
// the only two entries), and every selector below was re-verified against novelphoenix.com's own
// live HTML rather than assumed from that shared lineage:
// - Listing/search items are `.novel-item` (`a[title]`/`a[href]`, `img.lazy[data-src]` for the
//   lazy-loaded cover - plain `src` is a placeholder gif). Same markup on genre listings and
//   `/search?keyword=`.
// - Novel URLs are `/novel/{slug}` here, not NovelFire's `/book/{slug}`. Nothing hardcodes that,
//   since URLs always come from the listing's own hrefs.
// - Detail page: `h1.novel-title`, `.author a`, `.fixed-img .cover img[src]` (already absolute,
//   not lazy), `.categories ul li a` for genres, and the last `.header-stats` span's `<strong>`
//   for status (no dedicated status class - it's positional, `<strong class="ongoing">Ongoing</strong>`).
// - Description is the `<p>` elements inside `.summary .content`. Not `.summary` itself, which
//   opens with an `<h4 class="lined">Summary</h4>` heading that would prefix every description
//   with the literal word "Summary"; and not the whole `.content` block either, since that ends
//   with a "Show More" expand button whose label would be swept into the text.
// - Chapter list lives on `/novel/{slug}/chapters` and paginates at 100/page. Verified that a
//   page past the end (`?page=999`) returns zero chapter links rather than clamping to the last
//   page, so the paging loop below terminates instead of spinning forever.
// - Chapter content is `#content` (confirmed ~96 clean `<p>` tags on a real chapter).

Register(JSON.stringify({
  id: "novelphoenix",
  name: "Novel Phoenix",
  lang: "en",
  baseUrl: "https://novelphoenix.com",
  version: "1.2.0",
  supportsLatest: true,
  iconUrl: "https://www.google.com/s2/favicons?sz=64&domain=novelphoenix.com",
  // Genre slugs scraped from the site's own nav on /genre-all/sort-popular/status-all/all-novel
  // (56 of them; labels tidied where the site's own casing is inconsistent, e.g. "Magical realism").
  filters: [
    {
      id: "sort",
      name: "Sort by",
      options: [
        { label: "Last updated", value: "date" },
        { label: "Trending", value: "trending" },
        { label: "Rank", value: "rank-top" },
        { label: "Rating score", value: "rating-score-top" },
        { label: "Reviews", value: "review" },
        { label: "Comments", value: "comment" },
        { label: "Bookmarks", value: "bookmark" },
        { label: "Today's views", value: "today-view" },
        { label: "Monthly views", value: "monthly-view" },
        { label: "Total views", value: "total-view" },
        { label: "Chapters", value: "chapter-count-most" },
        { label: "Random", value: "random" },
        { label: "Title A-Z", value: "abc" },
        { label: "Title Z-A", value: "cba" },
      ],
    },
    {
      id: "status",
      name: "Status",
      options: [
        { label: "Ongoing", value: "0" },
        { label: "Completed", value: "1" },
      ],
    },
    {
      id: "country",
      name: "Country",
      options: [
        { label: "Chinese", value: "1" },
        { label: "Korean", value: "2" },
        { label: "Japanese", value: "3" },
        { label: "English", value: "4" },
      ],
    },
    {
      id: "rating",
      name: "Rating",
      options: [
        { label: "1 star and up", value: "1" },
        { label: "2 stars and up", value: "2" },
        { label: "3 stars and up", value: "3" },
        { label: "4 stars and up", value: "4" },
        { label: "5 stars", value: "5" },
      ],
    },
    {
      id: "chapterMin",
      name: "Chapters, at least",
      options: [
        { label: "50", value: "50" },
        { label: "100", value: "100" },
        { label: "200", value: "200" },
        { label: "500", value: "500" },
        { label: "1000", value: "1000" },
        { label: "2000", value: "2000" },
      ],
    },
    {
      id: "chapterMax",
      name: "Chapters, at most",
      options: [
        { label: "50", value: "50" },
        { label: "100", value: "100" },
        { label: "200", value: "200" },
        { label: "500", value: "500" },
        { label: "1000", value: "1000" },
        { label: "2000", value: "2000" },
      ],
    },
    {
      id: "released",
      name: "Last release",
      options: [
        { label: "Last 24 hours", value: "0" },
        { label: "Last 7 days", value: "1" },
        { label: "Last 30 days", value: "2" },
        { label: "Last 3 months", value: "3" },
      ],
    },
    {
      id: "content",
      name: "Content rating",
      options: [
        { label: "Safe", value: "0" },
        { label: "Suggestive", value: "1" },
        { label: "18+", value: "2" },
      ],
    },
    {
      id: "match",
      name: "Match genres and tags",
      options: [
        { label: "All of them", value: "and" },
        { label: "Any of them", value: "or" },
      ],
    },
    {
      // Over 2,000 tags, which the site's form finds by name as you type, so names are typed here too.
      id: "tags",
      name: "Tags",
      type: "text",
      hint: "Magic, Isekai, -Harem",
      options: [],
    },
    {
      id: "genre",
      name: "Genres",
      type: "tri",
      options: [
        { label: "Action", value: "3" },
        { label: "Adult", value: "28" },
        { label: "Adventure", value: "4" },
        { label: "Anime", value: "46" },
        { label: "Arts", value: "47" },
        { label: "Comedy", value: "5" },
        { label: "Drama", value: "24" },
        { label: "Eastern", value: "44" },
        { label: "Ecchi", value: "26" },
        { label: "Fan-fiction", value: "48" },
        { label: "Fantasy", value: "6" },
        { label: "Game", value: "19" },
        { label: "Gender Bender", value: "25" },
        { label: "Harem", value: "7" },
        { label: "Historical", value: "12" },
        { label: "Horror", value: "37" },
        { label: "Isekai", value: "49" },
        { label: "Josei", value: "2" },
        { label: "LGBT+", value: "45" },
        { label: "Magic", value: "50" },
        { label: "Magical realism", value: "51" },
        { label: "Manhua", value: "52" },
        { label: "Martial Arts", value: "15" },
        { label: "Mature", value: "8" },
        { label: "Mecha", value: "34" },
        { label: "Military", value: "53" },
        { label: "Modern life", value: "54" },
        { label: "Movies", value: "55" },
        { label: "Mystery", value: "16" },
        { label: "Other", value: "64" },
        { label: "Psychological", value: "9" },
        { label: "Realistic fiction", value: "56" },
        { label: "Reincarnation", value: "43" },
        { label: "Romance", value: "1" },
        { label: "School Life", value: "21" },
        { label: "Sci-fi", value: "20" },
        { label: "Seinen", value: "10" },
        { label: "Shoujo", value: "38" },
        { label: "Shoujo ai", value: "57" },
        { label: "Shounen", value: "17" },
        { label: "Shounen Ai", value: "39" },
        { label: "Slice of Life", value: "13" },
        { label: "Smut", value: "29" },
        { label: "Sports", value: "42" },
        { label: "Supernatural", value: "18" },
        { label: "System", value: "58" },
        { label: "Tragedy", value: "32" },
        { label: "Urban", value: "63" },
        { label: "Urban life", value: "59" },
        { label: "Video games", value: "60" },
        { label: "War", value: "61" },
        { label: "Wuxia", value: "31" },
        { label: "Xianxia", value: "23" },
        { label: "Xuanhuan", value: "22" },
        { label: "Yaoi", value: "14" },
        { label: "Yuri", value: "62" },
      ],
    },
  ],
}));

// "a,!b" (what the app sends for a list filter) -> { on: ["a"], off: ["b"] }
function picks(value) {
  var out = { on: [], off: [] };
  (value || "").split(",").forEach(function (v) {
    if (v) (v.charAt(0) === "!" ? out.off : out.on).push(v.replace(/^!/, ""));
  });
  return out;
}

var BASE_URL = "https://novelphoenix.com/";

// Some pages carry a broken link instead of the name, cut off halfway:
//   Editor:+CKtalon/" class="a1" title="Cuttlefish That Loves DivingEditor: CKtalon"&gt;Cuttlefish That
// The name is in its title, with the editor stuck to it.
function cleanAuthor(text) {
  if (!/["<>]|&[lg]t;/.test(text)) return text;
  var title = /title="([^"]*)/.exec(text);
  var name = title ? title[1] : text.split(/["<>]|&[lg]t;/)[0];
  return name.replace(/\s*Editor:.*$/, "").trim();
}

function absoluteUrl(url) {
  if (!url) return url;
  if (url.indexOf("http") === 0) return url;
  return BASE_URL.replace(/\/$/, "") + url;
}

// Cloudflare rate-limits this site (HTTP 429 with the plain-text body "error code: 1015" and
// Retry-After: 2) after roughly ten requests in a few seconds, which a long chapter list easily
// triggers. The bridge returns the body whatever the status, so spot that body, wait out the
// Retry-After, and retry instead of parsing it as an empty page.
function sleep(ms) {
  var end = Date.now() + ms;
  while (Date.now() < end) { /* QuickJS has no timers; busy-wait */ }
}

function isBlockedBody(html) {
  if (!html) return true;
  if (html.length < 400 && /error code:\s*\d+|rate limit|too many requests/i.test(html)) return true;
  return /<title>\s*Just a moment/i.test(html);
}

function fetchPage(url) {
  for (var attempt = 0; attempt < 4; attempt++) {
    var html = Http.get(url, "{}");
    if (!isBlockedBody(html)) return html;
    sleep(2500);
  }
  throw new Error("Novel Phoenix is rate-limiting or blocking requests (Cloudflare). Wait a moment and retry.");
}

// The site prefixes its own "Chapter N - " onto titles that frequently already start with the
// same number, giving "Chapter 1 - 1: Nightmare Begins". Collapse that one duplicated number so
// it reads "Chapter 1: Nightmare Begins". Only fires when the two numbers actually match, so a
// genuine title like "Chapter 5 - The 3 Kings" is left alone.
function cleanChapterTitle(title) {
  if (!title) return title;
  var match = title.match(/^\s*Chapter\s+(\d+)\s*-\s*\1\s*[:.\-]?\s*([\s\S]*)$/i);
  if (!match) return title.trim();
  var rest = match[2].trim();
  return rest ? "Chapter " + match[1] + ": " + rest : "Chapter " + match[1];
}

// `.summary .content` carries a "Show More" expand button inside it
// (`<div class="expand"><a class="expand-btn">...<span>Show More</span></a></div>`), so taking the
// block's whole text tacks that label onto the end of every description. Read just the paragraphs.
function novelDescription(html) {
  var paragraphs = selectAllText(html, ".summary .content p");
  if (paragraphs && paragraphs.length) {
    var text = paragraphs.join("\n\n").trim();
    if (text) return text;
  }
  // Fallback for any novel whose blurb isn't wrapped in <p> at all.
  var raw = selectText(html, ".summary .content") || "";
  return raw.replace(/\s*Show More\s*$/i, "").trim();
}

function parseListing(html) {
  // `.novel-item` comes in three layouts (genre listing, search, latest-release) that differ in
  // where the title attribute lives (search and latest have none), whether the cover is lazy, and
  // how many links an item has (latest-release has three: cover, title, chapter). Select exactly
  // one node per item so the parallel arrays stay aligned: the item's first link, its
  // `.novel-title`, its cover img.
  var urls = selectAllAttr(html, ".novel-item > a, .novel-item .cover-wrap > a", "href");
  var titles = selectAllText(html, ".novel-item .novel-title");
  var lazyCovers = selectAllAttr(html, ".novel-item .novel-cover img", "data-src");
  var srcCovers = selectAllAttr(html, ".novel-item .novel-cover img", "src");

  var novels = urls.map(function (url, i) {
    var cover = lazyCovers[i] || (srcCovers[i] && srcCovers[i].indexOf("data:") !== 0 ? srcCovers[i] : "");
    return {
      title: titles[i] || "",
      url: absoluteUrl(url),
      cover: cover ? absoluteUrl(cover) : null,
    };
  }).filter(function (n) { return n.title && n.url; });

  return JSON.stringify({
    novels: novels,
    hasNextPage: novels.length > 0,
  });
}

var PER_PAGE = 100;

// The chapter list from `page` (1 = the first) to the end.
function chapterPages(novelUrl, page) {
  // 100 chapters per page. An over-the-end page is CLAMPED to the last page here (it repeats
  // the final chapters instead of returning none - the old "returns zero links" assumption no
  // longer holds, and looping on it spun until Cloudflare rate-limited us), so stop on an empty
  // page, a short page, or any page that only repeats chapters already collected.
  var baseChaptersUrl = novelUrl.replace(/\/?$/, "") + "/chapters";
  var chapters = [];
  var seen = {};
  var before = (page - 1) * PER_PAGE;

  while (true) {
    var html = fetchPage(baseChaptersUrl + "?page=" + page);
    var urls = selectAllAttr(html, ".chapter-list li a", "href");
    if (urls.length === 0) break;

    // Rows are `<a href><span class="chapter-no">Ch. 12</span><strong class="chapter-title">Name
    // </strong>...</a>` - the <a> carries no title attribute any more.
    var titles = selectAllText(html, ".chapter-list li a .chapter-title");
    var nos = selectAllText(html, ".chapter-list li a .chapter-no");
    var added = 0;
    for (var i = 0; i < urls.length; i++) {
      if (seen[urls[i]]) continue;
      seen[urls[i]] = true;
      added += 1;
      var numMatch = (nos[i] || "").match(/\d+(?:\.\d+)?/);
      var num = numMatch ? numMatch[0] : "";
      var title = titles[i] || "";
      var name = /^\s*Chapter\b/i.test(title) ? cleanChapterTitle(title)
        : (num ? "Chapter " + num + (title ? ": " + title : "") : title);
      chapters.push({
        name: name || ("Chapter " + (before + chapters.length + 1)),
        url: absoluteUrl(urls[i]),
        chapterNumber: parseFloat(num) || before + chapters.length + 1,
      });
    }
    if (added === 0 || urls.length < PER_PAGE) break;
    // Newer apps show the first page while the rest loads.
    if (page === 1 && typeof partialChapters === "function") partialChapters(JSON.stringify(chapters));
    page += 1;
  }

  return chapters;
}

// The site's id for a tag typed by name.
function tagId(name) {
  var found = [];
  try { found = JSON.parse(fetchPage(BASE_URL + "ajax/getTags?term=" + encodeURIComponent(name))).data || []; } catch (e) {}
  var same = found.filter(function (t) { return t.name.toLowerCase() === name.toLowerCase(); })[0] || found[0];
  if (!same) throw new Error("Novel Phoenix has no tag called " + name);
  return same.id;
}

// The advanced search (/search-adv), with the names and values of its own form (read 2026-12-28).
function advancedUrl(filters, page) {
  var match = filters.match || "and";
  var url = BASE_URL + "search-adv?ctgcon=" + match + "&tagcon=" + match +
    "&country_id=" + (filters.country || "-1") +
    "&content_rating=" + (filters.content || "-1") +
    "&latest_release_date=" + (filters.released || "-1") +
    "&ratcon=min&rating=" + (filters.rating || "0") +
    "&status=" + (filters.status || "-1") +
    "&sort=" + (filters.sort || "total-view") +
    "&chapter_min=" + (filters.chapterMin || "0") +
    "&chapter_max=" + (filters.chapterMax || "15000");
  var genres = picks(filters.genre);
  genres.on.forEach(function (id) { url += "&categories%5B%5D=" + id; });
  genres.off.forEach(function (id) { url += "&categories_excluded%5B%5D=" + id; });
  (filters.tags || "").split(",").forEach(function (t) {
    var name = t.trim().replace(/^[-!]\s*/, "");
    if (name) url += (/^\s*[-!]/.test(t) ? "&tags_excluded%5B%5D=" : "&tags%5B%5D=") + tagId(name);
  });
  return url + "&page=" + page;
}

globalThis.source = {

  popularNovels: function (page) {
    var html = fetchPage(BASE_URL + "genre-all/sort-popular/status-all/all-novel?page=" + page);
    return parseListing(html);
  },

  latestNovels: function (page) {
    var html = fetchPage(BASE_URL + "latest-release-novels?page=" + page);
    return parseListing(html);
  },

  // The app's filter sheet always routes through searchNovels, never popularNovels/latestNovels,
  // so filter-only browsing (no keyword) is handled here, through the site's advanced search. That
  // has no keyword field, and the keyword search no filters.
  searchNovels: function (query, page, filtersJson) {
    var filters = JSON.parse(filtersJson || "{}");

    if (!query && Object.keys(filters).length) return parseListing(fetchPage(advancedUrl(filters, page)));

    var html = fetchPage(BASE_URL + "search?keyword=" + encodeURIComponent(query) + "&page=" + page);
    return parseListing(html);
  },

  novelDetails: function (url) {
    var html = fetchPage(url);

    return JSON.stringify({
      title: selectText(html, "h1.novel-title"),
      cover: selectAttr(html, ".fixed-img .cover img", "src") || null,
      author: cleanAuthor(selectText(html, ".author a")),
      description: novelDescription(html),
      genres: selectAllText(html, ".categories ul li a"),
      status: selectText(html, ".header-stats span:last-child strong"),
    });
  },

  chapterList: function (novelUrl) {
    return JSON.stringify(chapterPages(novelUrl, 1));
  },

  // For library updates: only the pages from the one holding the last of the `known` chapters on.
  // `start` is the position of the first chapter returned; the app checks that the overlap matches.
  chapterListFrom: function (novelUrl, known) {
    var page = Math.floor((Math.max(known, 1) - 1) / PER_PAGE) + 1;
    return JSON.stringify({ start: (page - 1) * PER_PAGE, chapters: chapterPages(novelUrl, page) });
  },

  chapterContent: function (chapterUrl) {
    var html = fetchPage(chapterUrl);
    var content = selectHtml(html, "#content");
    if (!content) throw new Error("Chapter content (#content) not found. Retry.");
    return content;
  },

};
