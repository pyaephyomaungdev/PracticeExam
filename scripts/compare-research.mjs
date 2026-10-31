// Compare Exa vs native web search through OpenRouter on MATH 1201 topics.
// Uses the openrouter:web_search server tool (Responses API), the current non-deprecated surface.
// Usage: OPENROUTER_API_KEY=sk-or-... RESEARCH_MODEL=openai/gpt-4.1-nano node scripts/compare-research.mjs
const KEY = process.env.OPENROUTER_API_KEY;
if (!KEY) {
  console.error('Set OPENROUTER_API_KEY first.');
  process.exit(1);
}
const MODEL = process.env.RESEARCH_MODEL || 'google/gemini-2.5-flash-lite';

const TOPICS = [
  'MATH 1201 College Algebra domain and range of functions past exam questions',
  'MATH 1201 rational functions asymptotes past exam questions',
  'MATH 1201 logarithmic and exponential equations past exam questions',
  'MATH 1201 composition and inverse functions past exam questions',
  'MATH 1201 quadratic functions vertex and graph past exam questions'
];

const ENGINES = ['exa', 'native'];

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '?';
  }
}

function collectUrls(data) {
  const urls = [];
  for (const item of data.output ?? []) {
    if (item.type !== 'message') continue;
    for (const part of item.content ?? []) {
      for (const a of part.annotations ?? []) {
        if (a.type === 'url_citation' && a.url) urls.push(a.url);
      }
    }
  }
  return [...new Set(urls)];
}

async function run(topic, engine) {
  const t0 = Date.now();
  const res = await fetch('https://openrouter.ai/api/v1/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      input: `Find 3 real online past-exam or worked-problem sources about: ${topic}. Reply with a short list of titles and URLs.`,
      tools: [{ type: 'openrouter:web_search', parameters: { engine, max_results: 4 } }]
    })
  });
  const ms = Date.now() - t0;
  if (!res.ok) {
    return { engine, topic: topic.slice(0, 40), ms, error: `${res.status} ${(await res.text()).slice(0, 120)}` };
  }
  const data = await res.json();
  const urls = collectUrls(data);
  return {
    engine,
    topic: topic.slice(0, 40),
    ms,
    sources: urls.length,
    hosts: [...new Set(urls.map(hostOf))].slice(0, 5).join(', '),
    cost_usd: data.usage?.cost ?? 'n/a'
  };
}

console.log(`Model used: ${MODEL}  (run time ${new Date().toISOString()})`);
const rows = [];
for (const topic of TOPICS) {
  for (const engine of ENGINES) {
    rows.push(await run(topic, engine));
  }
}
console.table(rows);
console.log('\nCheck the hosts column by hand: are the sources real past-exam or worked-problem pages for that topic?');
