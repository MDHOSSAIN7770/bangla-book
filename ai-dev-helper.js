// Standalone PC AI Developer Helper for BANGLA BOOK
// Runs automatically on Windows startup OR via Desktop icon: "BANGLA BOOK AI Helper"
// Connected to ALL free AI providers with auto-failover:
//   Gemini -> Groq (Llama 3.3 70B) -> DeepSeek -> OpenRouter (DeepSeek R1 / Llama / Qwen Free) -> Built-in Rules
// Automatically loads BANGLA-BOOK-AI-RULES.md + live site snapshot so every AI instantly understands the whole app!

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { execSync } = require('child_process');
const { generateWithFailover, getConfiguredProviders } = require('./ai-router');
const aiKnowledge = require('./ai-knowledge');

const MASTER_DATA_PATH = 'I:\\BANGLA BOOK\\USER DATA\\USER DATA.json';

// Load .env if present (zero dependency)
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (!process.env[key]) process.env[key] = val;
    }
  }
}

function loadLiveSiteContext() {
  try {
    if (!fs.existsSync(MASTER_DATA_PATH)) {
      return { raw: null, summary: 'Master JSON not found at ' + MASTER_DATA_PATH };
    }
    const raw = JSON.parse(fs.readFileSync(MASTER_DATA_PATH, 'utf8'));
    const users = Array.isArray(raw.users) ? raw.users : [];
    const posts = Array.isArray(raw.posts) ? raw.posts : [];
    const powerPosts = Array.isArray(raw.powerPosts) ? raw.powerPosts : [];
    const messages = Array.isArray(raw.messages) ? raw.messages : [];
    const learnedQa = Array.isArray(raw.botLearnedQa) ? raw.botLearnedQa : [];
    const summary = [
      '=== LIVE BANGLA BOOK SITE SNAPSHOT ===',
      `Live Hosting URL: https://bangla-book-bd.web.app`,
      `GitHub Repo: https://github.com/MDHOSSAIN7770/bangla-book (main)`,
      `Total Registered Users: ${users.length} (all active)`,
      `Total FEED/OWN Posts: ${posts.length}`,
      `Total POWER Posts: ${powerPosts.length} (permanent, never auto-deleted)`,
      `Total Messenger Messages: ${messages.length} (kept 5 years)`,
      `Auto-Trained Q&A Memory: ${learnedQa.length} entries`,
      `Retention: FEED 90d | OWN 180d | POWER & Other Pages Permanent`,
      `Daily Limits (non-Admin, 24h reset): Add Friend 10 | Like/Share/Comment 10 | Posts 3 | Admin Unlimited`,
      `Limit Message: "YOUR LIMITE IS FINISHED FOR TODAY"`,
      `WhatsApp Fallback: +8801758871568`,
    ].join('\n');
    return { raw, summary, learnedQa };
  } catch (err) {
    return { raw: null, summary: 'Could not read live site data: ' + err.message, learnedQa: [] };
  }
}

function buildLiveSystemPrompt() {
  const ctx = loadLiveSiteContext();
  return `${aiKnowledge.buildAutoTrainingSystemPrompt(ctx.learnedQa || [], { role: 'developer' })}\n\nIMPORTANT DISPLAY RULE: You are running inside a Windows CMD terminal that cannot render Bengali Unicode font glyphs (they appear as boxes). Therefore ALWAYS reply in crisp, clear English (or Banglish using English letters if the user asks in Bangla) so every word is 100% readable!\n\n${ctx.summary}`;
}

const initialCtx = loadLiveSiteContext();
console.log('==================================================================');
console.log('  BANGLA BOOK — Multi-AI Desktop Helper (Auto-Failover + Live Data)');
console.log('==================================================================');
console.log('Configured AI Chain:');
for (const p of getConfiguredProviders()) {
  console.log(`  - ${p.label}: ${p.configured ? 'READY' : 'NOT SET (add key in .env)'}`);
}
console.log('  - Built-in Rules & 21 Q&As: ALWAYS READY');
console.log('\n' + initialCtx.summary);
console.log('\nCommands:');
console.log('  check   -> Syntax-check server.js, public/app.js, ai-router.js, ai-knowledge.js');
console.log('  status  -> Show git status & latest commits');
console.log('  sync    -> Reload live site stats & verify auto-trained Q&As');
console.log('  deploy  -> Deploy public/ to https://bangla-book-bd.web.app');
console.log('  key <API_KEY> -> Instantly save & activate ANY Gemini/Groq/DeepSeek/OpenRouter key in .env');
console.log('  exit    -> Quit');
console.log('  Or type ANY question in Bangla or English — auto-switches AI if limit hits!\n');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: 'BANGLA-BOOK-AI> ' });
rl.prompt();

