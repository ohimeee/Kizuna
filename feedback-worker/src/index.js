// Kizuna feedback relay: the app's "Report a problem" form posts here, and this Worker opens the
// GitHub issue with a token that only Cloudflare holds (Worker secret GITHUB_TOKEN: a fine-grained
// token limited to this one repo, Issues read/write). The app never contains a key.
//
// Abuse limits: a per-IP rate limit (binding LIMITER), size caps, a honeypot field bots fill in,
// @mentions defused so a report can't ping people, and an "app-feedback" label on every issue.

const REPO = "ohimeee/Kizuna-Desktop";
const LIMITS = { title: 120, what: 5000, extra: 5000, env: 200 };

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};
const json = (status, data) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...cors } });

// "@someone" would notify that GitHub user; &#64; renders as @ without mentioning anyone
const defuse = (s) => String(s).replace(/@/g, "&#64;").trim();

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/report") return json(404, { error: "not found" });

    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const { success } = await env.LIMITER.limit({ key: ip });
    if (!success) return json(429, { error: "Too many reports in a short time. Please wait a minute and try again." });

    let r;
    try { r = await request.json(); } catch { return json(400, { error: "bad request" }); }
    if (r.website) return json(200, { ok: true }); // honeypot: people never see or fill this field

    const kind = r.kind === "idea" ? "idea" : "bug";
    const title = String(r.title || "").trim();
    const what = String(r.what || "").trim();
    const extra = String(r.extra || "").trim();
    const appEnv = String(r.env || "").trim();
    if (title.length < 3 || what.length < 3) return json(400, { error: "Please fill in a title and a description." });
    if (title.length > LIMITS.title || what.length > LIMITS.what || extra.length > LIMITS.extra || appEnv.length > LIMITS.env)
      return json(400, { error: "That report is too long." });

    const [h1, h2] = kind === "bug" ? ["What happened?", "Steps"] : ["The idea", "Why it would help"];
    const body = `**${h1}**\n${defuse(what)}\n\n**${h2}**\n${extra ? defuse(extra) : "_not given_"}\n\n---\n${defuse(appEnv)}\n_Sent from the app's report form._`;

    const gh = await fetch(`https://api.github.com/repos/${REPO}/issues`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "kizuna-feedback-relay",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ title: defuse(title), body, labels: [kind === "bug" ? "bug" : "enhancement", "app-feedback"] }),
    });
    if (!gh.ok) return json(502, { error: "Couldn't create the report right now. Please try again later." });
    const issue = await gh.json();
    return json(201, { ok: true, number: issue.number, url: issue.html_url });
  },
};
