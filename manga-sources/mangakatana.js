// MangaKatana (mangakatana.com): a large English manga catalogue, plain HTML, no Cloudflare.
// A Kizuna manga plugin.
//
// Site notes (selectors match Keiyoushi's MangaKatana extension):
//   * Lists: `div#book_list > div.item`, title `div.text > h3 > a`, cover `img`, next page
//     `a.next.page-numbers`. The site has no popularity order, so "Popular" lists the titles with
//     the most chapters (/manga/page/N?filter=1&order=numc); Latest is /page/N.
//   * Search: /page/N?search=...&search_by=book_name (a single exact hit can redirect straight to
//     the title page, which is then returned as the only result).
//   * Title page: `h1.heading`, `.author`, `.summary > p`, `.value.status`, `.genres > a`,
//     cover `div.media div.cover img`; chapters are `tr:has(.chapter)` rows (newest first) with
//     dates like "Jan-05-2024" in `.update_time`.
//   * Pages: a script holds `data-src', <arrayName>` and `var <arrayName>=['url', ...]`.
//
// URLs stored by the app are site paths ("/manga/tower-of-god.465").

Register(JSON.stringify({
  id: "mangakatana",
  name: "MangaKatana",
  lang: "en",
  baseUrl: "https://mangakatana.com",
  version: "1.0.0",
  kind: "manga",
  supportsLatest: true,
  iconUrl: "https://mangakatana.com/favicon.ico",
  filters: [],
}));

var BASE = "https://mangakatana.com";
var MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

function get(url) {
  return fetchApi(url, { headers: { Referer: BASE + "/" } }).text();
}

function rel(u) {
  return (u || "").trim().replace(/^https?:\/\/(www\.)?mangakatana\.com/i, "");
}

function cards(html) {
  var item = "div#book_list > div.item";
  var hrefs = Html.selectAllAttr(html, item + " div.text > h3 > a", "href");
  var titles = Html.selectAllText(html, item + " div.text > h3 > a");
  var covers = Html.selectAllAttr(html, item + " div.wrap_img img", "src");
  var out = [];
  for (var i = 0; i < hrefs.length; i++) {
    out.push({
      title: titles[i] || "Untitled",
      url: rel(hrefs[i]),
      cover: covers.length === hrefs.length ? covers[i] : null,
    });
  }
  return { novels: out, hasNextPage: Html.selectAttr(html, "a.next.page-numbers", "href") !== "" };
}

function popularNovels(page) {
  return cards(get(BASE + "/manga/page/" + page + "?filter=1&include_mode=and&chapters=1&order=numc"));
}

function latestNovels(page) {
  return cards(get(BASE + "/page/" + page));
}

function searchNovels(query, page, filtersJson) {
  if (!query) return popularNovels(page);
  var html = get(BASE + "/page/" + page + "?search=" + encodeURIComponent(query) + "&search_by=book_name");
  var r = cards(html);
  // One exact match: the site shows that title's page instead of a list.
  if (!r.novels.length && Html.selectText(html, "h1.heading")) {
    var url = rel(Html.selectAttr(html, "link[rel=canonical]", "href") || Html.selectAttr(html, "meta[property=\"og:url\"]", "content"));
    if (url) {
      r.novels = [{ title: Html.selectText(html, "h1.heading"), url: url, cover: Html.selectAttr(html, "div.media div.cover img", "src") || null }];
    }
  }
  return r;
}

function novelDetails(url) {
  var html = get(BASE + url);
  var status = Html.selectText(html, ".value.status");
  return {
    title: Html.selectText(html, "h1.heading"),
    cover: Html.selectAttr(html, "div.media div.cover img", "src") || null,
    author: Html.selectAllText(html, ".author").join(", ") || null,
    description: Html.selectAllText(html, ".summary > p").join("\n\n") || null,
    genres: Html.selectAllText(html, ".genres > a"),
    status: /Completed/.test(status) ? "Completed" : /Ongoing/.test(status) ? "Ongoing" : null,
  };
}

/** "Jan-05-2024" */
function parseDate(s) {
  var m = /([A-Za-z]{3})-(\d{1,2})-(\d{4})/.exec(s || "");
  if (!m || !(m[1].toLowerCase() in MONTHS)) return 0;
  return new Date(+m[3], MONTHS[m[1].toLowerCase()], +m[2]).getTime();
}

function chapterList(url) {
  var html = get(BASE + url);
  var row = "tr:has(.chapter)";
  var urls = Html.selectAllAttr(html, row + " .chapter a", "href");
  var names = Html.selectAllText(html, row + " .chapter a");
  var dates = Html.selectAllText(html, row + " .update_time");
  var out = [];
  for (var i = 0; i < urls.length; i++) {
    var name = names[i] || "Chapter";
    var num = /chapter\s*([\d.]+)/i.exec(name);
    out.push({
      name: name,
      url: rel(urls[i]),
      chapterNumber: num ? parseFloat(num[1]) : -1,
      dateUpload: dates.length === urls.length ? parseDate(dates[i]) : 0,
    });
  }
  return out.reverse(); // oldest first
}

function chapterContent(url) {
  return "";
}

function pageList(url) {
  var html = get(BASE + url);
  var name = /data-src['"],\s*(\w+)/.exec(html);
  if (!name) throw new Error("No pages found on this chapter.");
  var arr = new RegExp("var " + name[1] + "=\\[([^\\[]*)\\]").exec(html);
  var pages = [];
  var re = /'([^']*)'/g;
  var m;
  while (arr && (m = re.exec(arr[1]))) if (m[1]) pages.push(m[1]);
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
