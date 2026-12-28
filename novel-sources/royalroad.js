// Royal Road (royalroad.com) — original web fiction, free to read, not translated/scanlated
// content. Written independently against Kizuna's NovelSource contract (see
// docs/novel-sources/README.md) — not a copy of any LNReader plugin.
//
// Selectors verified against real page source (fetched via curl with a browser UA, since a
// plain WebFetch got Cloudflare-blocked) after the first on-device test came back empty:
// - Listing items are `.fiction-list-item > figure > a > img`, not a direct `<a>` child of the
//   item as first assumed — and there's a second, duplicate-href `<a>` around the title text
//   (inside `h2.fiction-title`) that would've thrown off the parallel title/url/cover arrays if
//   selected too, so the figure/img path is deliberately the more specific one.
// - The novel detail page has no `img.thumbnail` — the cover comes from a `window.fictionCover =
//   "..."` JS variable instead, extracted the same way chapterList already reads
//   `window.chapters`.
// Everything else (title/author/description/genres/status/chapter-list selectors) matched the
// original guess exactly.
//
// Filters: the fields of the site's own advanced search (/fictions/search?advanced=true), read from
// that form on 2026-12-28. Genres, tags and content warnings are all tags: `tagsAdd` (must have, all of
// them) and `tagsRemove` (must not have), repeated once per tag; `status` repeats too.

