// Standalone PC AI Developer Helper for BANGLA BOOK
// Run anytime with: node ai-dev-helper.js  (or double-click START-AI-HELPER.bat)
// Automatically fails over across Gemini -> Groq -> OpenRouter when any API hits its limit!

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { execSync } = require('child_process');
const { generateWithFailover, getConfiguredProviders } = require('./ai-router');

// Load .env if present (zero dependency)
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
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

const SYSTEM_PROMPT = [
  'You are the dedicated backup developer assistant for the BANGLA BOOK social media web app.',
  'Project files: server.js (Express backend), public/index.html, public/app.js, public/styles.css, firebase.json, drive-sync.js.',
  'Live Firebase Hosting: https://bangla-book-bd.web.app (Project ID: bangla-book-bd).',
  'Always reply concisely in clear Bangla (with code blocks where helpful).',
].join(' ');

console.log('======================================================');
console.log('  BANGLA BOOK — Multi-AI Developer Helper (Auto-Failover)');
console.log('======================================================');
console.log('Configured AI Providers:');
for (const p of getConfiguredProviders()) {
  console.log(`  - ${p.name}: ${p.configured ? 'READY' : 'NOT SET (add key in .env)'}`);
}
console.log('\nCommands:');
console.log('  check   -> Syntax-check server.js & public/app.js');
console.log('  deploy  -> Deploy public/ to https://bangla-book-bd.web.app');
console.log('  status  -> Show git status');
console.log('  exit    -> Quit');
console.log('  Or type any coding question to ask the AI (auto-switches if limit hit)!\n');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: 'AI-Helper> ' });
rl.prompt();

rl.on('line', async (raw) => {
  const input = raw.trim();
  if (!input) { rl.prompt(); return; }
  if (input === 'exit' || input === 'quit') { rl.close(); return; }

  try {
    if (input === 'check') {
      execSync('node --check server.js && node --check public/app.js', { stdio: 'inherit', cwd: __dirname });
      console.log('OK: All syntax checks passed!\n');
    } else if (input === 'status') {
      execSync('git status -s && git log -n 3 --oneline', { stdio: 'inherit', cwd: __dirname });
      console.log('');
    } else if (input === 'deploy') {
      execSync('npx -y firebase-tools@14 deploy --only hosting --project bangla-book-bd --non-interactive', { stdio: 'inherit', cwd: __dirname });
      console.log('');
    } else {
      const res = await generateWithFailover(input, {
        systemPrompt: SYSTEM_PROMPT,
        fallbackFn: () =>
          'কোনো AI API Key (.env ফাইলে) সেট করা নেই। অনুগ্রহ করে .env.example কপি করে .env তৈরি করুন এবং আপনার ফ্রি GEMINI_API_KEY, GROQ_API_KEY অথবা OPENROUTER_API_KEY বসান।',
      });
      console.log(`\n[${res.provider.toUpperCase()}]\n${res.text}\n`);
      if (res.errors.length) {
        console.log('(Auto-switched after:', res.errors.join(' | '), ')\n');
      }
    }
  } catch (err) {
    console.error('Error:', err.message);
  }
  rl.prompt();
});
