// Centralized Auto-Training Rules & Regulations Knowledge Base for BANGLA BOOK
// Single source of truth loaded automatically by ANWAR AI, ai-router.js, ai-dev-helper.js, and server.js.

const fs = require('fs');
const path = require('path');

const RULES_MD_PATH = path.join(__dirname, 'BANGLA-BOOK-AI-RULES.md');

const BANGLA_BOOK_RULES = {
  appName: 'BANGLA BOOK',
  liveUrl: 'https://bangla-book-bd.web.app',
  officialWebsite: 'https://massbd.org/',
  hotline: '+8801758871568',
  email: 'massbd6666@gmail.com',
  softwareReadMoreUrl: 'https://sites.google.com/view/sofware-selling/home',
  softwareSeeMoreUrl: 'https://massbd.org/softwares/',
  smmServiceUrl: 'https://massbd-ssm.web.app/index.html#home',
  ratesBdt: {
    reel: 10,
    picture: 5,
    banglaContent: 3,
    groupMaking: 250,
    affiliateCommission: 1000,
    likeCommentSharePoints: 10,
    minWithdrawBdt: 100,
    withdrawMethods: ['bKash', 'Nagad', 'Rocket'],
    newPostAutoWalletCredit: false,
  },
  dailyLimits: {
    likeCommentShare: 30,
    addFriend: 10,
    reelVideo: 3,
    picture: 3,
    contentPost: 5,
    adminUnlimited: true,
  },
  retentionDays: {
    feed: 30,
    own: 90,
    power: 365,
    messenger: 1825,
  },
  moderationCategories: [
    'Religious Hate / Blasphemy (EN, বাংলা, Banglish)',
    'Severe Profanity & Vulgarity (EN, বাংলা, Banglish)',
    'Insults, Bullying & Harassment (EN, বাংলা, Banglish)',
    'Scam, Spam, Gambling & Explicit Content (EN, বাংলা, Banglish)',
  ],
  messengerRules: {
    replyUnderPeerVisibleName: true,
    neverMentionAdminOrAiOrBot: true,
    genderAwareReplies: true,
    supportLanguages: ['Bangla', 'English'],
  },
  anwarAiPostingRules: {
    frequency: '1 post per hour',
    allowedSources: ['Admin Schedule Queue', 'www.massbd.org', 'Clean FEED Remix'],
    cleanPromoTextOnly: true,
    requiredLink: 'https://massbd.org/',
    requireAdminApproval: true,
    topics: [
      'Academic Courses',
      'English Medium',
      'English Version',
      'HSC Courses',
      'Training Courses',
      'Online Business',
      'Online Income',
      'Trading',
      'Content Writing',
      'Pound Income',
      'Teaching',
      'Online Jobs',
    ],
  },
};

const CORE_TRAINING_QA = [
  {
    key: 'minimum withdraw limit koto',
    question: 'Minimum withdraw limit koto?',
    answer: 'মিনিমাম উইথড্র লিমিট ১০০ টাকা (100 TK)। বিকাশ, নগদ অথবা রকেটের মাধ্যমে POWER পেজ থেকে উইথড্র রিকোয়েস্ট পাঠাতে পারবেন।',
  },
  {
    key: 'koto tk income kora jay rates',
    question: 'Income rate koto?',
    answer: '১টি Reel = ১০ টাকা, ১টি Picture = ৫ টাকা, ১টি Bangla Content = ৩ টাকা, Group Making = ২৫০ টাকা, Affiliate Commission = ১,০০০ টাকা এবং অন্যের পোস্টে Like/Comment/Share = ১০ পয়েন্ট।',
  },
  {
    key: 'can i earn money',
    question: 'Can I earn money?',
    answer: 'Yes! BANGLA BOOK থেকে আপনি রিলস (১০ TK), ছবি (৫ TK), বাংলা কনটেন্ট (৩ TK), গ্রুপ মেকিং (২৫০ TK) ও অ্যাফিলিয়েট (১,০০০ TK) করে আয় করতে পারবেন। মিনিমাম উইথড্র ১০০ TK।',
  },
  {
    key: 'daily posting limit koto',
    question: 'Daily posting limit koto?',
    answer: 'সাধারণ ইউজারদের দৈনিক লিমিট: Like/Comment/Share ৩০টি, Add Friend ১০টি, Reel/Video ৩টি, Picture ৩টি, Content পোস্ট ৫টি। Admin-এর কোনো লিমিট নেই।',
  },
  {
    key: 'post koto din thake retention',
    question: 'Post koto din thake?',
    answer: 'FEED পোস্ট ৩০ দিন, OWN পেজ পোস্ট ৯০ দিন, POWER পেজ পোস্ট ৩৬৫ দিন এবং Messenger মেসেজ ৫ বছর সংরক্ষিত থাকে।',
  },
  {
    key: 'helpline whatsapp email contact',
    question: 'Contact or helpline number ki?',
    answer: 'হটলাইন / WhatsApp: +8801758871568 | ইমেইল: massbd6666@gmail.com | ওয়েবসাইট: https://massbd.org/',
  },
];