Register(JSON.stringify({
  id: "royalroad",
  name: "Royal Road",
  lang: "en",
  baseUrl: "https://www.royalroad.com",
  version: "1.3.0",
  supportsLatest: true,
  iconUrl: "https://www.google.com/s2/favicons?sz=64&domain=royalroad.com",
  filters: [
    {
      id: "orderBy",
      name: "Sort by",
      options: [
        { label: "Relevance", value: "relevance" },
        { label: "Popularity", value: "popularity" },
        { label: "Average rating", value: "rating" },
        { label: "Last update", value: "last_update" },
        { label: "Release date", value: "release_date" },
        { label: "Followers", value: "followers" },
        { label: "Number of pages", value: "length" },
        { label: "Views", value: "views" },
        { label: "Title", value: "title" },
        { label: "Author", value: "author" },
      ],
    },
    {
      id: "dir",
      name: "Order",
      options: [
        { label: "Descending", value: "desc" },
        { label: "Ascending", value: "asc" },
      ],
    },
    {
      id: "type",
      name: "Type",
      options: [
        { label: "Original", value: "original" },
        { label: "Fan fiction", value: "fanfiction" },
      ],
    },
    {
      id: "minRating",
      name: "Rating",
      options: [
        { label: "3 and up", value: "3" },
        { label: "3.5 and up", value: "3.5" },
        { label: "4 and up", value: "4" },
        { label: "4.5 and up", value: "4.5" },
      ],
    },
    {
      id: "minPages",
      name: "Pages, at least",
      options: [
        { label: "50", value: "50" },
        { label: "100", value: "100" },
        { label: "250", value: "250" },
        { label: "500", value: "500" },
        { label: "1 000", value: "1000" },
        { label: "2 000", value: "2000" },
        { label: "5 000", value: "5000" },
      ],
    },
    {
      id: "maxPages",
      name: "Pages, at most",
      options: [
        { label: "100", value: "100" },
        { label: "250", value: "250" },
        { label: "500", value: "500" },
        { label: "1 000", value: "1000" },
        { label: "2 000", value: "2000" },
        { label: "5 000", value: "5000" },
      ],
    },
    {
      id: "author",
      name: "Author",
      type: "text",
      hint: "Author name",
      options: [],
    },
    {
      id: "status",
      name: "Status",
      type: "multi",
      options: [
        { label: "Ongoing", value: "ONGOING" },
        { label: "Completed", value: "COMPLETED" },
        { label: "Hiatus", value: "HIATUS" },
        { label: "Stub", value: "STUB" },
        { label: "Dropped", value: "DROPPED" },
        { label: "Inactive", value: "INACTIVE" },
      ],
    },
    {
      id: "genre",
      name: "Genres",
      type: "tri",
      options: [
        { label: "Action", value: "action" },
        { label: "Adventure", value: "adventure" },
        { label: "Comedy", value: "comedy" },
        { label: "Contemporary", value: "contemporary" },
        { label: "Drama", value: "drama" },
        { label: "Fantasy", value: "fantasy" },
        { label: "Historical", value: "historical" },
        { label: "Horror", value: "horror" },
        { label: "Mystery", value: "mystery" },
        { label: "Psychological", value: "psychological" },
        { label: "Romance", value: "romance_main" },
        { label: "Satire", value: "satire" },
        { label: "Sci-fi", value: "sci_fi" },
        { label: "Short Story", value: "one_shot" },
        { label: "Thriller", value: "thriller" },
        { label: "Tragedy", value: "tragedy" },
      ],
    },
    {
      id: "tags",
      name: "Tags",
      type: "tri",
      options: [
        { label: "Anti-Hero Lead", value: "anti-hero_lead" },
        { label: "Anti-Villain Lead", value: "antivillain_lead" },
        { label: "Apocalypse", value: "apocalypse" },
        { label: "Artificial Intelligence", value: "artificial_intelligence" },
        { label: "Attractive Lead", value: "attractive_lead" },
        { label: "Chivalry", value: "chivalry" },
        { label: "Competing Love Interest", value: "competing_love" },
        { label: "Cozy", value: "cozy" },
        { label: "Crafting", value: "crafting" },
        { label: "Cultivation", value: "cultivation" },
        { label: "Cyberpunk", value: "cyberpunk" },
        { label: "Deck Building", value: "deck_building" },
        { label: "Dungeon Core", value: "dungeon_core" },
        { label: "Dungeon Crawler", value: "dungeon_crawler" },
        { label: "Dystopia", value: "dystopia" },
        { label: "Female Lead", value: "female_lead" },
        { label: "First Contact", value: "first_contact" },
        { label: "GameLit", value: "gamelit" },
        { label: "Gender Bender", value: "gender_bender" },
        { label: "Genetically Engineered", value: "genetically_engineered" },
        { label: "Grimdark", value: "grimdark" },
        { label: "Hard Sci-fi", value: "hard_sci-fi" },
        { label: "High Fantasy", value: "high_fantasy" },
        { label: "Kingdom Building", value: "kingdom_building" },
        { label: "Lesbian Romance", value: "lesbian_romance" },
        { label: "LitRPG", value: "litrpg" },
        { label: "Local Protagonist", value: "local_protagonist" },
        { label: "Low Fantasy", value: "low_fantasy" },
        { label: "Magic", value: "magic" },
        { label: "Magical Girl", value: "magical_girl" },
        { label: "Magitech", value: "magitech" },
        { label: "Male Gay Romance", value: "gay_romance" },
        { label: "Male Lead", value: "male_lead" },
        { label: "Martial Arts", value: "martial_arts" },
        { label: "Mecha", value: "mecha" },
        { label: "Modern Knowledge", value: "modern_knowledge" },
        { label: "Monster Evolution", value: "monster_evolution" },
        { label: "Multiple Lead Characters", value: "multiple_lead" },
        { label: "Multiple Lovers", value: "harem" },
        { label: "Mythos", value: "mythos" },
        { label: "Non-Human Lead", value: "non-human_lead" },
        { label: "Non-Humanoid Lead", value: "nonhumanoid_lead" },
        { label: "Otome", value: "otome" },
        { label: "Portal Fantasy / Isekai", value: "summoned_hero" },
        { label: "Post Apocalyptic", value: "post_apocalyptic" },
        { label: "Progression", value: "progression" },
        { label: "Reader Interactive", value: "reader_interactive" },
        { label: "Reincarnation", value: "reincarnation" },
        { label: "Romance Subplot", value: "romance" },
        { label: "Ruling Class", value: "ruling_class" },
        { label: "School Life", value: "school_life" },
        { label: "Secret Identity", value: "secret_identity" },
        { label: "Slice of Life", value: "slice_of_life" },
        { label: "Soft Sci-fi", value: "soft_sci-fi" },
        { label: "Space Opera", value: "space_opera" },
        { label: "Sports", value: "sports" },
        { label: "Steampunk", value: "steampunk" },
        { label: "Strategy", value: "strategy" },
        { label: "Strong Lead", value: "strong_lead" },
        { label: "Super Heroes", value: "super_heroes" },
        { label: "Supernatural", value: "supernatural" },
        { label: "Survival", value: "survival" },
        { label: "System Invasion", value: "system_invasion" },
        { label: "Technologically Engineered", value: "technologically_engineered" },
        { label: "Time Loop", value: "loop" },
        { label: "Time Travel", value: "time_travel" },
        { label: "Tower", value: "tower" },
        { label: "Urban Fantasy", value: "urban_fantasy" },
        { label: "Villainous Lead", value: "villainous_lead" },
        { label: "Virtual Reality", value: "virtual_reality" },
        { label: "War and Military", value: "war_and_military" },
        { label: "Wuxia", value: "wuxia" },
      ],
    },
    {
      // The site keeps these with the tags: same parameters.
      id: "warnings",
      name: "Content warnings",
      type: "tri",
      options: [
        { label: "AI-Assisted", value: "ai_assisted" },
        { label: "AI-Generated Content", value: "ai_generated" },
        { label: "AI-Translated", value: "ai_translated" },
        { label: "Graphic Violence", value: "graphic_violence" },
        { label: "Profanity", value: "profanity" },
        { label: "Sensitive Content", value: "sensitive" },
        { label: "Sexual Content", value: "sexuality" },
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

function parseListing(html) {
  var urls = selectAllAttr(html, ".fiction-list-item figure a", "href");
  var titles = selectAllAttr(html, ".fiction-list-item figure img", "alt");
  var covers = selectAllAttr(html, ".fiction-list-item figure img", "src");

  var novels = urls.map(function (url, i) {
    return {
      title: titles[i] || "",
      url: url.indexOf("http") === 0 ? url : "https://www.royalroad.com" + url,
      cover: covers[i] || null,
    };
  }).filter(function (n) { return n.title && n.url; });

  return JSON.stringify({
    novels: novels,
    hasNextPage: novels.length > 0,
  });
}

function parseChapterList(html) {
  var match = html.match(/window\.chapters\s*=\s*(\[[\s\S]*?\]);/);
  if (!match) return JSON.stringify([]);

  var chapters;
  try {
    chapters = JSON.parse(match[1]);
  } catch (e) {
    return JSON.stringify([]);
  }

  return JSON.stringify(chapters.map(function (ch, i) {
    var url = ch.url || "";
    return {
      name: ch.title || ("Chapter " + (i + 1)),
      url: url.indexOf("http") === 0 ? url : "https://www.royalroad.com" + url,
      chapterNumber: (ch.order != null ? ch.order : i) + 1,
      dateUpload: ch.date ? Date.parse(ch.date) || 0 : 0,
    };
  }));
}

globalThis.source = {

  popularNovels: function (page) {
    var html = Http.get("https://www.royalroad.com/fictions/search?page=" + page, "{}");
    return parseListing(html);
  },

  latestNovels: function (page) {
    var html = Http.get(
      "https://www.royalroad.com/fictions/search?page=" + page + "&orderBy=last_update",
      "{}",
    );
    return parseListing(html);
  },

  searchNovels: function (query, page, filtersJson) {
    var filters = JSON.parse(filtersJson || "{}");
    var url = "https://www.royalroad.com/fictions/search?title=" + encodeURIComponent(query) + "&page=" + page;
    ["genre", "tags", "warnings"].forEach(function (id) {
      var tags = picks(filters[id]);
      tags.on.forEach(function (t) { url += "&tagsAdd=" + encodeURIComponent(t); });
      tags.off.forEach(function (t) { url += "&tagsRemove=" + encodeURIComponent(t); });
    });
    picks(filters.status).on.forEach(function (v) { url += "&status=" + encodeURIComponent(v); });
    ["author", "type", "minRating", "minPages", "maxPages", "orderBy", "dir"].forEach(function (id) {
      if (filters[id]) url += "&" + id + "=" + encodeURIComponent(filters[id]);
    });

    var html = Http.get(url, "{}");
    return parseListing(html);
  },

  novelDetails: function (url) {
    var html = Http.get(url, "{}");
    var statuses = selectAllText(html, ".label-sm");
    var rawStatus = statuses.length > 1 ? statuses[1] : (statuses[0] || "");
    var coverMatch = html.match(/window\.fictionCover\s*=\s*"([^"]*)"/);

    return JSON.stringify({
      title: selectText(html, "h1"),
      cover: coverMatch ? coverMatch[1] : null,
      author: selectText(html, "a[href^='/profile/']"),
      description: selectText(html, ".description"),
      genres: selectAllText(html, ".tags a"),
      status: rawStatus,
    });
  },

  chapterList: function (novelUrl) {
    var html = Http.get(novelUrl, "{}");
    return parseChapterList(html);
  },

  chapterContent: function (chapterUrl) {
    var html = Http.get(chapterUrl, "{}");
    return selectHtml(html, ".chapter-content");
  },

};
