// Multi-Provider AI Failover Router for BANGLA BOOK (ANWAR AI)
// Automatically shifts between free/configured AI providers if one hits quota or rate limit:
//   1. Google Gemini API  (GEMINI_API_KEY)
//   2. Groq API           (GROQ_API_KEY)
//   3. OpenRouter API     (OPENROUTER_API_KEY)
//   4. Built-in fallback  (caller supplies rule-based reply — never fails!)

const { buildAutoTrainingSystemPrompt } = require('./ai-knowledge');

const PROVIDERS = [
  {
    name: 'gemini',
    enabled: () => Boolean(process.env.GEMINI_API_KEY),
    async call(prompt, systemPrompt) {
      const key = process.env.GEMINI_API_KEY;
      const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: systemPrompt ? { parts: [{ text: systemPrompt }] } : undefined,
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.7, maxOutputTokens: 1024 },
        }),
      });
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
      const json = await res.json();
      const text =
        json &&
        json.candidates &&
        json.candidates[0] &&
        json.candidates[0].content &&
        json.candidates[0].content.parts &&
        json.candidates[0].content.parts.map((p) => p.text || '').join('').trim();
      if (!text) throw new Error('Gemini returned empty text');
      return text;
    },
  },
  {
    name: 'groq',
    enabled: () => Boolean(process.env.GROQ_API_KEY),
    async call(prompt, systemPrompt) {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
        },
        body: JSON.stringify({
          model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
          messages: [
            ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
            { role: 'user', content: prompt },
          ],
          temperature: 0.7,
          max_tokens: 1024,
        }),
      });
      if (!res.ok) throw new Error(`Groq HTTP ${res.status}`);
      const json = await res.json();
      const text = json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
      if (!text) throw new Error('Groq returned empty text');
      return String(text).trim();
    },
  },
  {
    name: 'openrouter',
    enabled: () => Boolean(process.env.OPENROUTER_API_KEY),
    async call(prompt, systemPrompt) {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'HTTP-Referer': 'https://bangla-book-bd.web.app',
          'X-Title': 'BANGLA BOOK AI',
        },
        body: JSON.stringify({
          model: process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free',
          messages: [
            ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
            { role: 'user', content: prompt },
          ],
          temperature: 0.7,
          max_tokens: 1024,
        }),
      });
      if (!res.ok) throw new Error(`OpenRouter HTTP ${res.status}`);
      const json = await res.json();
      const text = json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
      if (!text) throw new Error('OpenRouter returned empty text');
      return String(text).trim();
    },
  },
];

async function generateWithFailover(prompt, { systemPrompt = '', fallbackFn = null, learnedQa = [], includeRules = true, role = 'assistant' } = {}) {
  const effectiveSystemPrompt =
    systemPrompt && !includeRules
      ? systemPrompt
      : systemPrompt
        ? `${systemPrompt}\n\n${buildAutoTrainingSystemPrompt(learnedQa, { role })}`
        : buildAutoTrainingSystemPrompt(learnedQa, { role });
  const errors = [];
  for (const p of PROVIDERS) {
    if (!p.enabled()) continue;
    try {
      const text = await p.call(prompt, effectiveSystemPrompt);
      return { ok: true, provider: p.name, text, errors };
    } catch (err) {
      errors.push(`${p.name}: ${err.message}`);
      console.warn(`[AI Router] ${p.name} failed -> shifting to next provider:`, err.message);
    }
  }
  if (typeof fallbackFn === 'function') {
    return { ok: true, provider: 'built-in-rules', text: fallbackFn(prompt), errors };
  }
  return { ok: false, provider: 'none', text: '', errors };
}

function getConfiguredProviders() {
  return PROVIDERS.map((p) => ({ name: p.name, configured: p.enabled() }));
}

module.exports = { generateWithFailover, getConfiguredProviders };
