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
    likeCommentShare: 10,
    addFriend: 10,
    allOtherPosts: 3,
    resetHours: 24,
    limitReachedMessage: 'YOUR LIMITE IS FINISHED FOR TODAY',
    adminUnlimited: true,
  },
  retentionDays: {
    feed: 45,
    own: 45,
    adminData: null, // NEVER auto-removed — Admin deletes manually only
    power: null, // permanent — never auto-deleted
    otherPages: null, // permanent — never auto-deleted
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
    frequency: 'drafts queued hourly — NEVER auto-published without Admin approval',
    allowedSources: ['Admin Schedule Queue', 'www.massbd.org', 'Clean FEED Remix'],
    cleanPromoTextOnly: true,
    requiredLink: 'https://massbd.org/',
    requireAdminApproval: true,
    allowAutoPublishWithoutApproval: false,
    personas: [
      { id: 'anwar-ai', name: 'ANWAR AI (Admin)', handle: '@anwar_ai', dailyDraftLimit: 2, requiresAdminApproval: true },
      { id: 'setu-ai', name: 'SETU AI', handle: '@setu_ai', dailyDraftLimit: 2, requiresAdminApproval: true },
      { id: 'joya-ai', name: 'JOYA', handle: '@joya_ai', dailyDraftLimit: 2, requiresAdminApproval: true },
    ],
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

const WHATSAPP_NUMBER = '+8801758871568';
const WHATSAPP_LINK = 'https://wa.me/8801758871568';
const WHATSAPP_FALLBACK_REPLY =
  'দুঃখিত, এই বিষয়ে সার্ভারে কোনো তথ্য পাওয়া যায়নি। সঠিক তথ্যের জন্য অনুগ্রহ করে আমাদের WhatsApp-এ যোগাযোগ করুন: +8801758871568 (https://wa.me/8801758871568)';

const CORE_TRAINING_QA = [
  {
    key: 'minimum withdraw limit koto',
    question: 'Minimum withdraw limit koto?',
    answer: 'মিনিমাম উইথড্র লিমিট ১০০ টাকা (100 TK)। বিকাশ, নগদ অথবা রকেটের মাধ্যমে POWER পেজ থেকে উইথড্র রিকোয়েস্ট পাঠাতে পারবেন।',
  },
  {
    key: 'how to withdraw payment bkash nagad rocket',
    question: 'Taka kivabe withdraw korbo?',
    answer: 'POWER পেজে গিয়ে Withdraw Request ফর্মে Payment Method (bKash/Nagad/Rocket), ১১ ডিজিটের নাম্বার এবং পরিমাণ (মিনিমাম ১০০ TK) লিখে সাবমিট করুন। Admin যাচাই করে পেমেন্ট পাঠিয়ে দেবেন।',
  },
  {
    key: 'koto tk income kora jay rates',
    question: 'Income rate koto?',
    answer: '১টি Reel = ১০ টাকা, ১টি Picture = ৫ টাকা, ১টি Bangla Content = ৩ টাকা, Group Making = ২৫০ টাকা, Affiliate Commission = ১,০০০ টাকা এবং অন্যের পোস্টে Like/Comment/Share = ১০ পয়েন্ট।',
  },
  {
    key: 'reel video income rate',
    question: 'Reel post korle koto taka?',
    answer: '১টি Reel বা ভিডিও পোস্টে ১০ টাকা (10 TK)। Admin যাচাই করে আপনার ওয়ালেটে টাকা যোগ করে দেবেন।',
  },
  {
    key: 'picture image post income rate',
    question: 'Picture post korle koto taka?',
    answer: '১টি Picture পোস্টে ৫ টাকা (5 TK)। Admin যাচাই করে ওয়ালেটে যোগ করে দেবেন।',
  },
  {
    key: 'bangla content writing income rate',
    question: 'Bangla content likhle koto taka?',
    answer: '১টি Bangla Content পোস্টে ৩ টাকা (3 TK)।',
  },
  {
    key: 'affiliate commission rate',
    question: 'Affiliate commission koto?',
    answer: 'Affiliate Commission হলো ১,০০০ টাকা (1,000 TK)।',
  },
  {
    key: 'group making income rate',
    question: 'Group making koto taka?',
    answer: 'Group Making-এ ২৫০ টাকা (250 TK)।',
  },
  {
    key: 'like comment share points',
    question: 'Like comment share korle koto point?',
    answer: 'অন্যের পোস্টে প্রতিটি Like, Comment অথবা Share-এ ১০ পয়েন্ট (10 Pts) সাথে সাথে ওয়ালেটে যোগ হয় (দৈনিক সর্বোচ্চ ৩০টি)।',
  },
  {
    key: 'post korle ki auto taka add hoy',
    question: 'Post korle ki sathe sathe taka add hoy?',
    answer: 'না, নতুন Picture, Reel, Video বা Content পোস্ট করলে অটোমেটিকভাবে ০ টাকা / ০ পয়েন্ট যোগ হয়। Admin পোস্ট যাচাই করে সরাসরি BDT ইনকাম ওয়ালেটে যোগ করেন।',
  },
  {
    key: 'can i earn money',
    question: 'Can I earn money?',
    answer: 'Yes! BANGLA BOOK থেকে আপনি রিলস (১০ TK), ছবি (৫ TK), বাংলা কনটেন্ট (৩ TK), গ্রুপ মেকিং (২৫০ TK) ও অ্যাফিলিয়েট (১,০০০ TK) করে আয় করতে পারবেন। মিনিমাম উইথড্র ১০০ TK।',
  },
  {
    key: 'how to earn power page instructions',
    question: 'POWER page e kivabe kaj korbo?',
    answer: '১) বাংলা বা ইংরেজিতে লেখা তৈরি করুন বা FEED থেকে নিন। ২) ছবি ও হ্যাশট্যাগসহ (#) সোশ্যাল মিডিয়ায় পোস্ট করুন। ৩) রিলসও তৈরি বা সংগ্রহ করে পোস্ট করতে পারেন। ৪) পোস্টের লিংক POWER পেজে সাবমিট করুন। মিনিমাম উইথড্র ১০০ TK।',
  },
  {
    key: 'daily posting limit koto',
    question: 'Daily posting limit koto?',
    answer: 'সাধারণ ইউজারদের দৈনিক লিমিট (২৪ ঘণ্টা পর রিসেট হয়): Add Friend ১০ জন, Like/Share/Comment ১০টি, এবং অন্য সব পোস্ট সর্বোচ্চ ৩টি। লিমিট শেষ হলে দেখাবে: "YOUR LIMITE IS FINISHED FOR TODAY"। Admin-এর কোনো লিমিট নেই।',
  },
  {
    key: 'post koto din thake retention',
    question: 'Post koto din thake?',
    answer: 'সাধারণ ইউজারদের পোস্ট ৪৫ দিন পর অটোমেটিক মুছে যাবে। তবে Admin-এর কোনো ডেটা বা POWER পেজের পোস্ট কখনোই মুছে যাবে না (শুধু Admin নিজে ডিলিট করতে পারবেন)। Messenger মেসেজ ৫ বছর সংরক্ষিত থাকে।',
  },
  {
    key: 'course academic hsc english medium training',
    question: 'Ki ki course ache?',
    answer: 'Academic Course, English Medium, English Version, HSC Course, Training Course, Online Business, Online Income, Trading, Content Writing, Pound Income, Teaching এবং Online Jobs সংক্রান্ত সব তথ্য পাবেন https://massbd.org/ ওয়েবসাইটে।',
  },
  {
    key: 'software kothay pabo',
    question: 'Software kothay pabo?',
    answer: 'BANGLA BOOK-এর Software পেজে সব সফটওয়্যার (ERP, AI Tutor, Doctor AI, Retail, Content Writing ইত্যাদি) আছে। READ MORE: https://sites.google.com/view/sofware-selling/home | SEE MORE: https://massbd.org/softwares/',
  },
  {
    key: 'smm service link',
    question: 'SMM service kothay?',
    answer: 'বাম পাশের OTHERS মেনু থেকে SMM SERVICE বাটনে ক্লিক করুন অথবা ভিজিট করুন: https://massbd-ssm.web.app/index.html#home',
  },
  {
    key: 'moderation rules blocked words',
    question: 'Kon dhoroner post block hoy?',
    answer: 'ধর্মীয় বিদ্বেষ, অশ্লীল/গালিগালাজ, কাউকে অপমান বা হুমকি এবং স্ক্যাম/জুয়া/ক্যাসিনো/পর্ন সংক্রান্ত কোনো শব্দ (ইংরেজি, বাংলা বা Banglish) ব্যবহার করলে পোস্ট সাথে সাথে ব্লক হয় এবং Admin-এর কাছে রিপোর্ট যায়।',
  },
  {
    key: 'share social media rule',
    question: 'Onno social media te share kora jay?',
    answer: 'হ্যাঁ! আপনি নিজের এবং অন্যের যেকোনো পোস্ট কোনো লিমিট ছাড়াই Facebook, Instagram, Telegram, TikTok, X ও WhatsApp-এ শেয়ার করতে পারবেন।',
  },
  {
    key: 'website live url link',
    question: 'BANGLA BOOK website link ki?',
    answer: 'BANGLA BOOK লাইভ লিংক: https://bangla-book-bd.web.app এবং অফিসিয়াল ওয়েবসাইট: https://massbd.org/',
  },
  {
    key: 'helpline whatsapp email contact',
    question: 'Contact or helpline number ki?',
    answer: 'হটলাইন / WhatsApp: +8801758871568 (https://wa.me/8801758871568) | ইমেইল: massbd6666@gmail.com | ওয়েবসাইট: https://massbd.org/',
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
      'STRICT IDENTITY RULE: Never reveal or mention "Admin", "ANWAR AI", "ANWAR_AI", or "Bot" in user-facing Messenger replies. Always speak naturally in the user\'s language (Bangla or English).',
      `STRICT FALLBACK RULE: Always search the rules, learned Q&A, and server data context provided. If the answer is NOT found, NEVER guess — politely refer the user to WhatsApp ${WHATSAPP_NUMBER} (${WHATSAPP_LINK}).`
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

const STOP_WORDS = new Set([
  'the', 'is', 'am', 'are', 'a', 'an', 'to', 'of', 'in', 'on', 'for', 'and', 'or', 'at', 'by', 'it', 'me', 'my',
  'what', 'how', 'can', 'do', 'does', 'i', 'you', 'your', 'please', 'tell', 'about', 'ki', 'koto', 'kivabe', 'ache',
  'ami', 'amar', 'apni', 'er', 'e', 'ta', 'ti', 'একটা', 'কি', 'কী', 'কত', 'কিভাবে', 'আছে', 'আমি', 'আমার', 'আপনি', 'এর',
]);

function extractKeywords(text) {
  return normalizeKey(text)
    .split(' ')
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

function scoreKeywordMatch(keywords, targetText) {
  if (!keywords.length || !targetText) return 0;
  const hay = normalizeKey(targetText);
  let score = 0;
  for (const kw of keywords) {
    if (hay.includes(kw)) score += 1;
  }
  return score;
}

function searchServerDataForAnswer(query, data) {
  const qNorm = normalizeKey(query);
  const keywords = extractKeywords(query);
  if (!qNorm) {
    return { found: false, source: 'whatsapp_fallback', answer: WHATSAPP_FALLBACK_REPLY, whatsapp: WHATSAPP_NUMBER, matches: [] };
  }

  const qaList = data && Array.isArray(data.botLearnedQa) ? data.botLearnedQa : [];
  // 1) Exact match in learned Q&A
  const exactQa = qaList.find((item) => item && item.normalizedKey === qNorm && item.answer);
  if (exactQa) {
    return { found: true, source: 'learned_qa_exact', answer: exactQa.answer, matches: [{ type: 'qa', question: exactQa.question }] };
  }

  // 2) Best keyword match in learned Q&A (threshold >= 1 keyword or substring)
  let bestQa = null;
  let bestQaScore = 0;
  for (const item of qaList) {
    if (!item || !item.question || !item.answer) continue;
    const score = scoreKeywordMatch(keywords, `${item.question} ${item.normalizedKey || ''} ${item.answer}`);
    if (score > bestQaScore) {
      bestQaScore = score;
      bestQa = item;
    }
  }
  if (bestQa && bestQaScore >= Math.min(2, Math.max(1, keywords.length))) {
    return { found: true, source: 'learned_qa', answer: bestQa.answer, score: bestQaScore, matches: [{ type: 'qa', question: bestQa.question }] };
  }

  // 3) Search public posts (FEED/OWN)
  const posts = data && Array.isArray(data.posts) ? data.posts : [];
  const postMatches = [];
  for (const p of posts) {
    if (!p || p.visibility === 'own' || !p.text) continue;
    const score = scoreKeywordMatch(keywords, p.text);
    if (score >= Math.min(2, Math.max(1, keywords.length))) {
      postMatches.push({ score, snippet: String(p.text).replace(/\s+/g, ' ').trim().slice(0, 220), author: p.authorName || 'Member' });
    }
  }
  postMatches.sort((a, b) => b.score - a.score);
  if (postMatches.length > 0) {
    const top = postMatches[0];
    return {
      found: true,
      source: 'server_posts',
      answer: `সার্ভারের পোস্ট থেকে পাওয়া তথ্য (${top.author}):\n"${top.snippet}${top.snippet.length >= 220 ? '...' : ''}"\nআরও জানতে ভিজিট করুন ${BANGLA_BOOK_RULES.liveUrl} অথবা WhatsApp: ${WHATSAPP_NUMBER}`,
      matches: postMatches.slice(0, 3),
    };
  }

  // 4) Search POWER posts
  const powerPosts = data && Array.isArray(data.powerPosts) ? data.powerPosts : [];
  for (const pp of powerPosts) {
    const text = `${pp.title || ''} ${pp.content || ''} ${pp.text || ''}`;
    const score = scoreKeywordMatch(keywords, text);
    if (score >= Math.min(2, Math.max(1, keywords.length))) {
      const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 220);
      return {
        found: true,
        source: 'server_power_posts',
        answer: `POWER পেজ থেকে পাওয়া তথ্য:\n"${snippet}${snippet.length >= 220 ? '...' : ''}"\nবিস্তারিত জানতে WhatsApp: ${WHATSAPP_NUMBER}`,
        matches: [{ type: 'power', snippet }],
      };
    }
  }

  // 5) Search public user profiles (never expose passwords/emails/tokens!)
  const users = data && Array.isArray(data.users) ? data.users : [];
  for (const u of users) {
    if (!u || !u.name) continue;
    const score = scoreKeywordMatch(keywords, `${u.name} ${u.role || ''} ${u.title || ''}`);
    if (score >= 1 && qNorm.includes(normalizeKey(u.name))) {
      return {
        found: true,
        source: 'server_users',
        answer: `BANGLA BOOK-এ "${u.name}" নামে একটি প্রোফাইল পাওয়া গেছে${u.title ? ` (${u.title})` : ''}। আরও জানতে ভিজিট করুন ${BANGLA_BOOK_RULES.liveUrl} অথবা WhatsApp: ${WHATSAPP_NUMBER}`,
        matches: [{ type: 'user', name: u.name }],
      };
    }
  }

  // 6) Not found in server data -> ALWAYS refer to WhatsApp +8801758871568
  return {
    found: false,
    source: 'whatsapp_fallback',
    answer: WHATSAPP_FALLBACK_REPLY,
    whatsapp: WHATSAPP_NUMBER,
    whatsappLink: WHATSAPP_LINK,
    matches: [],
  };
}

module.exports = {
  BANGLA_BOOK_RULES,
  CORE_TRAINING_QA,
  RULES_MD_PATH,
  WHATSAPP_NUMBER,
  WHATSAPP_LINK,
  WHATSAPP_FALLBACK_REPLY,
  readRulesMarkdown,
  buildAutoTrainingSystemPrompt,
  syncCoreRulesToLearnedQa,
  autoTrainFromConversation,
  searchServerDataForAnswer,
};
