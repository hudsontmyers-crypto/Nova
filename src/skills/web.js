// Everything here is a link the browser opens. No scraping, no stored
// shopping credentials — Nova gets you to the page with the query filled in.

export function searchUrl(query) {
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

export function amazonSearchUrl(query) {
  return `https://www.amazon.com/s?k=${encodeURIComponent(query)}`;
}

export function amazonCartUrl(asin, quantity = 1) {
  return `https://www.amazon.com/gp/aws/cart/add.html?ASIN.1=${encodeURIComponent(asin)}&Quantity.1=${quantity}`;
}

export function gmailComposeUrl({ to = [], cc = [], subject = "", body = "" }) {
  const params = new URLSearchParams({ view: "cm", fs: "1", su: subject, body });
  if (to.length) params.set("to", to.join(","));
  if (cc.length) params.set("cc", cc.join(","));
  return `https://mail.google.com/mail/?${params}`;
}

export async function fetchAnswer(query) {
  // DuckDuckGo's instant-answer endpoint: no key, no rate limit worth worrying
  // about, and it returns a one-liner Nova can just say out loud.
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
  const res = await fetch(url, { headers: { "User-Agent": "Nova/1.0" } });
  if (!res.ok) return null;
  const data = await res.json();
  const summary = data.AbstractText || data.Answer || data.Definition || "";
  const related = (data.RelatedTopics || [])
    .map((t) => t.Text)
    .filter(Boolean)
    .slice(0, 3);
  if (!summary && !related.length) return null;
  return { summary, related, source: data.AbstractURL || data.DefinitionURL || "" };
}
