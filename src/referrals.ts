import { pages } from "./seo";

const services = new Map([
  ["chatgpt.com", "ChatGPT"], ["chat.openai.com", "ChatGPT"],
  ["perplexity.ai", "Perplexity"], ["claude.ai", "Claude"],
  ["gemini.google.com", "Gemini"], ["copilot.microsoft.com", "Copilot"],
]);

function referralSource(request: Request, url: URL) {
  const referrer = request.headers.get("Referer");
  if (referrer && URL.canParse(referrer)) {
    const source = services.get(new URL(referrer).hostname.replace(/^www\./, ""));
    if (source) return source;
  }
  const tag = url.searchParams.get("utm_source")?.toLowerCase();
  return tag && services.get(tag);
}

export async function countReferral(request: Request, db: D1Database) {
  const url = new URL(request.url);
  if (!Object.hasOwn(pages, url.pathname) || /bot|crawler|spider/i.test(request.headers.get("User-Agent") ?? "")) return;
  const source = referralSource(request, url);
  if (!source) return;

  // De live e-mailmodus draait ook zonder de migraties van het aanmeldsysteem.
  // Bewaar alleen een teller, nooit de oorspronkelijke URL, zoekparameters of bezoeker.
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS ai_referrals (
      day TEXT NOT NULL, source TEXT NOT NULL, page TEXT NOT NULL,
      visits INTEGER NOT NULL, PRIMARY KEY (day, source, page)
    )`),
    db.prepare(`INSERT INTO ai_referrals (day, source, page, visits)
      VALUES (date('now'), ?, ?, 1)
      ON CONFLICT(day, source, page) DO UPDATE SET visits = visits + 1`).bind(source, url.pathname),
  ]);
}