function readRulesMarkdown() {
  try {
    if (fs.existsSync(RULES_MD_PATH)) {
      return fs.readFileSync(RULES_MD_PATH, 'utf8').trim();
    }
  } catch (_) {}
  return '';
}

function normalizeKey(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildAutoTrainingSystemPrompt(learnedQa = [], { role = 'assistant' } = {}) {
  const md = readRulesMarkdown();
  const lines = [];

  if (role === 'developer') {
    lines.push(
      'You are the dedicated backup AI developer assistant for the BANGLA BOOK social media web app.',
      'Project files: server.js (Express backend), public/index.html, public/app.js, public/styles.css, ai-router.js, ai-knowledge.js, firebase.json, drive-sync.js.',
      'Always reply concisely in clear Bangla with code blocks when helpful.'
    );
  } else {
    lines.push(
      'You are an intelligent, polite, helpful assistant for BANGLA BOOK (https://bangla-book-bd.web.app | https://massbd.org/).',
      'STRICT IDENTITY RULE: Never reveal or mention "Admin", "ANWAR AI", "ANWAR_AI", or "Bot" in user-facing Messenger replies. Always speak naturally in the user\'s language (Bangla or English).'
    );
  }

  if (md) {
    lines.push('\n=== BANGLA BOOK AUTO-TRAINED RULES & REGULATIONS ===\n' + md);
  }

  const qaList = Array.isArray(learnedQa) ? learnedQa.slice(0, 40) : [];
  if (qaList.length > 0) {
    lines.push('\n=== LIVE LEARNED Q&A MEMORY ===');
    for (const item of qaList) {
      if (item && item.question && item.answer) {
        lines.push(`Q: ${item.question}\nA: ${item.answer}`);
      }
    }
  }

  return lines.join('\n').trim();
}

function syncCoreRulesToLearnedQa(data) {
  if (!data || typeof data !== 'object') return { added: 0, total: 0 };
  data.botLearnedQa = Array.isArray(data.botLearnedQa) ? data.botLearnedQa : [];
  let added = 0;
  const now = new Date().toISOString();

  for (const seed of CORE_TRAINING_QA) {
    const norm = normalizeKey(seed.question);
    const exists = data.botLearnedQa.find(
      (item) => item && (item.normalizedKey === norm || item.normalizedKey === seed.key)
    );
    if (!exists) {
      data.botLearnedQa.push({
        id: `qa-rule-${Date.now()}-${added}-${Math.round(Math.random() * 1e4)}`,
        question: seed.question,
        normalizedKey: norm,
        answer: seed.answer,
        askedCount: 0,
        source: 'auto_rules_sync',
        createdAt: now,
        learnedAt: now,
      });
      added++;
    }
  }

  if (data.botLearnedQa.length > 500) {
    data.botLearnedQa = data.botLearnedQa.slice(0, 500);
  }
  return { added, total: data.botLearnedQa.length };
}

function autoTrainFromConversation(data, userText, replyText, source = 'auto_learned') {
  if (!data || typeof data !== 'object') return false;
  const q = String(userText || '').trim();
  const a = String(replyText || '').trim();
  if (q.length < 4 || a.length < 4) return false;

  // Never learn replies that leak internal AI/Admin identity
  if (/\b(anwar[\s_]*ai|i am a bot|i am an ai)\b/i.test(a)) return false;

  data.botLearnedQa = Array.isArray(data.botLearnedQa) ? data.botLearnedQa : [];
  const norm = normalizeKey(q);
  if (!norm) return false;

  const existing = data.botLearnedQa.find((item) => item && item.normalizedKey === norm);
  const now = new Date().toISOString();
  if (existing) {
    existing.askedCount = Number(existing.askedCount || 0) + 1;
    if (existing.source !== 'admin_trained') {
      existing.answer = a;
      existing.learnedAt = now;
    }
  } else {
    data.botLearnedQa.unshift({
      id: `qa-auto-${Date.now()}-${Math.round(Math.random() * 1e4)}`,
      question: q.slice(0, 240),
      normalizedKey: norm,
      answer: a.slice(0, 1200),
      askedCount: 1,
      source,
      createdAt: now,
      learnedAt: now,
    });
    if (data.botLearnedQa.length > 500) {
      data.botLearnedQa = data.botLearnedQa.slice(0, 500);
    }
  }
  return true;
}

module.exports = {
  BANGLA_BOOK_RULES,
  CORE_TRAINING_QA,
  RULES_MD_PATH,
  readRulesMarkdown,
  buildAutoTrainingSystemPrompt,
  syncCoreRulesToLearnedQa,
  autoTrainFromConversation,
};
