/** A source's language as the translation models name it ("en-US" -> "en"); English when it isn't one. */
export function baseLanguage(lang: string | null | undefined): string {
  const l = (lang ?? "").toLowerCase();
  if (/^zh/.test(l)) return /hant|tw|hk|mo/.test(l) ? "zh-Hant" : "zh-Hans";
  const base = l.split(/[-_]/)[0];
  if (base === "fil") return "tl";
  if (base === "no") return "nb";
  return /^[a-z]{2,3}$/.test(base) && base !== "all" ? base : "en";
}