function saveApiKeyToEnv(varName, keyVal) {
  const cleanKey = String(keyVal || '').trim();
  if (!cleanKey) return false;
  let lines = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8').split(/\r?\n/) : [];
  let updated = false;
  lines = lines.map((line) => {
    if (line.trim().startsWith(`${varName}=`)) {
      updated = true;
      return `${varName}=${cleanKey}`;
    }
    return line;
  });
  if (!updated) lines.push(`${varName}=${cleanKey}`);
  fs.writeFileSync(envPath, lines.filter((l, i, arr) => i < arr.length - 1 || l !== '').join('\n') + '\n', 'utf8');
  process.env[varName] = cleanKey;
  return true;
}

function detectApiKeyVarName(rawKey) {
  const k = String(rawKey || '').trim();
  if (/^AIza[A-Za-z0-9_-]{20,}$/.test(k)) return 'GEMINI_API_KEY';
  if (/^gsk_[A-Za-z0-9_-]{20,}$/.test(k)) return 'GROQ_API_KEY';
  if (/^sk-or-[A-Za-z0-9_-]{20,}$/.test(k)) return 'OPENROUTER_API_KEY';
  if (/^sk-[A-Za-z0-9_-]{20,}$/.test(k)) return 'DEEPSEEK_API_KEY';
  return '';
}

rl.on('line', async (rawInput) => {
  const input = rawInput.trim();
  if (!input) { rl.prompt(); return; }
  if (input === 'exit' || input === 'quit') { rl.close(); return; }

  try {
    // Allow pasting a raw API key OR "key VAR=VALUE" / "key VALUE" to save & activate immediately!
    const autoVar = detectApiKeyVarName(input);
    if (autoVar || input.toLowerCase().startsWith('key ')) {
      const arg = autoVar ? input : input.slice(4).trim();
      let varName = autoVar;
      let val = arg;
      if (!varName && arg.includes('=')) {
        const eq = arg.indexOf('=');
        varName = arg.slice(0, eq).trim().toUpperCase();
        val = arg.slice(eq + 1).trim();
      } else if (!varName) {
        varName = detectApiKeyVarName(arg);
      }
      if (!varName || !val) {
        console.log('Could not detect key type. Use: key GEMINI_API_KEY=your_key\n');
      } else {
        saveApiKeyToEnv(varName, val);
        console.log(`\nSAVED & ACTIVATED IMMEDIATELY: ${varName} (stored locally in .env — NOT pushed to GitHub!)`);
        console.log('Updated AI Chain:');
        for (const p of getConfiguredProviders()) {
          console.log(`  - ${p.label}: ${p.configured ? 'READY' : 'NOT SET'}`);
        }
        console.log('');
      }
      rl.prompt();
      return;
    }

    if (input === 'check') {
      execSync('node --check server.js && node --check public/app.js && node --check ai-router.js && node --check ai-knowledge.js', { stdio: 'inherit', cwd: __dirname });
      console.log('OK: All syntax checks passed!\n');
    } else if (input === 'status') {
      execSync('git status -s && git log -n 5 --oneline', { stdio: 'inherit', cwd: __dirname });
      console.log('');
    } else if (input === 'sync') {
      const ctx = loadLiveSiteContext();
      console.log('\n' + ctx.summary + '\n');
    } else if (input === 'deploy') {
      execSync('npx -y firebase-tools@14 deploy --only hosting --project bangla-book-bd --non-interactive', { stdio: 'inherit', cwd: __dirname });
      console.log('');
    } else {
      const ctx = loadLiveSiteContext();
      const hit = ctx.raw ? aiKnowledge.searchServerDataForAnswer(input, ctx.raw) : { found: false, answer: aiKnowledge.WHATSAPP_FALLBACK_REPLY };
      const res = await generateWithFailover(
        hit.found ? `${input}\n\n[LIVE SERVER MATCH: ${hit.answer}]` : input,
        {
          systemPrompt: buildLiveSystemPrompt(),
          includeRules: false,
          fallbackFn: () => hit.answer,
        }
      );
      console.log(`\n[${(res.label || res.provider).toUpperCase()}]\n${res.text}\n`);
      if (res.errors.length) {
        console.log('(Auto-switched after:', res.errors.join(' | '), ')\n');
      }
    }
  } catch (err) {
    console.error('Error:', err.message);
  }
  rl.prompt();
});
