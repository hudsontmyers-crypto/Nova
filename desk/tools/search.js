// Free, key-free lookup so Nova can answer questions about things newer or more
// specific than the model's own training data. DuckDuckGo's Instant Answer API
// and Wikipedia's API are both open and unauthenticated.
const TIMEOUT_MS = 8000;

async function getJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "Nova-Desk/1.0 (personal assistant)" },
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function duckDuckGo(query) {
  const data = await getJson(
    `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`
  );
  if (!data) return [];

  const results = [];
  if (data.AbstractText) {
    results.push({
      source: data.AbstractSource || "DuckDuckGo",
      title: data.Heading || query,
      snippet: data.AbstractText,
      url: data.AbstractURL || "",
    });
  }
  for (const topic of data.RelatedTopics || []) {
    // Related topics are either entries or nested groups of entries.
    const entries = topic.Topics || [topic];
    for (const entry of entries) {
      if (entry.Text) {
        results.push({ source: "DuckDuckGo", title: entry.Text.split(" - ")[0], snippet: entry.Text, url: entry.FirstURL || "" });
      }
      if (results.length >= 5) return results;
    }
  }
  return results;
}

async function wikipedia(query) {
  const search = await getJson(
    `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=2&format=json&origin=*`
  );
  const hits = search?.query?.search || [];
  const results = [];
  for (const hit of hits) {
    const summary = await getJson(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(hit.title.replace(/ /g, "_"))}`
    );
    if (summary?.extract) {
      results.push({
        source: "Wikipedia",
        title: summary.title,
        snippet: summary.extract,
        url: summary.content_urls?.desktop?.page || "",
      });
    }
  }
  return results;
}

export async function webSearch(query) {
  const term = String(query || "").trim();
  if (!term) throw new Error("web_search needs a query.");

  const [ddg, wiki] = await Promise.all([duckDuckGo(term), wikipedia(term)]);
  const results = [...ddg, ...wiki].slice(0, 6);

  if (!results.length) {
    return {
      query: term,
      results: [],
      note: "No results came back from the free search sources. Answer from your own knowledge and say it's unverified.",
    };
  }
  return { query: term, results };
}
