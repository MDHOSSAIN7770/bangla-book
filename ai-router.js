// Multi-Provider AI Failover Router for BANGLA BOOK (ANWAR AI & Desktop Helper)
// Auto-shifts seamlessly across FREE & configured AI providers whenever any hits quota/rate limit:
//   1. Google Gemini Free      (GEMINI_API_KEY)
//   2. Groq Llama 3.3 70B Free (GROQ_API_KEY)
//   3. DeepSeek API            (DEEPSEEK_API_KEY)
//   4. OpenRouter DeepSeek Free(OPENROUTER_API_KEY -> deepseek/deepseek-r1:free)
//   5. OpenRouter Llama Free   (OPENROUTER_API_KEY -> meta-llama/llama-3.3-70b-instruct:free)
//   6. OpenRouter Qwen Free    (OPENROUTER_API_KEY -> qwen/qwen-2.5-72b-instruct:free)
//   7. Built-in Smart Rules    (21 trained Q&As + server data search + WhatsApp fallback — NEVER fails!)

const { buildAutoTrainingSystemPrompt } = require('./ai-knowledge');

async function callOpenAiCompatible({ url, apiKey, model, prompt, systemPrompt, extraHeaders = {} }) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      ...extraHeaders,
    },
    body: JSON.stringify({
      model,
      messages: [
        ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
        { role: 'user', content: prompt },
      ],
      temperature: 0.6,
      max_tokens: 1024,
    }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const text = json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
  if (!text) throw new Error('Returned empty text');
  return String(text).trim();
}

const PROVIDERS = [
  {
    name: 'gemini',
    label: 'Google Gemini 3.8 Flash (Multi-Key Free)',
    enabled: () => Boolean(process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY_2 || process.env.GEMINI_API_KEY_3),
    async call(prompt, systemPrompt) {
      const keys = [
        process.env.GEMINI_API_KEY,
        process.env.GEMINI_API_KEY_2,
        process.env.GEMINI_API_KEY_3,
      ].filter(Boolean);
      const models = [
        process.env.GEMINI_MODEL,
        'gemini-3.8-flash',
        'gemini-2.5-flash',
      ].filter(Boolean);
      let lastErr = null;
      for (const key of keys) {
        for (const model of models) {
          try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
            const res = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                systemInstruction: systemPrompt ? { parts: [{ text: systemPrompt }] } : undefined,
                contents: [{ role: 'user', parts: [{ text: prompt }] }],
                generationConfig: { temperature: 0.6, maxOutputTokens: 1024 },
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
          } catch (err) {
            lastErr = err;
          }
        }
      }
      throw lastErr || new Error('All Gemini keys/models failed');
    },
  },
  {
    name: 'groq',
    label: 'Groq Free AI (GPT-OSS 120B / Qwen 3.8)',
    enabled: () => Boolean(process.env.GROQ_API_KEY),
    async call(prompt, systemPrompt) {
      const models = [
        process.env.GROQ_MODEL,
        'openai/gpt-oss-120b',
        'qwen/qwen3.8-27b',
        'openai/gpt-oss-20b',
      ].filter(Boolean);
      let lastErr = null;
      for (const model of models) {
        try {
          return await callOpenAiCompatible({
            url: 'https://api.groq.com/openai/v1/chat/completions',
            apiKey: process.env.GROQ_API_KEY,
            model,
            prompt,
            systemPrompt,
          });
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr || new Error('All Groq models failed');
    },
  },
  {
    name: 'deepseek',
    label: 'DeepSeek Chat',
    enabled: () => Boolean(process.env.DEEPSEEK_API_KEY),
    call(prompt, systemPrompt) {
      return callOpenAiCompatible({
        url: 'https://api.deepseek.com/chat/completions',
        apiKey: process.env.DEEPSEEK_API_KEY,
        model: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
        prompt,
        systemPrompt,
      });
    },
  },
  {
    name: 'openrouter-nemotron',
    label: 'OpenRouter Free AI (Nemotron 550B)',
    enabled: () => Boolean(process.env.OPENROUTER_API_KEY),
    call(prompt, systemPrompt) {
      return callOpenAiCompatible({
        url: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: process.env.OPENROUTER_API_KEY,
        model: process.env.OPENROUTER_MODEL || 'nvidia/nemotron-3-ultra-550b-a55b:free',
        prompt,
        systemPrompt,
        extraHeaders: {
          'HTTP-Referer': 'https://bangla-book-bd.web.app',
          'X-Title': 'BANGLA BOOK AI',
        },
      });
    },
  },
  {
    name: 'openrouter-gemma',
    label: 'OpenRouter Free AI (Gemma 4 31B)',
    enabled: () => Boolean(process.env.OPENROUTER_API_KEY),
    call(prompt, systemPrompt) {
      return callOpenAiCompatible({
        url: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: process.env.OPENROUTER_API_KEY,
        model: process.env.OPENROUTER_GEMMA_MODEL || 'google/gemma-4-31b-it:free',
        prompt,
        systemPrompt,
        extraHeaders: {
          'HTTP-Referer': 'https://bangla-book-bd.web.app',
          'X-Title': 'BANGLA BOOK AI',
        },
      });
    },
  },
  {
    name: 'openrouter-glm',
    label: 'OpenRouter Free AI (GLM 5.3)',
    enabled: () => Boolean(process.env.OPENROUTER_API_KEY),
    call(prompt, systemPrompt) {
      return callOpenAiCompatible({
        url: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: process.env.OPENROUTER_API_KEY,
        model: process.env.OPENROUTER_GLM_MODEL || 'z-ai/glm-5.3:free',
        prompt,
        systemPrompt,
        extraHeaders: {
          'HTTP-Referer': 'https://bangla-book-bd.web.app',
          'X-Title': 'BANGLA BOOK AI',
        },
      });
    },
  },
];

async function generateWithFailover(
  prompt,
  { systemPrompt = '', fallbackFn = null, learnedQa = [], includeRules = true, role = 'assistant' } = {}
) {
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
      return { ok: true, provider: p.name, label: p.label, text, errors };
    } catch (err) {
      errors.push(`${p.name}: ${err.message}`);
      console.warn(`[AI Router] ${p.name} failed -> shifting to next AI:`, err.message);
    }
  }
  if (typeof fallbackFn === 'function') {
    return { ok: true, provider: 'built-in-rules', label: 'Built-in Smart Rules', text: fallbackFn(prompt), errors };
  }
  return { ok: false, provider: 'none', label: 'None', text: '', errors };
}

function getConfiguredProviders() {
  return PROVIDERS.map((p) => ({ name: p.name, label: p.label, configured: p.enabled() }));
}

module.exports = { generateWithFailover, getConfiguredProviders };
