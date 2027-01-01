const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const os = require('os');

const crypto = require('crypto');
const https = require('https');
const driveSync = require('./drive-sync');
const aiRouter = require('./ai-router');
const aiKnowledge = require('./ai-knowledge');

// Auto-load local .env (zero dependency) so ALL configured free AI keys work automatically
const __envFile = path.join(__dirname, '.env');
if (fs.existsSync(__envFile)) {
  for (const line of fs.readFileSync(__envFile, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed.slice(eq + 1).trim();
      if (!process.env[k]) process.env[k] = v;
    }
  }
}

const app = express();
const PORT = process.env.PORT || 3000;

// Allow Firebase Hosting (*.web.app / *.firebaseapp.com) to call API endpoints cleanly
app.use((req, res, next) => {
  const origin = req.headers.origin || '';
  if (/^https:\/\/[a-z0-9-]+\.(web\.app|firebaseapp\.com)$|^http:\/\/localhost(:\d+)?$/i.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-user-id, x-auth-token, x-admin-token');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

const ADMIN_EMAIL = 'mrahaman27@gmail.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Z@rajshahi4512';
const activeAdminTokens = new Set();

const SESSIONS_PATH = path.join(__dirname, 'sessions.json');
const ONLINE_TTL_MS = 3 * 60 * 1000; // 3 minutes heartbeat window (stays Online across tab switches)
const onlinePresence = {}; // { [userId]: timestampMs }

function markUserOnline(userId) {
  if (userId) onlinePresence[userId] = Date.now();
}

function getOnlineUserIds() {
  const now = Date.now();
  const ids = [];
  for (const [uid, ts] of Object.entries(onlinePresence)) {
    if (now - ts <= ONLINE_TTL_MS) {
      ids.push(uid);
    } else {
      delete onlinePresence[uid];
    }
  }
  return ids;
}
let userSessions = {};
let savedAdminTokens = [];
try {
  if (fs.existsSync(SESSIONS_PATH)) {
    const parsedSess = JSON.parse(fs.readFileSync(SESSIONS_PATH, 'utf8')) || {};
    userSessions = parsedSess.__adminTokens ? { ...parsedSess } : parsedSess;
    savedAdminTokens = Array.isArray(parsedSess.__adminTokens) ? parsedSess.__adminTokens : [];
    delete userSessions.__adminTokens;
  }
} catch (_) {
  userSessions = {};
  savedAdminTokens = [];
}
for (const t of savedAdminTokens) activeAdminTokens.add(t);

function persistAdminTokens() {
  try {
    const payload = { ...userSessions, __adminTokens: Array.from(activeAdminTokens).slice(-50) };
    fs.writeFileSync(SESSIONS_PATH, JSON.stringify(payload, null, 2), 'utf8');
  } catch (_) {}
}

function persistSessions() {
  try {
    fs.writeFileSync(SESSIONS_PATH, JSON.stringify(userSessions, null, 2), 'utf8');
  } catch (_) {}
}

function createSessionToken(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  userSessions[token] = { userId, createdAt: new Date().toISOString() };
  persistSessions();
  return token;
}

function revokeSessionToken(token) {
  if (token && userSessions[token]) {
    delete userSessions[token];
    persistSessions();
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  if (!stored) return true;
  if (stored.startsWith('scrypt:')) {
    const [, salt, hash] = stored.split(':');
    const derived = crypto.scryptSync(String(password || ''), salt, 32).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(derived, 'hex'));
  }
  return String(password || '') === stored;
}

const CONFIG_PATH = path.join(__dirname, 'config.json');
const DEFAULT_MASTER_DIR = path.join(__dirname, 'drive-data', 'USER DATA');
const DEFAULT_MASTER_DRIVE_FOLDER_ID = '1_uqBvoGh7iSodBQX0x8x7woOicn4HqNi';
const DEFAULT_MASTER_DRIVE_FOLDER_URL =
  'https://drive.google.com/drive/folders/1_uqBvoGh7iSodBQX0x8x7woOicn4HqNi?usp=sharing';

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      return {
        masterStorageDir: parsed.masterStorageDir || parsed.storageDir || DEFAULT_MASTER_DIR,
        masterDriveFolderId: parsed.masterDriveFolderId || DEFAULT_MASTER_DRIVE_FOLDER_ID,
        masterDriveFolderUrl: parsed.masterDriveFolderUrl || DEFAULT_MASTER_DRIVE_FOLDER_URL,
      };
    }
  } catch (e) {
    console.error('Error reading config.json:', e.message);
  }
  return {
    masterStorageDir: DEFAULT_MASTER_DIR,
    masterDriveFolderId: DEFAULT_MASTER_DRIVE_FOLDER_ID,
    masterDriveFolderUrl: DEFAULT_MASTER_DRIVE_FOLDER_URL,
  };
}

function saveConfig(cfg) {
  const merged = Object.assign(loadConfig(), cfg);
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(merged, null, 2), 'utf8');
}

function getMasterStoragePaths() {
  const cfg = loadConfig();
  const storageDir = cfg.masterStorageDir || DEFAULT_MASTER_DIR;
  const mediaDir = path.join(storageDir, 'media');
  const dataFile = path.join(storageDir, 'USER DATA.json');
  fs.mkdirSync(storageDir, { recursive: true });
  fs.mkdirSync(mediaDir, { recursive: true });
  return { storageDir, mediaDir, dataFile };
}

function detectGoogleDrivePaths() {
  const candidates = [
    'G:\\My Drive',
    'H:\\My Drive',
    'D:\\My Drive',
    path.join(os.homedir(), 'Google Drive', 'My Drive'),
    path.join(os.homedir(), 'Google Drive'),
  ];
  const found = [];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        found.push(path.join(p, 'BANGLA BOOK'));
      }
    } catch (_) {}
  }
  return found;
}

function getInitialData() {
  const now = Date.now();
  return {
    users: [
      {
        id: 'user-me',
        name: 'Rafiqul Islam',
        username: '@rafiqul',
        headline: 'Creator & Community Builder on BANGLA BOOK',
        bio: 'Sharing stories, photos, videos, and ideas. All users data syncs to Master Google Drive, plus my own Drive when connected.',
        location: 'Dhaka, Bangladesh',
        joined: 'December 2026',
        avatar: '',
        cover: '',
        color: '#006A4E',
        connections: ['user-1', 'user-2', 'user-3'],
        personalDrive: {
          connectedFolder: '',
          cloudConnected: false,
          cloudEmail: '',
          cloudFolderUrl: '',
        },
      },
      {
        id: 'user-1',
        name: 'Tasnim Rahman',
        username: '@tasnim',
        headline: 'Photographer & Traveler',
        bio: 'Capturing rivers, cities, and everyday moments across Bangladesh.',
        location: 'Chattogram, Bangladesh',
        joined: 'December 2026',
        avatar: '',
        cover: '',
        color: '#006A4E',
        connections: ['user-me', 'user-2'],
        personalDrive: {
          connectedFolder: '',
          cloudConnected: false,
          cloudEmail: '',
          cloudFolderUrl: '',
        },
      },
      {
        id: 'user-2',
        name: 'Arif Hossain',
        username: '@arifh',
        headline: 'Software Engineer',
        bio: 'Building fast web apps and cloud tools.',
        location: 'Dhaka, Bangladesh',
        joined: 'December 2026',
        avatar: '',
        cover: '',
        color: '#DA291C',
        connections: ['user-me', 'user-1'],
        personalDrive: {
          connectedFolder: '',
          cloudConnected: false,
          cloudEmail: '',
          cloudFolderUrl: '',
        },
      },
      {
        id: 'user-3',
        name: 'Nusrat Jahan',
        username: '@nusratj',
        headline: 'Digital Artist & Designer',
        bio: 'Designing bold green and red visual identities.',
        location: 'Sylhet, Bangladesh',
        joined: 'December 2026',
        avatar: '',
        cover: '',
        color: '#047857',
        connections: ['user-me'],
        personalDrive: {
          connectedFolder: '',
          cloudConnected: false,
          cloudEmail: '',
          cloudFolderUrl: '',
        },
      },
      {
        id: 'user-4',
        name: 'Kamrul Hasan',
        username: '@kamrul',
        headline: 'Entrepreneur',
        bio: 'Growing local startups and connecting with founders.',
        location: 'Rajshahi, Bangladesh',
        joined: 'December 2026',
        avatar: '',
        cover: '',
        color: '#B91C1C',
        connections: [],
        personalDrive: {
          connectedFolder: '',
          cloudConnected: false,
          cloudEmail: '',
          cloudFolderUrl: '',
        },
      },
      {
        id: 'user-5',
        name: 'Farhana Akter',
        username: '@farhana',
        headline: 'Educator & Writer',
        bio: 'Writing articles and sharing learning resources.',
        location: 'Khulna, Bangladesh',
        joined: 'December 2026',
        avatar: '',
        cover: '',
        color: '#065F46',
        connections: [],
        personalDrive: {
          connectedFolder: '',
          cloudConnected: false,
          cloudEmail: '',
          cloudFolderUrl: '',
        },
      },
    ],
    posts: [
      {
        id: 'post-101',
        authorId: 'user-me',
        authorName: 'Rafiqul Islam',
        authorUsername: '@rafiqul',
        authorAvatar: '',
        authorColor: '#006A4E',
        content:
          'Welcome to BANGLA BOOK! All users data is saved to the Master Google Drive, AND every user can also connect their own personal Google Drive to save their own posts and files automatically.',
        media: [],
        likes: ['user-1', 'user-2'],
        shares: 3,
        comments: [
          {
            id: 'c-1',
            authorId: 'user-1',
            authorName: 'Tasnim Rahman',
            text: 'Love the green and red border combination! Super clean and easy to use.',
            createdAt: new Date(now - 1000 * 60 * 45).toISOString(),
          },
          {
            id: 'c-2',
            authorId: 'user-2',
            authorName: 'Arif Hossain',
            text: 'Having all users data in Master Drive plus each user own Google Drive is awesome.',
            createdAt: new Date(now - 1000 * 60 * 20).toISOString(),
          },
        ],
        createdAt: new Date(now - 1000 * 60 * 90).toISOString(),
        savedToMasterDrive: true,
        savedToPersonalDrive: false,
      },
      {
        id: 'post-102',
        authorId: 'user-1',
        authorName: 'Tasnim Rahman',
        authorUsername: '@tasnim',
        authorAvatar: '',
        authorColor: '#006A4E',
        content:
          'Morning breeze by the river today. Switch accounts from the top bar to test posting as different users and connecting each user to their own Google Drive!',
        media: [],
        likes: ['user-2', 'user-3'],
        shares: 1,
        comments: [
          {
            id: 'c-3',
            authorId: 'user-3',
            authorName: 'Nusrat Jahan',
            text: 'Sounds so peaceful! Upload some photos next time.',
            createdAt: new Date(now - 1000 * 60 * 15).toISOString(),
          },
        ],
        createdAt: new Date(now - 1000 * 60 * 180).toISOString(),
        savedToMasterDrive: true,
        savedToPersonalDrive: false,
      },
    ],
    updatedAt: new Date(now).toISOString(),
  };
}

// Migrate legacy single-user file if found
const USER_LEVEL_OPTIONS = [
  'User',
  'MEMBER',
  'LEVEL 01',
  'LEVEL 02',
  'LEVEL 03',
  'LEVEL 04',
  'LEVEL 05',
  'LEVEL 06',
  'Director',
  'Investor',
];

const LEVEL_DAILY_POST_LIMITS = {
  User: 10,
  SUSER: 10,
  MEMBER: 10,
  'LEVEL 01': 12,
  'LEVEL 02': 15,
  'LEVEL 03': 20,
  'LEVEL 04': 25,
  'LEVEL 05': 30,
  'LEVEL 06': 35,
  Director: 50,
  Investor: 50,
};

const SIX_MONTHS_MS = 180 * 24 * 60 * 60 * 1000;

function normalizeRoleLevel(raw) {
  if (typeof raw === 'number') {
    const mapNum = { 0: 'User', 1: 'LEVEL 01', 2: 'LEVEL 02', 3: 'LEVEL 03', 4: 'LEVEL 04', 5: 'LEVEL 05' };
    return mapNum[raw] || 'User';
  }
  const str = String(raw || '').trim();
  if (str.toLowerCase() === 'suser' || str.toLowerCase() === 'user') return 'User';
  const found = USER_LEVEL_OPTIONS.find((opt) => opt.toLowerCase() === str.toLowerCase());
  return found || 'User';
}

const DAILY_USER_LIMITS = {
  like: 10,
  comment: 10,
  share: 10,
  addFriend: 10,
  reel: 3,
  picture: 3,
  contentPost: 3,
  totalPosts: 3,
};

function isAdminAccount(user) {
  return Boolean(user && String(user.email || '').toLowerCase() === ADMIN_EMAIL.toLowerCase());
}

function getDailyActionCount(user, actionKey) {
  if (!user || !user.dailyActionCounts) return 0;
  const today = new Date().toISOString().slice(0, 10);
  const day = user.dailyActionCounts[today];
  return day ? Number(day[actionKey] || 0) : 0;
}

function bumpDailyAction(user, actionKey) {
  if (!user) return;
  const today = new Date().toISOString().slice(0, 10);
  user.dailyActionCounts = user.dailyActionCounts || {};
  // Keep only today's bucket to keep JSON compact
  const prev = user.dailyActionCounts[today] || {};
  user.dailyActionCounts = { [today]: { ...prev, [actionKey]: Number(prev[actionKey] || 0) + 1 } };
}

function checkDailyActionLimit(user, actionKey, res, label) {
  if (isAdminAccount(user)) return true; // Admin has NO limits
  const limit = DAILY_USER_LIMITS[actionKey];
  if (!limit) return true;
  const used = getDailyActionCount(user, actionKey);
  if (used >= limit) {
    res.status(429).json({
      error: 'YOUR LIMITE IS FINISHED FOR TODAY',
    });
    return false;
  }
  return true;
}

function getUserDailyPostLimit(user) {
  if (isAdminAccount(user)) return 999999; // Admin unlimited posting
  return DAILY_USER_LIMITS.totalPosts; // 3 total posts/day max (resets after 24 hours)
}

function getUserLevelLabel(levelOrRole) {
  return normalizeRoleLevel(levelOrRole);
}

function countUserPostsToday(data, userId) {
  const todayStr = new Date().toISOString().slice(0, 10);
  return (data.posts || []).filter(
    (p) =>
      p.authorId === userId &&
      !p.isAnwarAiPost &&
      !p.isBotPost &&
      !p.isPowerPost &&
      !p.isPromoPost &&
      !p.isSharedRepost &&
      String(p.createdAt || '').slice(0, 10) === todayStr
  ).length;
}

const PAYMENT_RATES_BDT = {
  like: 0.01,
  comment: 0.01,
  share: 0.01,
  memberAdd: 5,
  reel: 10,
  contentPost: 10,
  banglaContent: 3,
  picture: 5,
  affiliateCommission: 1000,
  groupMaking: 250,
  courseComplete: 1000,
  trainingComplete: 1000,
  teachingContent: 350,
  engMedContent: 500,
};

const POINTS_PER_ACTION = {
  like: 10,
  comment: 10,
  share: 10,
};

const MAX_NEW_MEMBERS_PER_DAY = 10;

function computeUserAutoMetrics(data, userId) {
  const userPosts = (data.posts || []).filter((p) => p.authorId === userId);
  // Own likes are NOT counted for payment; only likes from OTHER users count
  let validLikes = 0;
  let totalShares = 0;
  let pictures = 0;
  let reels = 0;
  let contentPosts = 0;
  let banglaContentPosts = 0;
  for (const p of userPosts) {
    const othersLikes = (p.likes || []).filter((uid) => uid !== userId).length;
    validLikes += othersLikes;
    totalShares += Number(p.shares || 0);
    const media = p.media || [];
    const postPics = media.filter((m) => m.category === 'image').length;
    const postReels = media.filter((m) => m.category === 'video').length;
    pictures += postPics;
    reels += postReels;
    if (p.content && p.content.trim()) {
      if (/[\u0980-\u09FF]/.test(p.content)) banglaContentPosts += 1;
      else contentPosts += 1;
    }
  }

  // Own comments ARE counted for payment
  let totalComments = 0;
  for (const p of data.posts || []) {
    for (const c of p.comments || []) {
      if (c.authorId === userId) totalComments += 1;
    }
  }

  // Members added by this user
  const membersAdded = (data.users || []).filter((u) => u.addedByUserId === userId).length;

  const estimatedPoints =
    validLikes * POINTS_PER_ACTION.like +
    totalComments * POINTS_PER_ACTION.comment +
    totalShares * POINTS_PER_ACTION.share;

  const estimatedBdt = Number(
    (
      validLikes * PAYMENT_RATES_BDT.like +
      totalComments * PAYMENT_RATES_BDT.comment +
      totalShares * PAYMENT_RATES_BDT.share +
      membersAdded * PAYMENT_RATES_BDT.memberAdd +
      reels * PAYMENT_RATES_BDT.reel +
      contentPosts * PAYMENT_RATES_BDT.contentPost +
      banglaContentPosts * PAYMENT_RATES_BDT.banglaContent +
      pictures * PAYMENT_RATES_BDT.picture
    ).toFixed(2)
  );

  return {
    validLikes,
    totalComments,
    totalShares,
    membersAdded,
    reels,
    contentPosts,
    banglaContentPosts,
    pictures,
    estimatedPoints,
    estimatedBdt,
  };
}

function normalizeData(raw) {
  if (!raw) return getInitialData();
  if (Array.isArray(raw.users) && Array.isArray(raw.posts)) {
    raw.adminReviewQueue = Array.isArray(raw.adminReviewQueue) ? raw.adminReviewQueue : [];
    raw.paymentLedger = Array.isArray(raw.paymentLedger) ? raw.paymentLedger : [];
    raw.redemptionHistory = Array.isArray(raw.redemptionHistory) ? raw.redemptionHistory : [];
    raw.messages = Array.isArray(raw.messages) ? raw.messages : [];
    raw.notifications = Array.isArray(raw.notifications) ? raw.notifications : [];
    raw.marketingSubmissions = Array.isArray(raw.marketingSubmissions) ? raw.marketingSubmissions : [];
    raw.anwarSchedule = Array.isArray(raw.anwarSchedule) ? raw.anwarSchedule : [];
    raw.powerPosts = Array.isArray(raw.powerPosts) ? raw.powerPosts : [];
    raw.promoCampaigns = Array.isArray(raw.promoCampaigns) ? raw.promoCampaigns : [];
    raw.botAutoReplyEnabled = raw.botAutoReplyEnabled !== false;
    raw.anwarSchedulerConfig =
      raw.anwarSchedulerConfig && typeof raw.anwarSchedulerConfig === 'object'
        ? {
            enabled: raw.anwarSchedulerConfig.enabled !== false,
            intervalMinutes: Math.min(Math.max(15, Number(raw.anwarSchedulerConfig.intervalMinutes) || 60), 1440),
            startHour: Math.min(Math.max(0, Number(raw.anwarSchedulerConfig.startHour) || 0), 23),
            endHour: Math.min(Math.max(0, Number(raw.anwarSchedulerConfig.endHour ?? 23)), 23),
            loopQueue: raw.anwarSchedulerConfig.loopQueue !== false,
            lastPostedAt: raw.anwarSchedulerConfig.lastPostedAt || '',
            lastStatus: raw.anwarSchedulerConfig.lastStatus || '',
            totalPosted: Number(raw.anwarSchedulerConfig.totalPosted) || 0,
          }
        : {
            enabled: true,
            intervalMinutes: 60, // Default: 1 SMS / Post per hour
            startHour: 0,
            endHour: 23,
            loopQueue: true,
            lastPostedAt: '',
            lastStatus: '',
            totalPosted: 0,
          };
    raw.botQueue = Array.isArray(raw.botQueue) ? raw.botQueue : [];
    raw.botConfig =
      raw.botConfig && typeof raw.botConfig === 'object'
        ? {
            enabled: raw.botConfig.enabled !== false,
            intervalHours: Math.max(1, Number(raw.botConfig.intervalHours) || 6),
            lastRunAt: raw.botConfig.lastRunAt || '',
            lastStatus: raw.botConfig.lastStatus || '',
            lastError: raw.botConfig.lastError || '',
            sourceUrl: raw.botConfig.sourceUrl || 'https://massbd.org',
          }
        : {
            enabled: true,
            intervalHours: 6,
            lastRunAt: '',
            lastStatus: '',
            lastError: '',
            sourceUrl: 'https://massbd.org',
          };
    raw.posts = raw.posts.map((p) => ({
      ...p,
      approvalStatus: p.approvalStatus || 'approved',
    }));
    raw.users = raw.users.map((u) => {
      const handleClean = (u.username || u.name || u.id)
        .replace(/^@/, '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '') || 'user';
      return {
        ...u,
        email: (u.email || `${handleClean}@banglabook.com`).toLowerCase(),
        whatsapp: u.whatsapp || '',
        telegram: u.telegram || '',
        xHandle: u.xHandle || '',
        instagramHandle: u.instagramHandle || '',
        facebookHandle: u.facebookHandle || '',
        status: u.status || 'active',
        statusReason: u.statusReason || '',
        privacy: {
          showEmail: Boolean(u.privacy && u.privacy.showEmail),
          showMobile: Boolean(u.privacy && u.privacy.showMobile),
        },
        roleLevel: normalizeRoleLevel(u.roleLevel || u.level),
        level: normalizeRoleLevel(u.roleLevel || u.level),
        avatarLastChangedAt: u.avatarLastChangedAt || '',
        powerWallet: {
          bdt: Number((u.powerWallet && u.powerWallet.bdt) || 0),
          usd: Number((u.powerWallet && u.powerWallet.usd) || 0),
          points: Number((u.powerWallet && u.powerWallet.points) || 0),
          lastApprovedAt: (u.powerWallet && u.powerWallet.lastApprovedAt) || '',
          note: (u.powerWallet && u.powerWallet.note) || '',
        },
        connections: Array.isArray(u.connections) ? u.connections : [],
        personalDrive: u.personalDrive || {
          connectedFolder: '',
          cloudConnected: false,
          cloudEmail: '',
          cloudFolderUrl: '',
        },
      };
    });
    return raw;
  }
  // Legacy shape { profile, network, posts }
  const initial = getInitialData();
  if (raw.profile) {
    initial.users[0] = {
      ...initial.users[0],
      ...raw.profile,
      connections: Array.isArray(raw.network)
        ? raw.network.filter((n) => n.connected).map((n) => n.id)
        : initial.users[0].connections,
    };
  }
  if (Array.isArray(raw.posts)) {
    initial.posts = raw.posts.map((p) => ({
      ...p,
      savedToMasterDrive: true,
      savedToPersonalDrive: Boolean(p.savedToPersonalDrive || p.driveSynced),
    }));
  }
  return initial;
}

function ensure50DemoUsers(data) {
  if (!data || !Array.isArray(data.users)) return data;
  const firstNames = ['Arafat','Nusrat','Mahmud','Tarek','Farjana','Sajib','Rina','Jubayer','Mitu','Rashed','Sonia','Naim','Tania','Mizan','Popy','Shuvo','Ripa','Belal','Shila','Kamal','Mousumi','Sojib','Roshni','Ashik','Nipa','Biplob','Joya','Polash','Reshma','Mamun','Keya','Tushar','Laboni','Ripon','Shimu','Forhad','Sathi','Riyad','Rupa','Suvo','Priya','Jahid','Bristy','Sumon','Nishi','Alamin','Kajol','Sajid','Tithi','Robiul'];
  const lastNames = ['Islam','Rahman','Hossain','Ahmed','Khan','Chowdhury','Akter','Begum','Uddin','Sarkar','Miah','Hasan','Alam','Karim','Sheikh'];
  const roles = ['Digital Marketer','Content Creator','Software Developer','Online Tutor','Entrepreneur','Graphic Designer','Video Editor','Student Consultant','Affiliate Marketer','English Teacher','Web Designer','IT Trainer','E-Book Author','Business Coach','Sales Lead'];
  const cities = ['Dhaka','Chattogram','Rajshahi','Sylhet','Khulna','Barishal','Rangpur','Mymensingh','Cumilla','Gazipur'];
  const colors = ['#006A4E','#DA291C','#047857','#B91C1C','#065F46'];
  for (let i = 1; i <= 50; i++) {
    const id = 'demo50-user-' + i;
    const email = 'bduser' + i + '@banglabook.com';
    if (data.users.some((u) => u.id === id || (u.email || '').toLowerCase() === email)) continue;
    const fn = firstNames[(i - 1) % firstNames.length];
    const ln = lastNames[(i * 3) % lastNames.length];
    const name = fn + ' ' + ln;
    const handle = (fn + i).toLowerCase();
    const roleLevel = USER_LEVEL_OPTIONS[(i - 1) % USER_LEVEL_OPTIONS.length];
    const role = roles[(i - 1) % roles.length];
    const wa = '+8801812' + String(100000 + i).slice(-6);
    data.users.push({
      id,
      name,
      username: '@' + handle,
      email,
      whatsapp: wa,
      telegram: handle + '_tg',
      xHandle: handle + '_x',
      instagramHandle: handle + '.ig',
      facebookHandle: handle + '.fb',
      status: 'active',
      statusReason: '',
      privacy: { showEmail: false, showMobile: false },
      roleLevel,
      level: roleLevel,
      avatarLastChangedAt: '',
      powerWallet: { bdt: 0, usd: 0, points: 0, lastApprovedAt: '', note: '' },
      headline: role + ' • ' + roleLevel,
      bio: role + ' on BANGLA BOOK. Ready to connect and collaborate!',
      location: cities[(i - 1) % cities.length] + ', Bangladesh',
      joined: 'December 2026',
      avatar: '',
      cover: '',
      color: colors[(i - 1) % colors.length],
      connections: ['user-me'],
      personalDrive: { connectedFolder: '', cloudConnected: false, cloudEmail: '', cloudFolderUrl: '' },
    });
  }
  return data;
}

const FEED_RETENTION_MS = 45 * 24 * 60 * 60 * 1000; // 45 days for non-Admin posts
const OWN_RETENTION_MS = 45 * 24 * 60 * 60 * 1000; // 45 days for non-Admin OWN posts
const POWER_RETENTION_MS = Infinity; // POWER page & Admin data: NEVER auto-deleted!
const CHAT_RETENTION_MS = 5 * 365 * 24 * 60 * 60 * 1000; // 5 years (1,825 days)

function pruneExpiredPowerPosts() {
  // Rule: NO post will ever be removed from the POWER page or any page other than FEED (90d) and OWN (180d).
  return false;
}

function pruneExpiredMessages(data) {
  if (!data || !Array.isArray(data.messages)) return false;
  const now = Date.now();
  const kept = data.messages.filter((m) => {
    const createdMs = new Date(m && m.createdAt ? m.createdAt : 0).getTime();
    if (!createdMs) return true;
    return now - createdMs < CHAT_RETENTION_MS;
  });
  if (kept.length !== data.messages.length) {
    data.messages = kept;
    data.updatedAt = new Date().toISOString();
    return true;
  }
  return false;
}

function pruneExpiredPosts(data) {
  if (!data || !Array.isArray(data.posts)) return false;
  const now = Date.now();
  const { mediaDir } = getMasterStoragePaths();
  let removedAny = false;
  const keptPosts = [];

  for (const post of data.posts) {
    const isAdminOrPowerPost =
      post.isPowerPost ||
      post.page === 'power' ||
      post.authorId === 'admin-master' ||
      /admin/i.test(String(post.authorName || '')) ||
      post.isAnwarAi ||
      (post.page && post.page !== 'feed' && post.page !== 'own');
    const createdMs = new Date(post.createdAt || 0).getTime();
    const ageMs = now - createdMs;
    const maxAgeMs = isAdminOrPowerPost
      ? Infinity
      : post.personalOnly
      ? OWN_RETENTION_MS
      : FEED_RETENTION_MS;
    if (Number.isFinite(maxAgeMs) && createdMs > 0 && ageMs >= maxAgeMs) {
      removedAny = true;
      // Delete only posting media files (pic, video, audio, file) — NEVER touch user profile/account/wallet
      for (const m of post.media || []) {
        if (m && m.filename) {
          const fp = path.join(mediaDir, path.basename(m.filename));
          try {
            if (fs.existsSync(fp)) fs.unlinkSync(fp);
          } catch (_) {}
        }
      }
      continue;
    }
    keptPosts.push(post);
  }

  if (removedAny) {
    data.posts = keptPosts;
    data.updatedAt = new Date().toISOString();
  }
  return removedAny;
}

function readData() {
  const { dataFile } = getMasterStoragePaths();
  if (!fs.existsSync(dataFile)) {
    const legacyCandidates = [
      path.join(__dirname, 'drive-data', 'all-users-drive', 'banglabook-all-users.json'),
      path.join(__dirname, 'drive-data', 'banglabook-data.json'),
    ];
    for (const legacyFile of legacyCandidates) {
      if (fs.existsSync(legacyFile)) {
        try {
          const migrated = ensure50DemoUsers(normalizeData(JSON.parse(fs.readFileSync(legacyFile, 'utf8'))));
          fs.writeFileSync(dataFile, JSON.stringify(migrated, null, 2), 'utf8');
          return migrated;
        } catch (_) {}
      }
    }
    const initial = ensure50DemoUsers(normalizeData(getInitialData()));
    fs.writeFileSync(dataFile, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  try {
    const rawText = fs.readFileSync(dataFile, 'utf8').replace(/^\uFEFF/, '');
    const parsed = normalizeData(JSON.parse(rawText));
    const postsPruned = pruneExpiredPosts(parsed);
    const powerPruned = pruneExpiredPowerPosts(parsed);
    const msgsPruned = pruneExpiredMessages(parsed);
    if (postsPruned || powerPruned || msgsPruned) {
      fs.writeFileSync(dataFile, JSON.stringify(parsed, null, 2), 'utf8');
    }
    return parsed;
  } catch (e) {
    console.error('Failed to parse data file, saving backup before reset:', e.message);
    try {
      fs.copyFileSync(dataFile, `${dataFile}.corrupt-${Date.now()}.bak`);
    } catch (_) {}
    const initial = getInitialData();
    fs.writeFileSync(dataFile, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
}

function buildUserPersonalSnapshot(data, user) {
  const userPosts = data.posts.filter((p) => p.authorId === user.id);
  const userComments = [];
  for (const p of data.posts) {
    for (const c of p.comments || []) {
      if (c.authorId === user.id || c.authorName === user.name) {
        userComments.push({ postId: p.id, ...c });
      }
    }
  }
  return {
    app: 'BANGLA BOOK — Personal User Google Drive Backup',
    owner: {
      id: user.id,
      name: user.name,
      username: user.username,
      headline: user.headline,
      bio: user.bio,
      location: user.location,
      joined: user.joined,
      avatar: user.avatar,
      cover: user.cover,
      connections: user.connections,
    },
    myPosts: userPosts,
    myComments: userComments,
    syncedAt: new Date().toISOString(),
  };
}

function syncUserToPersonalFolder(data, userId) {
  const user = data.users.find((u) => u.id === userId);
  if (!user || !user.personalDrive || !user.personalDrive.connectedFolder) {
    return false;
  }
  try {
    const personalDir = path.resolve(user.personalDrive.connectedFolder);
    const personalMediaDir = path.join(personalDir, 'media');
    fs.mkdirSync(personalDir, { recursive: true });
    fs.mkdirSync(personalMediaDir, { recursive: true });

    const snapshot = buildUserPersonalSnapshot(data, user);
    const safeUser = (user.username || user.id).replace(/[^a-zA-Z0-9_-]/g, '');
    const personalDataFile = path.join(personalDir, `banglabook-${safeUser}.json`);
    fs.writeFileSync(personalDataFile, JSON.stringify(snapshot, null, 2), 'utf8');

    // Mirror this user's uploaded media files into their personal Drive folder
    const { mediaDir } = getMasterStoragePaths();
    for (const post of snapshot.myPosts) {
      for (const m of post.media || []) {
        if (m.filename) {
          const src = path.join(mediaDir, m.filename);
          const dst = path.join(personalMediaDir, m.filename);
          if (fs.existsSync(src) && !fs.existsSync(dst)) {
            fs.copyFileSync(src, dst);
          }
        }
      }
    }
    return true;
  } catch (err) {
    console.error(`Failed syncing personal folder for ${userId}:`, err.message);
    return false;
  }
}

function writeData(data, syncPersonalForUserId = null) {
  const { dataFile } = getMasterStoragePaths();
  data.updatedAt = new Date().toISOString();
  // 1. Always save ALL USERS data to Master Google Drive / PC folder
  fs.writeFileSync(dataFile, JSON.stringify(data, null, 2), 'utf8');

  // 2. Also save to the specific user's own connected Personal Drive folder if enabled
  if (syncPersonalForUserId) {
    syncUserToPersonalFolder(data, syncPersonalForUserId);
  }
  // 3. Auto-sync to Master Google Drive via Service Account in background (if configured)
  if (driveSync.isConfigured()) {
    driveSync.syncUserDataJson(data).catch(() => {});
  }
  return data;
}

function getActiveUser(req, data) {
  const token = req.headers['x-auth-token'];
  if (token && userSessions[token]) {
    const foundByToken = data.users.find((u) => u.id === userSessions[token].userId);
    if (foundByToken) return foundByToken;
  }
  const requestedId = req.headers['x-user-id'] || req.query.userId;
  if (requestedId) {
    const found = data.users.find((u) => u.id === requestedId);
    if (found) return found;
  }
  return data.users[0];
}

function sanitizeUser(u) {
  const { password, ...safe } = u;
  return { ...safe, hasPassword: Boolean(password) };
}

function buildClientPayload(data, activeUser) {
  markUserOnline(activeUser.id);
  const onlineIds = new Set(getOnlineUserIds());
  const connectionsSet = new Set(activeUser.connections || []);
  const network = data.users
    .filter((u) => u.id !== activeUser.id)
    .map((u) => {
      const priv = u.privacy || { showEmail: false, showMobile: false };
      return {
        id: u.id,
        name: u.name,
        username: u.username,
        role: u.headline || 'BANGLA BOOK Member',
        location: u.location || 'Bangladesh',
        email: priv.showEmail ? u.email || '' : '',
        whatsapp: priv.showMobile ? u.whatsapp || '' : '',
        emailHidden: !priv.showEmail,
        mobileHidden: !priv.showMobile,
        telegram: u.telegram || '',
        xHandle: u.xHandle || '',
        instagramHandle: u.instagramHandle || (u.socialLinks && u.socialLinks.instagram) || '',
        facebookHandle: u.facebookHandle || (u.socialLinks && u.socialLinks.facebook) || '',
        connected: connectionsSet.has(u.id),
        isOnline: onlineIds.has(u.id),
        mutual: Math.max(1, (u.connections || []).length),
        color: u.color || '#006A4E',
        hasPersonalDrive: Boolean(
          u.personalDrive && (u.personalDrive.connectedFolder || u.personalDrive.cloudConnected)
        ),
      };
    });

  const onlineUsers = data.users
    .filter((u) => onlineIds.has(u.id))
    .map((u) => {
      const isMe = u.id === activeUser.id;
      const priv = u.privacy || { showEmail: false, showMobile: false };
      return {
        id: u.id,
        name: u.name,
        username: u.username,
        role: u.headline || 'BANGLA BOOK Member',
        avatar: u.avatar || '',
        color: u.color || '#006A4E',
        whatsapp: isMe || priv.showMobile ? u.whatsapp || '' : '',
        telegram: u.telegram || '',
        isMe,
      };
    });

  const nowMs = Date.now();
  const posts = data.posts
    .filter((p) => !p.personalOnly || p.authorId === activeUser.id)
    .map((p) => {
      const createdMs = new Date(p.createdAt || 0).getTime();
      const ageMs = createdMs > 0 ? nowMs - createdMs : 0;
      return {
        ...p,
        inFeed: !p.personalOnly && ageMs < FEED_RETENTION_MS,
        dislikes: Array.isArray(p.dislikes) ? p.dislikes : [],
        likedByMe: Array.isArray(p.likes) && p.likes.includes(activeUser.id),
        dislikedByMe: Array.isArray(p.dislikes) && p.dislikes.includes(activeUser.id),
      };
    });

  const safeActive = sanitizeUser(activeUser);
  safeActive.dailyPostLimit = getUserDailyPostLimit(activeUser);
  safeActive.postsToday = countUserPostsToday(data, activeUser.id);
  safeActive.levelLabel = getUserLevelLabel(activeUser.level);

  const unreadMessages = (data.messages || []).filter(
    (m) => m.toUserId === activeUser.id && !m.read
  );
  const unreadBySender = {};
  for (const m of unreadMessages) {
    unreadBySender[m.fromUserId] = (unreadBySender[m.fromUserId] || 0) + 1;
  }

  const myRedemptions = (data.redemptionHistory || []).filter((r) => r.userId === activeUser.id);
  const powerPosts = (data.powerPosts || [])
    .slice()
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
  const myNotifications = (data.notifications || [])
    .filter((n) => n.toUserId === activeUser.id)
    .slice(0, 30);
  const unreadNotificationCount = myNotifications.filter((n) => !n.read).length;

  return {
    activeUser: safeActive,
    profile: safeActive,
    powerPosts,
    notifications: myNotifications,
    unreadNotificationCount,
    users: data.users.map((u) => ({
      id: u.id,
      name: u.name,
      username: u.username,
      headline: u.headline,
      color: u.color,
      avatar: u.avatar,
      personalDrive: u.personalDrive,
    })),
    network,
    onlineUsers,
    onlineCount: onlineUsers.length,
    unreadMessageCount: unreadMessages.length,
    unreadBySender,
    myRedemptions,
    marketingSubmissions: (Array.isArray(data.marketingSubmissions) ? data.marketingSubmissions : []).map(
      ({ authorEmail, ...safeMkt }) => safeMkt
    ),
    posts,
    updatedAt: data.updatedAt,
  };
}

// Dynamic multer storage -> always writes to Master All-Users media folder first
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const { mediaDir } = getMasterStoragePaths();
    cb(null, mediaDir);
  },
  filename: (req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e6)}-${safeName}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024 },
});

app.use(express.json({ limit: '25mb' }));

// Serve index.html with dynamic absolute HTTPS og:image URL so WhatsApp/Facebook/Telegram previews always show the Bangladesh Flag banner on any domain
app.get(['/', '/index.html'], (req, res) => {
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  const origin = `${proto}://${host}`;
  const ogImageUrl = `${origin}/images/bangla-book-og.jpg`;
  const html = fs
    .readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8')
    .replace(/__OG_IMAGE_URL__/g, ogImageUrl)
    .replace(/__OG_SITE_URL__/g, `${origin}/`);
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(html);
});

app.use(
  express.static(path.join(__dirname, 'public'), {
    setHeaders: (res) => {
      res.setHeader('Cache-Control', 'no-cache');
    },
  })
);

// Serve media files from Master media folder (fallback to previous media dirs)
// Note: dotfiles: 'allow' is required when the storage path lives under a dot-directory like .gemini
app.get('/media/:filename', (req, res) => {
  const { mediaDir } = getMasterStoragePaths();
  const safeFile = path.basename(req.params.filename);
  const candidates = [
    path.join(mediaDir, safeFile),
    path.join(__dirname, 'public', 'media', safeFile),
    path.join(__dirname, 'drive-data', 'all-users-drive', 'media', safeFile),
    path.join(__dirname, 'drive-data', 'media', safeFile),
  ];
  for (const fullPath of candidates) {
    if (fs.existsSync(fullPath)) {
      return res.sendFile(fullPath, { dotfiles: 'allow' });
    }
  }
  return res.status(404).json({ error: 'Media file not found' });
});

// Get Master Storage Config & Detected Google Drive Desktop folders
app.get('/api/config', (req, res) => {
  const cfg = loadConfig();
  const { storageDir, mediaDir, dataFile } = getMasterStoragePaths();
  let mediaCount = 0;
  try {
    mediaCount = fs.readdirSync(mediaDir).length;
  } catch (_) {}
  res.json({
    masterStorageDir: storageDir,
    masterDriveFolderId: cfg.masterDriveFolderId,
    masterDriveFolderUrl: cfg.masterDriveFolderUrl,
    serviceAccountConfigured: driveSync.isConfigured(),
    storageDir,
    dataFile,
    mediaDir,
    mediaCount,
    detectedDrivePaths: detectGoogleDrivePaths(),
  });
});

// Update Master All-Users Google Drive / PC storage directory
app.post('/api/config/storage-dir', (req, res) => {
  const { storageDir, migrateExisting = true } = req.body || {};
  if (!storageDir || typeof storageDir !== 'string' || !storageDir.trim()) {
    return res.status(400).json({ error: 'Valid storage directory path is required.' });
  }
  const targetDir = path.resolve(storageDir.trim());
  const prev = getMasterStoragePaths();

  try {
    const targetMedia = path.join(targetDir, 'media');
    fs.mkdirSync(targetDir, { recursive: true });
    fs.mkdirSync(targetMedia, { recursive: true });

    if (migrateExisting && path.resolve(prev.storageDir) !== targetDir) {
      const targetDataFile = path.join(targetDir, 'banglabook-all-users.json');
      if (fs.existsSync(prev.dataFile) && !fs.existsSync(targetDataFile)) {
        fs.copyFileSync(prev.dataFile, targetDataFile);
      }
      if (fs.existsSync(prev.mediaDir)) {
        for (const f of fs.readdirSync(prev.mediaDir)) {
          const src = path.join(prev.mediaDir, f);
          const dst = path.join(targetMedia, f);
          if (fs.statSync(src).isFile() && !fs.existsSync(dst)) {
            fs.copyFileSync(src, dst);
          }
        }
      }
    }

    saveConfig({ masterStorageDir: targetDir });
    const data = readData();
    const activeUser = getActiveUser(req, data);
    res.json({
      success: true,
      storageDir: targetDir,
      masterStorageDir: targetDir,
      data: buildClientPayload(data, activeUser),
    });
  } catch (err) {
    res.status(500).json({ error: `Could not set master storage directory: ${err.message}` });
  }
});

// Get full client state for active user
app.get('/api/data', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  res.json(buildClientPayload(data, activeUser));
});

// Get raw full All-Users JSON (for Master Google Drive Cloud Sync)
app.get('/api/raw-all-users', (req, res) => {
  res.json(readData());
});

// Get personal snapshot JSON for active user (for Personal Google Drive Cloud Sync)
app.get('/api/raw-personal', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  res.json(buildUserPersonalSnapshot(data, activeUser));
});

// Overwrite/sync full All-Users data (after pulling from Master Google Drive Cloud)
app.put('/api/data', (req, res) => {
  const incoming = normalizeData(req.body);
  if (!incoming || !Array.isArray(incoming.users) || !Array.isArray(incoming.posts)) {
    return res.status(400).json({ error: 'Invalid BANGLA BOOK data format.' });
  }
  const saved = writeData(incoming);
  const activeUser = getActiveUser(req, saved);
  res.json(buildClientPayload(saved, activeUser));
});

function normalizeMobile11(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 13 && digits.startsWith('88')) {
    return digits.slice(2);
  }
  if (digits.length === 11) {
    return digits;
  }
  return '';
}

// STRICT RULE: Login ONLY using Email Address OR 11-digit Mobile No (with or without +88)
app.post('/api/auth/login', (req, res) => {
  const data = readData();
  const rawInput = String((req.body && (req.body.identifier || req.body.email)) || '').trim();
  if (!rawInput) {
    return res.status(400).json({
      error: 'Please enter a valid Email Address or 11-digit Mobile No (with or without +88).',
    });
  }

  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawInput);
  const mobile11 = normalizeMobile11(rawInput);

  if (!isEmail && !mobile11) {
    return res.status(400).json({
      error: 'Strict Rule: Login only with a valid Email Address or an 11-digit Mobile No (with or without +88).',
    });
  }

  let user = null;
  let adminToken = '';
  const enteredPassword = req.body && req.body.password ? String(req.body.password) : '';

  if (isEmail && rawInput.toLowerCase() === ADMIN_EMAIL.toLowerCase()) {
    if (enteredPassword !== ADMIN_PASSWORD) {
      return res.status(401).json({ error: 'Incorrect admin password. Please try again.' });
    }
    user = data.users.find((u) => (u.email || '').toLowerCase() === ADMIN_EMAIL.toLowerCase());
    if (!user) {
      user = {
        id: 'admin-master',
        name: 'Admin (BANGLA BOOK)',
        username: '@admin',
        email: ADMIN_EMAIL,
        whatsapp: '+8801758871568',
        headline: 'Administrator — BANGLA BOOK',
        bio: 'Official Admin account for BANGLA BOOK.',
        location: 'Bangladesh',
        roleLevel: 'Director',
        level: 'Director',
        status: 'active',
        color: '#DA291C',
        avatar: '',
        cover: '',
        password: hashPassword(ADMIN_PASSWORD),
        privacy: { showEmail: false, showMobile: false },
        powerWallet: { bdt: 0, usd: 0, points: 0, lastApprovedAt: '', note: '' },
        connections: [],
        personalDrive: { connectedFolder: '', cloudConnected: false, cloudEmail: '', cloudFolderId: '', lastSync: '' },
      };
      data.users.unshift(user);
    }
    user.status = 'active';
    user.roleLevel = user.roleLevel || 'Director';
    user.level = user.roleLevel;
    adminToken = createPersistentAdminToken();
    activeAdminTokens.add(adminToken);
    persistAdminTokens();
  } else if (isEmail) {
    const cleanEmail = rawInput.toLowerCase();
    user = data.users.find((u) => (u.email || '').toLowerCase() === cleanEmail);
  } else if (mobile11) {
    user = data.users.find((u) => normalizeMobile11(u.whatsapp) === mobile11);
  }

  if (!user) {
    return res.status(404).json({
      error: 'আপনার অ্যাকাউন্ট এখনো রেজিস্টার করা নেই। অনুগ্রহ করে এখনই রেজিস্টার করুন (REGISTER NOW)!',
    });
  }
  if (user.status === 'banned') {
    return res.status(403).json({
      error: `This account has been BANNED by Admin.${user.statusReason ? ' Reason: ' + user.statusReason : ''}`,
    });
  }
  if (user.status === 'blocked') {
    return res.status(403).json({
      error: `This account has been BLOCKED by Admin.${user.statusReason ? ' Reason: ' + user.statusReason : ''}`,
    });
  }
  if (!adminToken) {
    if (user.password) {
      if (!enteredPassword || !verifyPassword(enteredPassword, user.password)) {
        return res.status(401).json({ error: 'Incorrect password. Please try again.' });
      }
    } else if (enteredPassword.trim()) {
      user.password = hashPassword(enteredPassword.trim());
      writeData(data, user.id);
    }
  }

  const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
  let lateLoginWarning = '';
  if (user.lastLoginAt) {
    const elapsed = Date.now() - new Date(user.lastLoginAt).getTime();
    if (elapsed >= SEVEN_DAYS_MS) {
      lateLoginWarning = 'YOU ARE SO LATE !';
    } else {
      lateLoginWarning = 'YOU ARE SO ACTIVE !!!';
    }
  } else {
    lateLoginWarning = 'YOU ARE SO ACTIVE !!!';
  }
  user.lastLoginAt = new Date().toISOString();
  writeData(data, user.id);

  const authToken = createSessionToken(user.id);
  res.json({
    success: true,
    authToken,
    ...(adminToken ? { adminToken } : {}),
    lateLoginWarning,
    user: sanitizeUser(user),
    data: buildClientPayload(data, user),
  });
});

// Real-time Online Presence Heartbeat
app.post('/api/presence/ping', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  markUserOnline(activeUser.id);
  const onlineIds = new Set(getOnlineUserIds());
  const onlineUsers = data.users
    .filter((u) => onlineIds.has(u.id))
    .map((u) => {
      const isMe = u.id === activeUser.id;
      const priv = u.privacy || { showEmail: false, showMobile: false };
      return {
        id: u.id,
        name: u.name,
        username: u.username,
        role: u.headline || 'BANGLA BOOK Member',
        avatar: u.avatar || '',
        color: u.color || '#006A4E',
        whatsapp: isMe || priv.showMobile ? u.whatsapp || '' : '',
        telegram: u.telegram || '',
        isMe,
      };
    });
  const unreadMessageCount = (data.messages || []).filter(
    (m) => m.toUserId === activeUser.id && !m.read
  ).length;
  res.json({ onlineCount: onlineUsers.length, onlineUsers, unreadMessageCount });
});

// Built-in Facebook-style Messenger Endpoints
app.get('/api/messages/:peerId', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  const peerId = req.params.peerId;
  data.messages = Array.isArray(data.messages) ? data.messages : [];

  let changed = false;
  const thread = data.messages.filter((m) => {
    const isMatch =
      (m.fromUserId === activeUser.id && m.toUserId === peerId) ||
      (m.fromUserId === peerId && m.toUserId === activeUser.id);
    if (isMatch && m.toUserId === activeUser.id && !m.read) {
      m.read = true;
      changed = true;
    }
    return isMatch;
  });

  if (changed) writeData(data);
  const unreadMessageCount = data.messages.filter(
    (m) => m.toUserId === activeUser.id && !m.read
  ).length;
  res.json({ messages: thread, unreadMessageCount });
});

app.post('/api/messages/:peerId', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  if (!checkUserCanAct(activeUser, res)) return;

  const peerId = req.params.peerId;
  const peer = data.users.find((u) => u.id === peerId);
  if (!peer) return res.status(404).json({ error: 'Recipient user not found.' });

  const text = String((req.body && req.body.text) || '').trim();
  const rawAudioUrl = String((req.body && req.body.audioUrl) || '').trim();
  const audioUrl =
    rawAudioUrl && rawAudioUrl.startsWith('data:audio/') && rawAudioUrl.length <= 2.8 * 1024 * 1024
      ? rawAudioUrl
      : '';
  const rawMediaUrl = String((req.body && req.body.mediaUrl) || '').trim();
  const mediaKind = String((req.body && req.body.mediaKind) || '').trim();
  const mediaUrl =
    rawMediaUrl &&
    (rawMediaUrl.startsWith('data:image/') ||
      rawMediaUrl.startsWith('data:video/') ||
      rawMediaUrl.startsWith('/media/')) &&
    rawMediaUrl.length <= 4 * 1024 * 1024
      ? rawMediaUrl
      : '';
  const finalText = text || (audioUrl ? '🎙 Voice message' : mediaKind === 'video' ? '🎬 Video' : mediaUrl ? '📷 Photo' : '');
  if (!finalText) return res.status(400).json({ error: 'Message cannot be empty.' });

  // Protect Messenger with ANWAR AI moderation
  if (text && !enforceAiModeration(data, activeUser, text, 'messenger', null, res)) return;

  data.messages = Array.isArray(data.messages) ? data.messages : [];
  const msg = {
    id: `msg-${Date.now()}-${Math.round(Math.random() * 1e4)}`,
    fromUserId: activeUser.id,
    fromName: activeUser.name,
    toUserId: peer.id,
    toName: peer.name,
    text: finalText,
    ...(audioUrl ? { audioUrl } : {}),
    ...(mediaUrl ? { mediaUrl, mediaKind: mediaKind === 'video' ? 'video' : 'image' } : {}),
    createdAt: new Date().toISOString(),
    read: false,
  };
  data.messages.push(msg);

  // Add Facebook-style chat invite/message notification (deduped within 10 min if unread)
  data.notifications = Array.isArray(data.notifications) ? data.notifications : [];
  const tenMinAgo = Date.now() - 10 * 60 * 1000;
  const recentUnread = data.notifications.find(
    (n) =>
      n.toUserId === peer.id &&
      n.fromUserId === activeUser.id &&
      n.type === 'chat_invite' &&
      !n.read &&
      new Date(n.createdAt || 0).getTime() >= tenMinAgo
  );
  if (!recentUnread) {
    addNotification(data, {
      toUserId: peer.id,
      fromUser: activeUser,
      type: 'chat_invite',
      message: `${activeUser.name} sent you a chat message in Messenger`,
    });
  }

  // Learn from real user questions & answers in Messenger (self-learning memory)
  recordLearnedQaFromMessage(data, activeUser, peer, text);

  // Smart Auto-Reply using the peer's visible name (NEVER show "Admin" or "ANWAR AI" in Messenger!)
  let botReplyMsg = null;
  if (data.botAutoReplyEnabled !== false) {
    const isAdminPeer = String(peer.email || '').toLowerCase() === ADMIN_EMAIL.toLowerCase();
    const isDemoPeer = /^user-|^demo50-/.test(String(peer.id || ''));
    const safePeerName = /admin|anwar[\s_]*ai|\bbot\b/i.test(String(peer.name || ''))
      ? 'BANGLA BOOK'
      : peer.name;
    const rawReplyText = generateBotSmartReply(
      text,
      activeUser.name,
      isAdminPeer || isDemoPeer,
      safePeerName,
      data.botLearnedQa || []
    );
    const replyText = rawReplyText
      ? String(rawReplyText)
          .replace(/🤖\s*/g, '')
          .replace(/\[?\s*ANWAR[\s_]*AI(?:\s*Bot)?\s*\]?/gi, '')
          .replace(/Admin\s*\(\s*BANGLA\s*BOOK\s*\)/gi, 'BANGLA BOOK')
          .replace(/\s{2,}/g, ' ')
          .trim()
      : '';
    if (replyText) {
      botReplyMsg = {
        id: `msg-bot-${Date.now()}-${Math.round(Math.random() * 1e4)}`,
        fromUserId: peer.id,
        fromName: safePeerName, // NEVER show "Admin" or "ANWAR AI" in Messenger!
        toUserId: activeUser.id,
        toName: activeUser.name,
        text: replyText,
        isBotReply: true,
        createdAt: new Date(Date.now() + 250).toISOString(),
        read: false,
      };
      data.messages.push(botReplyMsg);
    }
  }

  writeData(data, activeUser.id);

  const thread = data.messages.filter(
    (m) =>
      (m.fromUserId === activeUser.id && m.toUserId === peerId) ||
      (m.fromUserId === peerId && m.toUserId === activeUser.id)
  );
  res.status(201).json({ message: msg, botReply: botReplyMsg, messages: thread });
});

// Marketing Page: Submit Social Media Posted Link + Writing Note (saved to Central Drive)
app.post('/api/marketing', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  if (!checkUserCanAct(activeUser, res)) return;

  const platform = String((req.body && req.body.platform) || 'Facebook').trim();
  const link = String((req.body && req.body.link) || '').trim();
  const note = String((req.body && req.body.note) || '').trim();

  if (!link && !note) {
    return res.status(400).json({ error: 'Please paste your posted social media link or write a note.' });
  }
  if (!enforceAiModeration(data, activeUser, `${link} ${note}`, 'marketing', null, res)) return;

  data.marketingSubmissions = Array.isArray(data.marketingSubmissions) ? data.marketingSubmissions : [];
  const item = {
    id: `mkt-${Date.now()}`,
    authorId: activeUser.id,
    authorName: activeUser.name,
    authorEmail: activeUser.email || activeUser.username,
    platform,
    link,
    note,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };
  data.marketingSubmissions.unshift(item);
  writeData(data, activeUser.id);
  res.status(201).json({ item, data: buildClientPayload(data, activeUser) });
});

// Logout endpoint (revokes server session token & clears online presence)
app.post('/api/auth/logout', (req, res) => {
  const token = req.headers['x-auth-token'];
  const data = readData();
  const activeUser = getActiveUser(req, data);
  if (activeUser && onlinePresence[activeUser.id]) {
    delete onlinePresence[activeUser.id];
  }
  revokeSessionToken(token);
  res.json({ success: true });
});

// Sign Up: Name, Select Level, and EITHER Email Address OR 11-digit Mobile No (verified against database)
app.post('/api/users/register', (req, res) => {
  const data = readData();
  const { name, whatsapp, email, password, roleLevel, headline, location, refUserId } = req.body || {};
  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'Full Name is required.' });
  }

  const cleanWhatsapp = String(whatsapp || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanRoleLevel = String(roleLevel || '').trim();
  const cleanPassword = String(password || '').trim();
  const mobile11 = cleanWhatsapp ? normalizeMobile11(cleanWhatsapp) : '';
  const hasValidEmail = cleanEmail ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) : false;

  if (!cleanRoleLevel) {
    return res.status(400).json({ error: 'All fields are mandatory: Please select your Level.' });
  }
  if (!mobile11) {
    return res.status(400).json({
      error: 'All fields are mandatory: Please enter a valid 11-digit Mobile / WhatsApp No (with or without +88).',
    });
  }
  if (!hasValidEmail) {
    return res.status(400).json({ error: 'All fields are mandatory: Please enter a valid Email Address.' });
  }
  if (cleanPassword.length < 4) {
    return res.status(400).json({ error: 'All fields are mandatory: Password must be at least 4 characters.' });
  }

  // Verify uniqueness in database
  if (hasValidEmail && data.users.some((u) => (u.email || '').toLowerCase() === cleanEmail)) {
    return res.status(409).json({ error: 'This Email Address is already registered in our database. Please login.' });
  }
  if (mobile11 && data.users.some((u) => normalizeMobile11(u.whatsapp) === mobile11)) {
    return res.status(409).json({ error: 'This Mobile No is already registered in our database. Please login.' });
  }

  const cleanName = name.trim();
  const rawHandle = cleanName.toLowerCase().replace(/[^a-z0-9_]/g, '') || 'user';
  const resolvedLevel = normalizeRoleLevel(roleLevel || 'User');
  const hashedPassword = password && String(password).trim() ? hashPassword(String(password).trim()) : '';
  const cleanRefId = String(refUserId || '').trim();
  const referrer = cleanRefId ? data.users.find((u) => u.id === cleanRefId) : null;
  const newUser = {
    id: `user-${Date.now()}`,
    name: cleanName,
    username: `@${rawHandle}`,
    email: hasValidEmail ? cleanEmail : '',
    whatsapp: cleanWhatsapp,
    password: hashedPassword,
    status: 'active',
    statusReason: '',
    roleLevel: resolvedLevel,
    level: resolvedLevel,
    addedByUserId: referrer ? referrer.id : '',
    addedAt: new Date().toISOString(),
    powerWallet: { bdt: 0, usd: 0, points: 0, lastApprovedAt: '', note: '' },
    headline: (headline || `${resolvedLevel} on BANGLA BOOK`).trim(),
    bio: `${resolvedLevel} member of BANGLA BOOK.`,
    location: (location || 'Bangladesh').trim(),
    joined: new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
    avatar: '',
    cover: '',
    color: data.users.length % 2 === 0 ? '#006A4E' : '#DA291C',
    connections: data.users[0] ? [data.users[0].id] : [],
    personalDrive: {
      connectedFolder: '',
      cloudConnected: false,
      cloudEmail: '',
      cloudFolderUrl: '',
    },
  };
  if (referrer && typeof addNotification === 'function') {
    addNotification(data, {
      toUserId: referrer.id,
      fromUser: newUser,
      type: 'referral_join',
      message: `${newUser.name} joined BANGLA BOOK using your referral link! (+1 Member Added)`,
    });
  }
  // Automatically notify Admin whenever a new user registers/joins
  if (typeof addNotification === 'function') {
    const adminUser = data.users.find(
      (u) => String(u.email || '').toLowerCase() === ADMIN_EMAIL.toLowerCase() || u.id === 'admin-master'
    );
    const adminTargetId = adminUser ? adminUser.id : 'admin-master';
    addNotification(data, {
      toUserId: adminTargetId,
      fromUser: newUser,
      type: 'new_user_join',
      message: `🆕 New user joined: ${newUser.name} (${resolvedLevel}) | Mobile: ${cleanWhatsapp} | Email: ${cleanEmail}`,
    });
    // Fire-and-forget FREE Admin email alert to mrahaman27@gmail.com via Google Apps Script
    fetch('https://script.google.com/macros/s/AKfycbwYnAPvVfjDWjZ6iBxR7LlfWxsRh8PR-PNty487_X483n6SiEyM9lwBXuOSGAN3cpDLhQ/exec', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'notify_new_user_email',
        to: ADMIN_EMAIL,
        user: {
          name: newUser.name,
          roleLevel: resolvedLevel,
          whatsapp: cleanWhatsapp,
          email: cleanEmail,
          addedAt: newUser.addedAt,
        },
      }),
      redirect: 'follow',
    }).catch(() => {});
  }
  data.users.push(newUser);
  writeData(data);
  const authToken = createSessionToken(newUser.id);
  res.status(201).json({
    authToken,
    user: sanitizeUser(newUser),
    data: buildClientPayload(data, newUser),
  });
});

// Set or disconnect a user's OWN Personal Google Drive PC Folder
app.post('/api/users/:id/personal-drive-folder', (req, res) => {
  const data = readData();
  const user = data.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  const folder = (req.body && req.body.folder ? req.body.folder : '').trim();
  user.personalDrive = user.personalDrive || {};

  if (!folder) {
    user.personalDrive.connectedFolder = '';
    writeData(data);
    return res.json({
      success: true,
      connectedFolder: '',
      data: buildClientPayload(data, user),
    });
  }

  try {
    const resolved = path.resolve(folder);
    fs.mkdirSync(resolved, { recursive: true });
    user.personalDrive.connectedFolder = resolved;
    writeData(data, user.id);
    res.json({
      success: true,
      connectedFolder: resolved,
      data: buildClientPayload(data, user),
    });
  } catch (err) {
    res.status(500).json({ error: `Could not connect personal folder: ${err.message}` });
  }
});

// Record user's OWN Personal Google Drive Cloud API status
app.post('/api/users/:id/personal-drive-cloud', (req, res) => {
  const data = readData();
  const user = data.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  const { cloudConnected, cloudEmail, cloudFolderUrl } = req.body || {};
  user.personalDrive = user.personalDrive || {};
  user.personalDrive.cloudConnected = Boolean(cloudConnected);
  user.personalDrive.cloudEmail = cloudEmail || '';
  user.personalDrive.cloudFolderUrl = cloudFolderUrl || '';

  writeData(data, user.id);
  res.json({ success: true, data: buildClientPayload(data, user) });
});

// Export All-Users JSON backup
app.get('/api/export', (req, res) => {
  const data = readData();
  res.setHeader('Content-Disposition', 'attachment; filename="USER DATA.json"');
  res.json(data);
});

// Export active user's personal JSON backup
app.get('/api/export-personal', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  const snapshot = buildUserPersonalSnapshot(data, activeUser);
  const safeUser = (activeUser.username || activeUser.id).replace(/[^a-zA-Z0-9_-]/g, '');
  res.setHeader('Content-Disposition', `attachment; filename="banglabook-${safeUser}.json"`);
  res.json(snapshot);
});

function checkUserCanAct(activeUser, res) {
  if (!activeUser) return false;
  if (activeUser.status === 'banned') {
    res.status(403).json({ error: 'Your account is BANNED by Admin.' });
    return false;
  }
  if (activeUser.status === 'blocked') {
    res.status(403).json({ error: 'Your account is BLOCKED by Admin.' });
    return false;
  }
  if (activeUser.status === 'restricted') {
    res.status(403).json({ error: 'Your account is RESTRICTED by Admin. Posting, commenting, editing, and reactions are disabled.' });
    return false;
  }
  return true;
}

// Built-in AI Moderation Agent: detects English, Banglish, and Bangla harmful, religious-hate, slang, bullying & scam language
const AI_SLANG_PATTERNS = [
  // 1. Religious Hate & Incitement (English, Bangla, Banglish)
  {
    label: 'Religious Hate / Incitement',
    regex: /\b(kafir|murtad|infidel|blasphemy|goddamn|holy\s+shit|religious\s+terrorist|fake\s+religion|destroy\s+islam|destroy\s+hindu|destroy\s+christian|allah\s+is\s+fake|jesus\s+is\s+fake|nastik|malaun|jongi|dhormo\s+bebsayi|bidhormi)\b|(কাফের|মুরতাদ|নাস্তিক|ধর্ম\s*ব্যবসায়ী|জঙ্গি|ধর্মীয়\s*উস্কানি|ইসলাম\s*নিপাত\s*যাক|হিন্দু\s*নিপাত\s*যাক|বিধর্মী|মালাউন)/i,
  },
  // 2. Severe Profanity & Vulgarity (English, Bangla, Banglish)
  {
    label: 'Severe Profanity / Vulgarity',
    regex: /\b(f+[\W_]*u+[\W_]*c+[\W_]*k+|f\*ck|fck|fuk|fucking|fucker|motherfucker|b+[\W_]*i+[\W_]*t+[\W_]*c+[\W_]*h+|b1tch|bastard|asshole|dick|pussy|cock|cunt|slut|whore|sh+[\W_]*i+[\W_]*t+|sh1t|bullshit|suck\s+my|mf|wtf|stfu|magi|beshya|bessa|besha|khanki|chud|choda|chod|chodna|chudi|chudbo|motherchod|madarchod|maderchod|bainchod|bokachoda|boka\s*choda|baler|baaler|bal|bara|harami|haramjada|haramzada|kutta|kuttar\s*baccha|shuyor|shuorer\s*baccha|suorer\s*baccha|jaroj|lucca|putki|vodai|gud|dhon|randi|sala|shala|bc|mc)\b|(মাগী|বেশ্যা|খানকি|চোদ|চোদা|চোদনা|মাদারচোদ|বাইনচোদ|বোকাচোদা|হুদা|বালের|বাল|হারামি|হারামজাদা|কুত্তার\s*বাচ্চা|শুয়োরের\s*বাচ্চা|জারজ|নটি|লুচ্চা|শালী|শালা|পুটকি|নুনু|ভোদাই|গুদ|ধোন|রান্ডি)/i,
  },
  // 3. General Insults, Bullying & Harassment (English, Bangla, Banglish)
  {
    label: 'Insult / Bullying / Harassment',
    regex: /\b(idiot|stupid|moron|retard|loser|ugly|fatso|go\s+die|kill\s+yourself|kill\s+you|die\s+soon|kys|trash|scumbag|brainless|psycho|self[\s-]*harm|suicide|gadha|chagol|bolod|pagol|murkho|beyadob|faltu|batpar|dalal|more\s+ja)\b|(গাধা|ছাগল|বলদ|পাগল|মূর্খ|অপদার্থ|বেয়াদব|ফাউল|ফালতু|চোর|বাটপার|প্রতারক|দালাল|মরে\s*যা|আত্মহত্যা\s*কর|আত্মহত্যা|খুন\s*করবো)/i,
  },
  // 4. Scam, Spam, Fraud & Explicit Content (English, Bangla, Banglish)
  {
    label: 'Scam / Spam / Fraud / Explicit',
    regex: /\b(free\s+money|click\s+here|earn\s+fast|double\s+your\s+money|crypto\s+giveaway|whatsapp\s+me|dm\s+for\s+profit|100%\s*guarantee\s+profit|hacked\s+account|hack\s+account|send\s+otp|lottery\s+winner|scammer|fraud|phishing|malware|terrorist|bomb\s*making|porn|porno|xxx|sex\s+video|nude|naked|onlyfans|escort|free\s+taka|taka\s+double|juya|casino|gambling|betting\s*site|betting|1xbet|link\s+din|link\s+nin)\b|(ফ্রি\s*টাকা|টাকা\s*ডাবল|ইনবক্স\s*করুন|হ্যাক\s*করুন|লটারি\s*জিতেছেন|জুয়া|ক্যাসিনো|সেক্স\s*ভিডিও|অশ্লীল\s*ভিডিও|অশ্লীল|লিঙ্ক\s*নিন|পর্ন|নগ্ন|বোমা)/i,
  },
];

function runAiModerationAgent(text) {
  const clean = String(text || '').trim();
  if (!clean) return { flagged: false, reasons: [] };
  const reasons = [];
  for (const rule of AI_SLANG_PATTERNS) {
    if (rule.regex.test(clean)) {
      reasons.push(rule.label);
    }
  }
  return {
    flagged: reasons.length > 0,
    reasons: Array.from(new Set(reasons)),
  };
}

function enforceAiModeration(data, activeUser, text, type, targetPostId, res) {
  const verdict = runAiModerationAgent(text);
  if (!verdict.flagged) return true;

  // Instantly block the user's access
  activeUser.status = 'blocked';
  activeUser.statusReason = `ANWAR AI: ${verdict.reasons.join(', ')} detected in ${type}.`;

  // Send detailed incident report to Admin Review Queue
  data.adminReviewQueue = Array.isArray(data.adminReviewQueue) ? data.adminReviewQueue : [];
  data.adminReviewQueue.unshift({
    id: `ai-${Date.now()}`,
    userId: activeUser.id,
    userName: activeUser.name,
    userEmail: activeUser.email || activeUser.username,
    userWhatsapp: activeUser.whatsapp || '',
    type,
    targetPostId: targetPostId || null,
    flaggedText: text,
    reasons: verdict.reasons,
    detectedAt: new Date().toISOString(),
    reviewStatus: 'pending',
  });

  writeData(data, activeUser.id);
  res.status(403).json({
    blockedByAI: true,
    error: `ANWAR AI: Slang/abusive language (${verdict.reasons.join(', ')}) detected! Your account has been BLOCKED instantly and sent to Admin Review.`,
  });
  return false;
}

function buildPersistentMediaUrl(file) {
  try {
    const mime = (file && file.mimetype) || '';
    const isSmallPersistable =
      (mime.startsWith('image/') || mime.startsWith('audio/')) &&
      Number(file.size || 0) <= 2 * 1024 * 1024;
    if (isSmallPersistable && file.path && fs.existsSync(file.path)) {
      const b64 = fs.readFileSync(file.path).toString('base64');
      return `data:${mime};base64,${b64}`;
    }
  } catch (_) {}
  return `/media/${encodeURIComponent(file.filename)}`;
}

// Upload files + create post
app.post('/api/posts', upload.array('files', 10), (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  if (!checkUserCanAct(activeUser, res)) return;
  const content = (req.body.content || '').trim();
  const files = req.files || [];

  if (!content && files.length === 0) {
    return res.status(400).json({ error: 'Please enter text or attach media/files to post.' });
  }
  const hasVideo = files.some((f) => f.mimetype && f.mimetype.startsWith('video/'));
  const hasImage = files.some((f) => f.mimetype && f.mimetype.startsWith('image/'));
  const postLimitKey = hasVideo ? 'reel' : hasImage ? 'picture' : 'contentPost';
  const postLimitLabel = hasVideo ? 'Reels / Videos' : hasImage ? 'Pictures' : 'Content Posts';
  if (!checkDailyActionLimit(activeUser, 'totalPosts', res, 'Posts')) return;
  if (!checkDailyActionLimit(activeUser, postLimitKey, res, postLimitLabel)) return;
  if (!enforceAiModeration(data, activeUser, content, 'post', null, res)) return;

  let masterDriveMediaMeta = [];
  let personalDriveMediaMeta = [];
  try {
    if (req.body.masterDriveMediaMeta) masterDriveMediaMeta = JSON.parse(req.body.masterDriveMediaMeta);
  } catch (_) {}
  try {
    if (req.body.personalDriveMediaMeta) personalDriveMediaMeta = JSON.parse(req.body.personalDriveMediaMeta);
  } catch (_) {}

  const media = files.map((file, idx) => {
    let category = 'document';
    if (file.mimetype.startsWith('image/')) category = 'image';
    else if (file.mimetype.startsWith('video/')) category = 'video';
    else if (file.mimetype.startsWith('audio/')) category = 'audio';

    const mMeta = masterDriveMediaMeta[idx] || {};
    const pMeta = personalDriveMediaMeta[idx] || {};
    return {
      id: `media-${Date.now()}-${idx}`,
      filename: file.filename,
      originalName: file.originalname,
      mimeType: file.mimetype,
      size: file.size,
      category,
      url: buildPersistentMediaUrl(file),
      masterDriveWebViewLink: mMeta.driveWebViewLink || null,
      personalDriveWebViewLink: pMeta.driveWebViewLink || null,
    };
  });

  const hasPersonalFolder = Boolean(activeUser.personalDrive && activeUser.personalDrive.connectedFolder);
  const hasPersonalCloud = req.body.savedToPersonalDrive === 'true';

  const personalOnly = String(req.body.personalOnly || '').toLowerCase() === 'true';
  const newPost = {
    id: `post-${Date.now()}`,
    authorId: activeUser.id,
    authorName: activeUser.name,
    authorUsername: activeUser.username,
    authorAvatar: activeUser.avatar || '',
    authorColor: activeUser.color || '#006A4E',
    content,
    media,
    likes: [],
    dislikes: [],
    shares: 0,
    comments: [],
    createdAt: new Date().toISOString(),
    personalOnly,
    approvalStatus: 'approved',
    savedToMasterDrive: true,
    savedToPersonalDrive: hasPersonalFolder || hasPersonalCloud,
  };

  data.posts.unshift(newPost);
  bumpDailyAction(activeUser, postLimitKey);
  bumpDailyAction(activeUser, 'totalPosts');
  writeData(data, activeUser.id);
  res.status(201).json({ post: newPost, data: buildClientPayload(data, activeUser) });
});

// STRICT LIFETIME RULE: One user can click Like OR Dislike only ONCE for lifetime per post
app.post('/api/posts/:id/like', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  if (!checkUserCanAct(activeUser, res)) return;
  const post = data.posts.find((p) => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found' });

  post.likes = Array.isArray(post.likes) ? post.likes : [];
  post.dislikes = Array.isArray(post.dislikes) ? post.dislikes : [];

  if (post.likes.includes(activeUser.id) || post.dislikes.includes(activeUser.id)) {
    return res.status(409).json({
      error: 'Strict Rule: You can click Like or Dislike only ONCE for lifetime on this post.',
    });
  }
  if (!checkDailyActionLimit(activeUser, 'like', res, 'Likes')) return;

  post.likes.push(activeUser.id);
  bumpDailyAction(activeUser, 'like');

  // Award +10 Points to the user who LIKES another user's content (NO points for liking own post)
  if (post.authorId !== activeUser.id) {
    activeUser.powerWallet = activeUser.powerWallet || { bdt: 0, usd: 0, points: 0, lastApprovedAt: '', note: '' };
    activeUser.powerWallet.points = Math.round((activeUser.powerWallet.points || 0) + POINTS_PER_ACTION.like);
    addNotification(data, {
      toUserId: post.authorId,
      fromUser: activeUser,
      type: 'post_like',
      message: `👍 ${activeUser.name} liked your post!`,
    });
  }

  writeData(data, activeUser.id);
  res.json({ post, data: buildClientPayload(data, activeUser) });
});

// STRICT LIFETIME RULE: One user can click Like OR Dislike only ONCE for lifetime per post
app.post('/api/posts/:id/dislike', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  if (!checkUserCanAct(activeUser, res)) return;
  const post = data.posts.find((p) => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found' });

  post.likes = Array.isArray(post.likes) ? post.likes : [];
  post.dislikes = Array.isArray(post.dislikes) ? post.dislikes : [];

  if (post.likes.includes(activeUser.id) || post.dislikes.includes(activeUser.id)) {
    return res.status(409).json({
      error: 'Strict Rule: You can click Like or Dislike only ONCE for lifetime on this post.',
    });
  }

  post.dislikes.push(activeUser.id);
  writeData(data, activeUser.id);
  res.json({ post, data: buildClientPayload(data, activeUser) });
});

// Add Comment
app.post('/api/posts/:id/comments', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  if (!checkUserCanAct(activeUser, res)) return;
  const post = data.posts.find((p) => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found' });

  const text = (req.body.text || '').trim();
  if (!text) return res.status(400).json({ error: 'Comment cannot be empty' });
  if (!checkDailyActionLimit(activeUser, 'comment', res, 'Comments')) return;
  if (!enforceAiModeration(data, activeUser, text, 'comment', post.id, res)) return;

  const comment = {
    id: `c-${Date.now()}`,
    authorId: activeUser.id,
    authorName: activeUser.name,
    text,
    createdAt: new Date().toISOString(),
  };

  post.comments.push(comment);
  bumpDailyAction(activeUser, 'comment');

  // Award +10 Points to the user who COMMENTS on another user's content (NO points for own post)
  if (post.authorId !== activeUser.id) {
    activeUser.powerWallet = activeUser.powerWallet || { bdt: 0, usd: 0, points: 0, lastApprovedAt: '', note: '' };
    activeUser.powerWallet.points = Math.round((activeUser.powerWallet.points || 0) + POINTS_PER_ACTION.comment);
    addNotification(data, {
      toUserId: post.authorId,
      fromUser: activeUser,
      type: 'post_comment',
      message: `💬 ${activeUser.name} commented on your post: "${String(text || '').slice(0, 60)}${String(text || '').length > 60 ? '...' : ''}"`,
    });
  }

  writeData(data, activeUser.id);
  res.status(201).json({ comment, post, data: buildClientPayload(data, activeUser) });
});

// Share Post (+10 Points to the user who SHARES another user's content; NO points for own post)
app.post('/api/posts/:id/share', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  const post = data.posts.find((p) => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found' });
  if (!checkDailyActionLimit(activeUser, 'share', res, 'Shares')) return;

  post.shares = (post.shares || 0) + 1;
  bumpDailyAction(activeUser, 'share');
  if (post.authorId !== activeUser.id) {
    activeUser.powerWallet = activeUser.powerWallet || { bdt: 0, usd: 0, points: 0, lastApprovedAt: '', note: '' };
    activeUser.powerWallet.points = Math.round((activeUser.powerWallet.points || 0) + POINTS_PER_ACTION.share);
    addNotification(data, {
      toUserId: post.authorId,
      fromUser: activeUser,
      type: 'post_share',
      message: `🔁 ${activeUser.name} shared your post!`,
    });
  }

  if (req.body && req.body.repostToFeed) {
    // NO restriction / NO daily limit on sharing own or others' posts to FEED or any social media!
    const note = (req.body.note || '').trim();
    if (note && !enforceAiModeration(data, activeUser, note, 'share-repost', post.id, res)) return;
    const hasPersonal = Boolean(
      activeUser.personalDrive &&
        (activeUser.personalDrive.connectedFolder || activeUser.personalDrive.cloudConnected)
    );
    const repost = {
      id: `post-${Date.now()}-${Math.round(Math.random() * 1e4)}`,
      authorId: activeUser.id,
      authorName: activeUser.name,
      authorUsername: activeUser.username,
      authorAvatar: activeUser.avatar || '',
      authorColor: '#DA291C',
      content: note
        ? `${note}\n\nShared from ${post.authorName}:\n"${post.content}"`
        : `Shared from ${post.authorName}:\n"${post.content}"`,
      media: post.media || [],
      likes: [],
      shares: 0,
      comments: [],
      createdAt: new Date().toISOString(),
      personalOnly: false,
      approvalStatus: 'approved',
      isSharedRepost: true,
      sharedFromPostId: post.id,
      savedToMasterDrive: true,
      savedToPersonalDrive: hasPersonal,
    };
    data.posts.unshift(repost);
  }

  writeData(data, activeUser.id);
  res.json({ post, data: buildClientPayload(data, activeUser) });
});

// STRICT OWNERSHIP RULE: Edit Post (author only) — saves to Central Drive + User Drive
app.put('/api/posts/:id', upload.array('files', 10), (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  const post = data.posts.find((p) => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });

  if (post.authorId !== activeUser.id) {
    return res.status(403).json({
      error: 'Strict Rule: You can only edit your own posts from your own account.',
    });
  }

  const content = typeof req.body.content === 'string' ? req.body.content.trim() : post.content;
  if (!enforceAiModeration(data, activeUser, content, 'post-edit', post.id, res)) return;
  let removedMediaIds = [];
  if (req.body && req.body.removedMediaIds) {
    try {
      removedMediaIds = JSON.parse(req.body.removedMediaIds);
    } catch (_) {}
  }

  if (Array.isArray(removedMediaIds) && removedMediaIds.length > 0) {
    post.media = (post.media || []).filter((m) => !removedMediaIds.includes(m.id));
  }

  const files = req.files || [];
  if (files.length > 0) {
    const newMedia = files.map((file, idx) => {
      let category = 'document';
      if (file.mimetype.startsWith('image/')) category = 'image';
      else if (file.mimetype.startsWith('video/')) category = 'video';
      else if (file.mimetype.startsWith('audio/')) category = 'audio';
      return {
        id: `media-${Date.now()}-${idx}`,
        filename: file.filename,
        originalName: file.originalname,
        mimeType: file.mimetype,
        size: file.size,
        category,
        url: `/media/${encodeURIComponent(file.filename)}`,
        masterDriveWebViewLink: null,
        personalDriveWebViewLink: null,
      };
    });
    post.media = (post.media || []).concat(newMedia);
  }

  if (!content && (!post.media || post.media.length === 0)) {
    return res.status(400).json({ error: 'Post cannot be completely empty.' });
  }

  post.content = content;
  post.editedAt = new Date().toISOString();
  post.savedToMasterDrive = true;

  writeData(data, activeUser.id);
  res.json({ post, data: buildClientPayload(data, activeUser) });
});

// STRICT OWNERSHIP RULE: Delete Post (author only)
app.delete('/api/posts/:id', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  const post = data.posts.find((p) => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  if (post.authorId !== activeUser.id) {
    return res.status(403).json({
      error: 'Strict Rule: You can only delete your own posts.',
    });
  }
  data.posts = data.posts.filter((p) => p.id !== req.params.id);
  writeData(data, activeUser.id);
  res.json({ success: true, data: buildClientPayload(data, activeUser) });
});

// Update Active User Profile
app.put(
  '/api/profile',
  upload.fields([
    { name: 'avatar', maxCount: 1 },
    { name: 'cover', maxCount: 1 },
  ]),
  (req, res) => {
    const data = readData();
    const activeUser = getActiveUser(req, data);
    const { name, username, headline, bio, location, whatsapp, telegram, xHandle, instagramHandle, facebookHandle, showEmail, showMobile, roleLevel } = req.body || {};

    if (!enforceAiModeration(data, activeUser, `${name || ''} ${headline || ''} ${bio || ''}`, 'profile', null, res)) {
      return;
    }

    if (typeof roleLevel === 'string' && roleLevel.trim()) {
      const resolvedLevel = normalizeRoleLevel(roleLevel);
      activeUser.roleLevel = resolvedLevel;
      activeUser.level = resolvedLevel;
    }

    if (name && name.trim()) activeUser.name = name.trim();
    if (username && username.trim()) {
      activeUser.username = username.trim().startsWith('@')
        ? username.trim()
        : `@${username.trim()}`;
    }
    if (typeof headline === 'string') activeUser.headline = headline.trim();
    if (typeof bio === 'string') activeUser.bio = bio.trim();
    if (typeof location === 'string') activeUser.location = location.trim();
    if (typeof whatsapp === 'string') activeUser.whatsapp = whatsapp.trim();
    if (typeof telegram === 'string') activeUser.telegram = telegram.trim().replace(/^@/, '');
    if (typeof xHandle === 'string') activeUser.xHandle = xHandle.trim().replace(/^@/, '');
    if (typeof instagramHandle === 'string') activeUser.instagramHandle = instagramHandle.trim().replace(/^@/, '');
    if (typeof facebookHandle === 'string') activeUser.facebookHandle = facebookHandle.trim().replace(/^@/, '');
    activeUser.privacy = activeUser.privacy || { showEmail: false, showMobile: false };
    if (typeof showEmail !== 'undefined') {
      activeUser.privacy.showEmail = showEmail === true || showEmail === 'true';
    }
    if (typeof showMobile !== 'undefined') {
      activeUser.privacy.showMobile = showMobile === true || showMobile === 'true';
    }
    if (req.body && req.body.socialLinks) {
      try {
        const parsedLinks =
          typeof req.body.socialLinks === 'string'
            ? JSON.parse(req.body.socialLinks)
            : req.body.socialLinks;
        activeUser.socialLinks = {
          facebook: (parsedLinks.facebook || '').trim(),
          instagram: (parsedLinks.instagram || '').trim(),
          linkedin: (parsedLinks.linkedin || '').trim(),
        };
      } catch (_) {}
    }

    if (req.files && req.files.avatar && req.files.avatar[0]) {
      // STRICT RULE: Profile picture can only be changed once within 6 months (180 days)
      if (activeUser.avatar && activeUser.avatarLastChangedAt) {
        const lastTs = new Date(activeUser.avatarLastChangedAt).getTime();
        const elapsed = Date.now() - lastTs;
        if (elapsed < SIX_MONTHS_MS) {
          const nextAllowed = new Date(lastTs + SIX_MONTHS_MS).toLocaleDateString();
          return res.status(429).json({
            error: `Strict Rule: You can change your profile picture only once within 6 months. Next change allowed on ${nextAllowed}.`,
          });
        }
      }
      activeUser.avatar = `/media/${encodeURIComponent(req.files.avatar[0].filename)}`;
      activeUser.avatarLastChangedAt = new Date().toISOString();
    }
    if (req.files && req.files.cover && req.files.cover[0]) {
      activeUser.cover = `/media/${encodeURIComponent(req.files.cover[0].filename)}`;
    }

    for (const post of data.posts) {
      if (post.authorId === activeUser.id) {
        post.authorName = activeUser.name;
        post.authorUsername = activeUser.username;
        post.authorAvatar = activeUser.avatar;
      }
    }

    writeData(data, activeUser.id);
    res.json({ profile: activeUser, data: buildClientPayload(data, activeUser) });
  }
);

// Toggle Network connection for active user
// Toggle Network connection for active user (STRICT RULE: max 10 friends added per day)
app.post('/api/network/toggle/:id', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  const target = data.users.find((u) => u.id === req.params.id);
  if (!target) return res.status(404).json({ error: 'Member not found' });

  activeUser.connections = activeUser.connections || [];
  activeUser.friendAddsByDate = activeUser.friendAddsByDate || {};
  const todayStr = new Date().toISOString().slice(0, 10);
  const addedToday = Number(activeUser.friendAddsByDate[todayStr] || 0);

  let connected = false;
  if (activeUser.connections.includes(target.id)) {
    activeUser.connections = activeUser.connections.filter((id) => id !== target.id);
  } else {
    if (!isAdminAccount(activeUser) && addedToday >= 10) {
      return res.status(429).json({
        error: 'YOUR LIMITE IS FINISHED FOR TODAY',
      });
    }
    activeUser.connections.push(target.id);
    activeUser.friendAddsByDate[todayStr] = addedToday + 1;
    connected = true;

    // Notify the other user when friendship is accepted/connected
    const isMutual = Array.isArray(target.connections) && target.connections.includes(activeUser.id);
    addNotification(data, {
      toUserId: target.id,
      fromUser: activeUser,
      type: 'friend_accept',
      message: isMutual
        ? `${activeUser.name} accepted your friendship! Say hello in Messenger.`
        : `${activeUser.name} connected with you as a friend!`,
    });
  }

  writeData(data, activeUser.id);
  res.json({
    member: { ...target, connected },
    friendsAddedToday: activeUser.friendAddsByDate[todayStr] || 0,
    data: buildClientPayload(data, activeUser),
  });
});

// Add new member to Network (Strict Rule: max 10/day per user, unique Email & unique 11-digit Mobile only once)
app.post('/api/network/add', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  const { name, role, location, email, whatsapp } = req.body || {};
  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'Name is required' });
  }

  // Enforce 10 members/day per user limit
  const todayStr = new Date().toISOString().slice(0, 10);
  const addedTodayCount = (data.users || []).filter(
    (u) => u.addedByUserId === activeUser.id && String(u.addedAt || '').slice(0, 10) === todayStr
  ).length;
  if (addedTodayCount >= MAX_NEW_MEMBERS_PER_DAY) {
    return res.status(429).json({
      error: `Strict Rule: You can add only ${MAX_NEW_MEMBERS_PER_DAY} new members per day.`,
    });
  }

  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanWhatsapp = String(whatsapp || '').trim();
  const mobile11 = normalizeMobile11(cleanWhatsapp);

  if (cleanEmail) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid Email Address.' });
    }
    if (data.users.some((u) => (u.email || '').toLowerCase() === cleanEmail)) {
      return res.status(409).json({ error: 'Strict Rule: This Email Address can be added only ONCE.' });
    }
  }
  if (cleanWhatsapp) {
    if (!mobile11) {
      return res.status(400).json({ error: 'Please enter a valid 11-digit Mobile No (with or without +88).' });
    }
    if (data.users.some((u) => normalizeMobile11(u.whatsapp) === mobile11)) {
      return res.status(409).json({ error: 'Strict Rule: This Mobile No can be added only ONCE.' });
    }
  }

  const cleanName = name.trim();
  const handle = '@' + (cleanName.toLowerCase().replace(/[^a-z0-9]/g, '') || 'member');
  const newUser = {
    id: `user-${Date.now()}`,
    name: cleanName,
    username: handle,
    email: cleanEmail || `${handle.replace('@', '')}${Date.now().toString().slice(-4)}@banglabook.com`,
    whatsapp: cleanWhatsapp,
    addedByUserId: activeUser.id,
    addedAt: new Date().toISOString(),
    status: 'active',
    level: 0,
    powerWallet: { bdt: 0, usd: 0, lastApprovedAt: '', note: '' },
    headline: (role || 'BANGLA BOOK Member').trim(),
    bio: 'Member of BANGLA BOOK.',
    location: (location || 'Bangladesh').trim(),
    joined: new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
    avatar: '',
    cover: '',
    color: data.users.length % 2 === 0 ? '#006A4E' : '#DA291C',
    connections: [activeUser.id],
    personalDrive: {
      connectedFolder: '',
      cloudConnected: false,
      cloudEmail: '',
      cloudFolderUrl: '',
    },
  };
  if (referrer && typeof addNotification === 'function') {
    addNotification(data, {
      toUserId: referrer.id,
      fromUser: newUser,
      type: 'referral_join',
      message: `${newUser.name} joined BANGLA BOOK using your referral link! (+1 Member Added)`,
    });
  }
  // Automatically notify Admin whenever a new user registers/joins
  if (typeof addNotification === 'function') {
    const adminUser = data.users.find(
      (u) => String(u.email || '').toLowerCase() === ADMIN_EMAIL.toLowerCase() || u.id === 'admin-master'
    );
    const adminTargetId = adminUser ? adminUser.id : 'admin-master';
    addNotification(data, {
      toUserId: adminTargetId,
      fromUser: newUser,
      type: 'new_user_join',
      message: `🆕 New user joined: ${newUser.name} (${resolvedLevel}) | Mobile: ${cleanWhatsapp} | Email: ${cleanEmail}`,
    });
    // Fire-and-forget FREE Admin email alert to mrahaman27@gmail.com via Google Apps Script
    fetch('https://script.google.com/macros/s/AKfycbwYnAPvVfjDWjZ6iBxR7LlfWxsRh8PR-PNty487_X483n6SiEyM9lwBXuOSGAN3cpDLhQ/exec', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'notify_new_user_email',
        to: ADMIN_EMAIL,
        user: {
          name: newUser.name,
          roleLevel: resolvedLevel,
          whatsapp: cleanWhatsapp,
          email: cleanEmail,
          addedAt: newUser.addedAt,
        },
      }),
      redirect: 'follow',
    }).catch(() => {});
  }
  data.users.push(newUser);
  activeUser.connections = activeUser.connections || [];
  activeUser.connections.push(newUser.id);

  writeData(data, activeUser.id);
  res.status(201).json({ member: sanitizeUser(newUser), data: buildClientPayload(data, activeUser) });
});

// User Redeem Points -> TK (10 Points = 0.01 TK; deducts points, adds to Top Bar TK, sends to Admin conversion history for approval)
app.post('/api/wallet/redeem', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  if (!checkUserCanAct(activeUser, res)) return;

  activeUser.powerWallet = activeUser.powerWallet || { bdt: 0, usd: 0, points: 0, lastApprovedAt: '', note: '' };
  const availablePoints = Math.floor(Number(activeUser.powerWallet.points || 0));
  let reqPoints = Math.floor(Number((req.body && req.body.points) || availablePoints));

  if (!reqPoints || reqPoints < 10) {
    return res.status(400).json({ error: 'Minimum 10 Points required to redeem (10 Points = 0.01 TK).' });
  }
  if (reqPoints > availablePoints) {
    return res.status(400).json({ error: `Not enough points! You have ${availablePoints} Points available.` });
  }

  // Round down to nearest 10 points so conversion is exact at 10 Points = 0.01 TK
  const pointsConverted = Math.floor(reqPoints / 10) * 10;
  const bdtAdded = Number((pointsConverted * 0.001).toFixed(2));

  // Deduct converted points from total points & add automatically to user's Top Bar TK panel
  activeUser.powerWallet.points = Math.max(0, availablePoints - pointsConverted);
  activeUser.powerWallet.bdt = Number(((activeUser.powerWallet.bdt || 0) + bdtAdded).toFixed(2));
  activeUser.powerWallet.lastApprovedAt = new Date().toISOString();
  activeUser.powerWallet.note = `Redeemed ${pointsConverted} Pts -> +৳${bdtAdded.toFixed(2)} BDT`;

  data.redemptionHistory = Array.isArray(data.redemptionHistory) ? data.redemptionHistory : [];
  const entry = {
    id: `red-${Date.now()}`,
    userId: activeUser.id,
    userName: activeUser.name,
    userEmail: activeUser.email || activeUser.username,
    userWhatsapp: activeUser.whatsapp || '',
    pointsConverted,
    bdtAdded,
    adminStatus: 'pending',
    createdAt: new Date().toISOString(),
  };
  data.redemptionHistory.unshift(entry);

  writeData(data, activeUser.id);
  res.json({
    success: true,
    entry,
    pointsConverted,
    bdtAdded,
    data: buildClientPayload(data, activeUser),
  });
});

// Admin Approve or Reject/Refund a Points -> TK conversion
app.post('/api/admin/redemptions/:id/decision', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  data.redemptionHistory = Array.isArray(data.redemptionHistory) ? data.redemptionHistory : [];
  const entry = data.redemptionHistory.find((r) => r.id === req.params.id);
  if (!entry) return res.status(404).json({ error: 'Conversion record not found.' });

  const decision = String((req.body && req.body.decision) || '').toLowerCase();
  if (decision !== 'approved' && decision !== 'rejected') {
    return res.status(400).json({ error: 'Decision must be approved or rejected.' });
  }

  if (decision === 'rejected' && entry.adminStatus !== 'rejected') {
    const user = data.users.find((u) => u.id === entry.userId);
    if (user) {
      user.powerWallet = user.powerWallet || { bdt: 0, usd: 0, points: 0, lastApprovedAt: '', note: '' };
      user.powerWallet.bdt = Math.max(0, Number(((user.powerWallet.bdt || 0) - entry.bdtAdded).toFixed(2)));
      user.powerWallet.points = Math.round((user.powerWallet.points || 0) + entry.pointsConverted);
    }
  }
  entry.adminStatus = decision;
  entry.decidedAt = new Date().toISOString();

  writeData(data, entry.userId);
  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

// Admin Panel Login & Complete User + Content Management
function buildAdminOverview(data) {
  const todayStr = new Date().toISOString().slice(0, 10);
  const onlineIds = new Set(getOnlineUserIds());
  const totalUsersAsOnToday = data.users.length;
  const totalUsersActiveToday = data.users.filter(
    (u) =>
      onlineIds.has(u.id) ||
      String(u.lastLoginAt || '').slice(0, 10) === todayStr ||
      String(u.addedAt || u.createdAt || '').slice(0, 10) === todayStr
  ).length;
  const newUsersToday = data.users.filter(
    (u) => String(u.addedAt || u.createdAt || '').slice(0, 10) === todayStr
  ).length;
  const newlyPostedToday = data.posts.filter(
    (p) => String(p.createdAt || '').slice(0, 10) === todayStr
  ).length;

  const usersSummary = data.users.map((u) => ({
    ...sanitizeUser(u),
    postsCount: data.posts.filter((p) => p.authorId === u.id).length,
    autoMetrics: computeUserAutoMetrics(data, u.id),
  }));
  return {
    dailyReport: {
      date: todayStr,
      totalUsersToday: totalUsersActiveToday,
      totalUsersAsOnToday,
      newUsersToday,
      newlyPostedToday,
    },
    users: usersSummary,
    posts: data.posts,
    reviewQueue: Array.isArray(data.adminReviewQueue) ? data.adminReviewQueue : [],
    paymentLedger: Array.isArray(data.paymentLedger) ? data.paymentLedger : [],
    redemptionHistory: Array.isArray(data.redemptionHistory) ? data.redemptionHistory : [],
    anwarSchedule: Array.isArray(data.anwarSchedule) ? data.anwarSchedule : [],
    promoCampaigns: Array.isArray(data.promoCampaigns) ? data.promoCampaigns : [],
    botAutoReplyEnabled: data.botAutoReplyEnabled !== false,
    anwarSchedulerConfig: data.anwarSchedulerConfig || {
      enabled: true,
      intervalMinutes: 60,
      startHour: 0,
      endHour: 23,
      loopQueue: true,
      lastPostedAt: '',
      lastStatus: '',
      totalPosted: 0,
    },
    botQueue: Array.isArray(data.botQueue) ? data.botQueue : [],
    botConfig: data.botConfig || {
      enabled: true,
      intervalHours: 6,
      lastRunAt: '',
      lastStatus: '',
      lastError: '',
      sourceUrl: 'https://massbd.org',
    },
    paymentRates: PAYMENT_RATES_BDT,
    updatedAt: data.updatedAt,
  };
}

function createPersistentAdminToken() {
  const sig = crypto.createHmac('sha256', ADMIN_PASSWORD).update(ADMIN_EMAIL).digest('hex').slice(0, 32);
  return `adm-${sig}`;
}

function requireAdmin(req, res) {
  const token = String(req.headers['x-admin-token'] || '').trim();
  const expected = createPersistentAdminToken();
  const isValid =
    token &&
    (activeAdminTokens.has(token) ||
      (token.length === expected.length &&
        crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected))));
  if (!isValid) {
    res.status(403).json({ error: 'Admin authentication required.' });
    return false;
  }
  return true;
}

app.post('/api/admin/login', (req, res) => {
  const { email, password } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (cleanEmail !== ADMIN_EMAIL.toLowerCase() || String(password || '') !== ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'Invalid admin email or password.' });
  }
  const token = createPersistentAdminToken();
  activeAdminTokens.add(token);
  persistAdminTokens();

  const data = readData();
  res.json({ success: true, token, ...buildAdminOverview(data) });
});

app.get('/api/admin/users', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  res.json(buildAdminOverview(data));
});

// Admin Edit any user's data
app.put('/api/admin/users/:id', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  const user = data.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  const { name, email, whatsapp, headline, bio, location } = req.body || {};
  if (name && name.trim()) user.name = name.trim();
  if (email && email.trim()) user.email = email.trim().toLowerCase();
  if (typeof whatsapp === 'string') user.whatsapp = whatsapp.trim();
  if (typeof headline === 'string') user.headline = headline.trim();
  if (typeof bio === 'string') user.bio = bio.trim();
  if (typeof location === 'string') user.location = location.trim();

  for (const post of data.posts) {
    if (post.authorId === user.id) {
      post.authorName = user.name;
    }
  }

  writeData(data, user.id);
  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

// Admin ONLY: PAYMENT URLS — Approve Payment Breakdown & Publish Pending Posts to User's Page + Top Bar
app.post('/api/admin/payment-urls/approve', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  const {
    userId,
    postId,
    likes = 0,
    comments = 0,
    shares = 0,
    members = 0,
    reels = 0,
    contentPosts = 0,
    banglaContent = 0,
    pictures = 0,
    affiliateCommission = 0,
    groupMaking = 0,
    courseComplete = 0,
    trainingComplete = 0,
    teachingContent = 0,
    engMedContent = 0,
    usdBonus = 0,
    note = '',
  } = req.body || {};

  const user = data.users.find((u) => u.id === userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  const totalPoints =
    Number(likes) * POINTS_PER_ACTION.like +
    Number(comments) * POINTS_PER_ACTION.comment +
    Number(shares) * POINTS_PER_ACTION.share;

  const totalBdt = Number(
    (
      Number(likes) * PAYMENT_RATES_BDT.like +
      Number(comments) * PAYMENT_RATES_BDT.comment +
      Number(shares) * PAYMENT_RATES_BDT.share +
      Number(members) * PAYMENT_RATES_BDT.memberAdd +
      Number(reels) * PAYMENT_RATES_BDT.reel +
      Number(contentPosts) * PAYMENT_RATES_BDT.contentPost +
      Number(banglaContent) * PAYMENT_RATES_BDT.banglaContent +
      Number(pictures) * PAYMENT_RATES_BDT.picture +
      Number(affiliateCommission) * PAYMENT_RATES_BDT.affiliateCommission +
      Number(groupMaking) * PAYMENT_RATES_BDT.groupMaking +
      Number(courseComplete) * PAYMENT_RATES_BDT.courseComplete +
      Number(trainingComplete) * PAYMENT_RATES_BDT.trainingComplete +
      Number(teachingContent) * PAYMENT_RATES_BDT.teachingContent +
      Number(engMedContent) * PAYMENT_RATES_BDT.engMedContent
    ).toFixed(2)
  );
  const totalUsd = Number(Number(usdBonus || 0).toFixed(2));

  user.powerWallet = user.powerWallet || { bdt: 0, usd: 0, points: 0, lastApprovedAt: '', note: '' };
  user.powerWallet.bdt = Number(((user.powerWallet.bdt || 0) + totalBdt).toFixed(2));
  user.powerWallet.usd = Number(((user.powerWallet.usd || 0) + totalUsd).toFixed(2));
  user.powerWallet.points = Math.round((user.powerWallet.points || 0) + totalPoints);
  user.powerWallet.lastApprovedAt = new Date().toISOString();
  user.powerWallet.note = note || `Approved via PAYMENT URLS (+৳${totalBdt} BDT | +${totalPoints} Pts)`;

  // Publish the specific post (or all pending posts by this user if postId === 'all')
  if (postId === 'all') {
    for (const p of data.posts) {
      if (p.authorId === user.id && p.approvalStatus === 'pending') {
        p.approvalStatus = 'approved';
        p.approvedAt = new Date().toISOString();
      }
    }
  } else if (postId) {
    const targetPost = data.posts.find((p) => p.id === postId);
    if (targetPost) {
      targetPost.approvalStatus = 'approved';
      targetPost.approvedAt = new Date().toISOString();
      targetPost.approvedPaymentBdt = totalBdt;
    }
  }

  data.paymentLedger = Array.isArray(data.paymentLedger) ? data.paymentLedger : [];
  data.paymentLedger.unshift({
    id: `pay-${Date.now()}`,
    userId: user.id,
    userName: user.name,
    userEmail: user.email,
    postId: postId || null,
    breakdown: {
      likes: Number(likes),
      comments: Number(comments),
      members: Number(members),
      reels: Number(reels),
      contentPosts: Number(contentPosts),
      banglaContent: Number(banglaContent),
      pictures: Number(pictures),
      affiliateCommission: Number(affiliateCommission),
      groupMaking: Number(groupMaking),
      courseComplete: Number(courseComplete),
      trainingComplete: Number(trainingComplete),
      teachingContent: Number(teachingContent),
      engMedContent: Number(engMedContent),
    },
    totalBdt,
    totalUsd,
    note: user.powerWallet.note,
    approvedAt: new Date().toISOString(),
  });

  writeData(data, user.id);
  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    totalBdt,
    totalUsd,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

// Admin ONLY: Approve & Publish a pending post with optional instant payment
// Admin quick pay any post (from preset TK dropdown or manual custom TK amount)
app.post('/api/admin/posts/:id/pay', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  const post = data.posts.find((p) => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });

  const amountBdt = Number((req.body && req.body.amountBdt) || 0);
  if (!Number.isFinite(amountBdt) || amountBdt < 0) {
    return res.status(400).json({ error: 'Enter a valid TK amount (0 or higher).' });
  }

  const user = data.users.find((u) => u.id === post.authorId);
  if (!user) return res.status(404).json({ error: 'Post author not found.' });

  user.powerWallet = user.powerWallet || { bdt: 0, usd: 0, points: 0, lastApprovedAt: '', note: '' };
  user.powerWallet.bdt = Math.round(((user.powerWallet.bdt || 0) + amountBdt) * 100) / 100;
  user.powerWallet.lastApprovedAt = new Date().toISOString();
  user.powerWallet.note = `Approved post payment: +৳${amountBdt.toFixed(2)} BDT`;

  post.approvalStatus = 'approved';
  post.paidBdt = Math.round(((post.paidBdt || 0) + amountBdt) * 100) / 100;
  post.approvedAt = new Date().toISOString();

  data.paymentLedger = Array.isArray(data.paymentLedger) ? data.paymentLedger : [];
  data.paymentLedger.unshift({
    id: `pay-post-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    userId: user.id,
    userName: user.name,
    postId: post.id,
    totalBdt: amountBdt,
    totalUsd: 0,
    totalPoints: 0,
    note: `Post payment approved by Admin (+৳${amountBdt.toFixed(2)} BDT)`,
    approvedAt: new Date().toISOString(),
  });

  // Notify the post author in their Bell Notifications
  const adminUser =
    data.users.find((u) => String(u.email || '').toLowerCase() === ADMIN_EMAIL.toLowerCase()) ||
    data.users[0];
  addNotification(data, {
    toUserId: user.id,
    fromUser: {
      id: adminUser ? adminUser.id : 'admin-master',
      name: 'Admin (BANGLA BOOK)',
      color: '#006A4E',
      avatar: (adminUser && adminUser.avatar) || '',
    },
    type: 'chat_invite',
    message: `💰 Admin approved your post & added +৳${amountBdt.toFixed(2)} BDT to your POWER wallet!`,
  });

  data.updatedAt = new Date().toISOString();
  writeData(data);
  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    amountBdt,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

app.post('/api/admin/posts/:id/approve', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  const post = data.posts.find((p) => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  post.approvalStatus = 'approved';
  post.approvedAt = new Date().toISOString();
  writeData(data, post.authorId);
  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

// Admin ONLY: Set User Level (User, MEMBER, LEVEL 01..06, Director, Investor)
app.post('/api/admin/users/:id/level', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  const user = data.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  const resolvedLevel = normalizeRoleLevel(req.body && (req.body.roleLevel || req.body.level));
  user.roleLevel = resolvedLevel;
  user.level = resolvedLevel;
  writeData(data, user.id);
  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

// Admin ONLY: Approve / Add / Set User POWER Wallet (BDT, USD & Points)
app.post('/api/admin/users/:id/wallet', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  const user = data.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  const mode = String((req.body && req.body.mode) || 'add').toLowerCase();
  const bdtVal = Number((req.body && req.body.bdt) || 0);
  const usdVal = Number((req.body && req.body.usd) || 0);
  const pointsVal = Number((req.body && req.body.points) || 0);
  const note = String((req.body && req.body.note) || 'Approved by Admin').trim();

  if (Number.isNaN(bdtVal) || Number.isNaN(usdVal) || Number.isNaN(pointsVal)) {
    return res.status(400).json({ error: 'BDT, USD, and Points must be valid numbers.' });
  }

  user.powerWallet = user.powerWallet || { bdt: 0, usd: 0, points: 0, lastApprovedAt: '', note: '' };
  if (mode === 'set') {
    user.powerWallet.bdt = Math.max(0, Number(bdtVal.toFixed(2)));
    user.powerWallet.usd = Math.max(0, Number(usdVal.toFixed(2)));
    user.powerWallet.points = Math.max(0, Math.round(pointsVal));
  } else {
    user.powerWallet.bdt = Math.max(0, Number(((user.powerWallet.bdt || 0) + bdtVal).toFixed(2)));
    user.powerWallet.usd = Math.max(0, Number(((user.powerWallet.usd || 0) + usdVal).toFixed(2)));
    user.powerWallet.points = Math.max(0, Math.round((user.powerWallet.points || 0) + pointsVal));
  }
  user.powerWallet.lastApprovedAt = new Date().toISOString();
  user.powerWallet.note = note;

  writeData(data, user.id);
  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

// Admin Restrict / Block / Ban / Activate user account
app.post('/api/admin/users/:id/status', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  const user = data.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  const allowed = ['active', 'restricted', 'blocked', 'banned'];
  const status = String((req.body && req.body.status) || '').toLowerCase();
  if (!allowed.includes(status)) {
    return res.status(400).json({ error: 'Invalid status. Use active, restricted, blocked, or banned.' });
  }
  user.status = status;
  user.statusReason = String((req.body && req.body.reason) || '').trim();

  writeData(data, user.id);
  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

// Admin Edit any post
app.put('/api/admin/posts/:id', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  const post = data.posts.find((p) => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });

  const content = String((req.body && req.body.content) || '').trim();
  post.content = content;
  post.editedAt = new Date().toISOString();
  writeData(data);
  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

// Admin Delete any post
app.delete('/api/admin/posts/:id', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  data.posts = data.posts.filter((p) => p.id !== req.params.id);
  writeData(data);
  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

// Admin dismiss / mark AI review item as reviewed
app.post('/api/admin/review/:id/resolve', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  data.adminReviewQueue = Array.isArray(data.adminReviewQueue) ? data.adminReviewQueue : [];
  const item = data.adminReviewQueue.find((r) => r.id === req.params.id);
  if (item) {
    item.reviewStatus = 'reviewed';
    item.reviewedAt = new Date().toISOString();
    writeData(data);
  }
  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

// =====================================================================
// INTERNAL ADMIN BOT: Auto-fetch content from MASSBD.ORG & queue drafts
// =====================================================================
function stripHtmlAndEntities(input) {
  return String(input || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) ? String.fromCharCode(n) : '';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#039;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&hellip;/gi, '...')
    .replace(/&ndash;/gi, '-')
    .replace(/&mdash;/gi, '—')
    .replace(/\s+/g, ' ')
    .trim();
}

function httpGetText(urlStr, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      urlStr,
      {
        headers: {
          'User-Agent': 'BanglaBookAdminBot/1.0 (+https://bangla-book.onrender.com)',
          Accept: 'application/json, text/xml, application/rss+xml, text/html',
        },
        timeout: timeoutMs,
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          const nextUrl = res.headers.location.startsWith('http')
            ? res.headers.location
            : new URL(res.headers.location, urlStr).toString();
          return httpGetText(nextUrl, timeoutMs).then(resolve, reject);
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode} from ${urlStr}`));
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
          if (body.length > 2 * 1024 * 1024) {
            req.destroy();
            reject(new Error('Response too large'));
          }
        });
        res.on('end', () => resolve(body));
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Timeout fetching ${urlStr}`));
    });
    req.on('error', reject);
  });
}

function buildDynamicHashtags(title) {
  const baseTags = [
    '#MASSBD',
    '#BanglaBook',
    '#LearnOnline',
    '#Education',
    '#Bangladesh',
    '#OnlineCourse',
    '#EarnOnline',
    '#DigitalSkills',
    '#SkillDevelopment',
    '#OnlineBusiness',
    '#CareerGrowth',
    '#বাংলাবুক',
    '#অনলাইনশিক্ষা',
    '#স্কিলডেভেলপমেন্ট',
  ];
  const lower = String(title || '').toLowerCase();
  const extra = [];
  if (/hsc|ssc|admission|duet|nu\b|bcs|chemistry|physics|math/.test(lower)) extra.push('#HSC', '#SSC', '#BCS', '#Admission');
  if (/ielts|pte|phonetics|english/.test(lower)) extra.push('#IELTS', '#PTE', '#SpokenEnglish', '#EnglishVersion');
  if (/job|training|work|career|freelanc/.test(lower)) extra.push('#JobsBD', '#OnlineJobs', '#Training', '#Freelancing');
  if (/business|market|trade|shop|sell/.test(lower)) extra.push('#BusinessBD', '#Ecommerce', '#DigitalMarketing');
  if (/app|tech|it\b|software/.test(lower)) extra.push('#TechBD', '#MASSBDApp', '#SmartBangladesh');
  const titleWords = String(title || '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !/^(with|from|that|this|your|welcome|massbd|learn|online)$/i.test(w))
    .slice(0, 2)
    .map((w) => `#${w[0].toUpperCase()}${w.slice(1).toLowerCase()}`);
  return Array.from(new Set([...baseTags, ...extra, ...titleWords])).join(' ');
}

function cleanMassbdExcerpt(raw) {
  let s = stripHtmlAndEntities(raw || '');
  // Remove ugly scraped dashboard / counter / widget noise shown in user's screenshot
  if (/live\s*counter\s*dashboard|total\s*visitors|total\s*applied\s*for|total\s*distributed|massbd\s*new\s*portal|চলমান\s*পাতা|রিসেলার\s*ড্যাশবোর্ড|মোট\s*ব্যবহারকারী|ফাঁকা\s*জেলা\s*কোটা/i.test(s)) {
    return '';
  }
  s = s
    .replace(/Live\s*Counter\s*Dashboard[\s\S]*/i, '')
    .replace(/Fast\s*Secure\s*Advanced\s*Buttons[\s\S]*/i, '')
    .replace(/Email\s*:\s*massbd6666@gmail\.com/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (s.length > 360) s = s.slice(0, 357).trim() + '...';
  return s;
}

function formatBotPostText(item) {
  const title = stripHtmlAndEntities(item.title || 'MASSBD Online Learning & Income');
  const hashtags = buildDynamicHashtags(title);

  // Clean promotional text ONLY (no raw scraped dashboard/excerpt noise)
  const promoLines = [
    `📢 ${title}`,
    '',
    '✨ ঘরে বসে অনলাইনে শিখুন, দক্ষতা বাড়ান এবং প্রতিদিন আয় করুন!',
    '🎯 একাডেমিক কোর্স (HSC, O/A Level, English Version, IELTS, Phonetics), স্কিল ট্রেনিং, অনলাইন বিজনেস ও জব সাপোর্ট — সবকিছু এক প্ল্যাটফর্মে।',
    '🔗 বিস্তারিত জানুন: https://massbd.org/',
    '📞 Hotline / WhatsApp: +8801758871568 | 🌐 https://massbd.org/',
    hashtags,
  ];
  return promoLines.join('\n');
}

async function fetchMassbdItems(limit = 5) {
  const maxItems = Math.min(Math.max(1, Number(limit) || 5), 60);
  const skipTitles = /^(cart|checkout|my account|sample page|privacy policy|refund|terms|contact)$/i;
  const collected = [];
  const seenUrls = new Set();

  // 1) Primary: WordPress REST API — Posts + Pages (large pool of unique content!)
  const endpoints = [
    `https://massbd.org/wp-json/wp/v2/posts?per_page=30&_fields=id,title,excerpt,content,link,date`,
    `https://massbd.org/wp-json/wp/v2/pages?per_page=30&_fields=id,title,excerpt,content,link,date`,
  ];
  for (const ep of endpoints) {
    try {
      const raw = await httpGetText(ep);
      const rows = JSON.parse(raw);
      if (Array.isArray(rows)) {
        for (const p of rows) {
          const title = stripHtmlAndEntities((p.title && p.title.rendered) || '');
          const link = String(p.link || '').trim();
          const normUrl = link.toLowerCase();
          if (!title || !link || skipTitles.test(title) || seenUrls.has(normUrl)) continue;
          const rawExcerpt = (p.excerpt && p.excerpt.rendered) || (p.content && p.content.rendered) || '';
          const plainCheck = stripHtmlAndEntities(rawExcerpt);
          // Skip scraped dashboard / counter / widget pages
          if (/live\s*counter\s*dashboard|total\s*visitors|massbd\s*new\s*portal|চলমান\s*পাতা|রিসেলার\s*ড্যাশবোর্ড/i.test(`${title} ${plainCheck}`)) {
            continue;
          }
          seenUrls.add(normUrl);
          collected.push({
            sourceId: `wp-${p.id}`,
            title,
            excerpt: rawExcerpt,
            link,
            imageUrl: String(p.jetpack_featured_media_url || '').trim(),
            publishedAt: p.date || new Date().toISOString(),
          });
        }
      }
    } catch (err) {
      console.warn('[MASSBD Bot] WP REST warning:', ep, err.message);
    }
  }
  if (collected.length > 0) return collected.slice(0, maxItems);

  // 2) Fallback: RSS Feed
  const xml = await httpGetText('https://massbd.org/feed/');
  const items = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match;
  while ((match = itemRegex.exec(xml)) !== null && items.length < maxItems) {
    const block = match[1];
    const getTag = (tag) => {
      const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return m ? m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim() : '';
    };
    const title = stripHtmlAndEntities(getTag('title'));
    const link = stripHtmlAndEntities(getTag('link'));
    const excerpt = stripHtmlAndEntities(getTag('description'));
    if (!title || !link) continue;
    items.push({
      sourceId: `rss-${Buffer.from(link).toString('base64').slice(0, 16)}`,
      title,
      excerpt,
      link,
      publishedAt: getTag('pubDate') || new Date().toISOString(),
    });
  }
  return items;
}

async function runMassbdBot({ trigger = 'manual', limit = 5 } = {}) {
  const data = readData();
  data.botQueue = Array.isArray(data.botQueue) ? data.botQueue : [];
  data.botConfig = data.botConfig || {
    enabled: true,
    intervalHours: 6,
    lastRunAt: '',
    lastStatus: '',
    lastError: '',
    sourceUrl: 'https://massbd.org',
  };

  const nowIso = new Date().toISOString();
  try {
    const fetched = await fetchMassbdItems(limit);
    const existingUrls = new Set([
      ...data.botQueue.map((q) => String(q.sourceUrl || '').toLowerCase()),
      ...data.posts.map((p) => String(p.sourceUrl || '').toLowerCase()),
    ]);
    const existingIds = new Set(data.botQueue.map((q) => String(q.sourceId || '')));

    let added = 0;
    let skipped = 0;
    for (const item of fetched) {
      const normUrl = String(item.link || '').toLowerCase();
      if ((normUrl && existingUrls.has(normUrl)) || existingIds.has(item.sourceId)) {
        skipped += 1;
        continue;
      }
      const draft = {
        id: `bot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        sourceId: item.sourceId,
        sourceUrl: item.link,
        sourceTitle: stripHtmlAndEntities(item.title),
        generatedText: formatBotPostText(item),
        status: 'pending', // Sent to Admin Panel for approval before publishing!
        authorName: 'MASSBD Bot (Admin)',
        trigger,
        createdAt: nowIso,
      };
      data.botQueue.unshift(draft);
      if (normUrl) existingUrls.add(normUrl);
      existingIds.add(item.sourceId);
      added += 1;
    }

    data.botConfig.lastRunAt = nowIso;
    data.botConfig.lastStatus = `Fetched ${fetched.length} item(s) • Added ${added} new draft(s) for approval (${skipped} already queued/published).`;
    data.botConfig.lastError = '';
    data.updatedAt = nowIso;
    writeData(data);

    return { ok: true, added, skipped, totalFetched: fetched.length, botQueue: data.botQueue, botConfig: data.botConfig };
  } catch (err) {
    data.botConfig.lastRunAt = nowIso;
    data.botConfig.lastStatus = 'Failed to fetch from massbd.org';
    data.botConfig.lastError = err.message || 'Unknown error';
    writeData(data);
    return { ok: false, error: err.message || 'Failed to fetch from massbd.org', botQueue: data.botQueue, botConfig: data.botConfig };
  }
}

app.post('/api/admin/bot/run', async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const limit = Number((req.body && req.body.limit) || 5);
  const result = await runMassbdBot({ trigger: 'manual', limit });
  const data = readData();
  const activeUser = getActiveUser(req, data);
  res.status(result.ok ? 200 : 502).json({
    ...result,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

// Admin can ALWAYS generate a fresh unique AI draft at any time (never skipped as duplicate!)
const ADMIN_AI_TOPICS = [
  {
    title: 'Online Income & Skills Opportunity',
    text: '📢 ঘরে বসে অনলাইনে আয় করার সেরা সুযোগ!\n\nBANGLA BOOK-এ প্রতিদিন অন্যের পোস্টে Like, Comment ও Share করে পয়েন্ট আয় করুন এবং POWER থেকে সহজেই BDT-তে রিডিম করুন।\n\n🔗 বিস্তারিত জানুন: https://massbd.org/job-training/\n📞 Hotline / WhatsApp: +8801758871568\n#BanglaBook #MASSBD #EarnOnline #Skills',
  },
  {
    title: 'Education & Online Courses (MASSBD)',
    text: '📚 আপনার দক্ষতাই আপনাকে সফল করবে!\n\nHSC, O Level, A Level, English Version, NU Chemistry, IELTS, PTE এবং Phonetics কোর্স ও টিউটরিং সাপোর্ট এখন অনলাইনে।\n\n🌐 ভিজিট করুন: https://www.massbd.org\n📞 WhatsApp: +8801758871568 | 📧 massbd6666@gmail.com\n#Education #MASSBD #BanglaBook',
  },
  {
    title: '48-Hour Full Online Business Setup',
    text: '💼 মাত্র ৪৮ ঘণ্টায় আপনার নিজস্ব অনলাইন বিজনেস সেটআপ করুন!\n\nZero Investment বা With Investment — Virtual Asset, Computer Access, Food, Electronics, Book, Dress সহ মার্কেটিং ও আইটি ফুল সাপোর্ট।\n\n🔗 শুরু করুন: https://massbd.org/job-training/\n📞 কল / WhatsApp: +8801758871568\n#Business #MASSBD #BanglaBook',
  },
  {
    title: 'Write Content & Earn Pound (£)',
    text: '£ বিদেশী পাউন্ড (Pound) আয় করতে চান?\n\nআপনি যদি ভালো কনটেন্ট লিখতে চান এবং অনলাইনে আন্তর্জাতিকভাবে আয় করতে চান, তবে আমাদের ট্রেনিং পেজে আজই আবেদন করুন!\n\n🔗 Apply Now: https://mdhossain7770h.github.io/massbd-portal/index.html\n📞 WhatsApp: +8801758871568\n#EarnPound #ContentWriting #MASSBD',
  },
];

app.post('/api/admin/bot/generate', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  data.botQueue = Array.isArray(data.botQueue) ? data.botQueue : [];
  const topicInput = String((req.body && req.body.topic) || '').trim();
  const addToSchedule = Boolean(req.body && req.body.addToSchedule);
  const nowIso = new Date().toISOString();

  let title = '';
  let generatedText = '';
  if (topicInput) {
    title = topicInput;
    generatedText = [
      `📢 ${topicInput}`,
      '',
      `BANGLA BOOK ও MASSBD এর পক্ষ থেকে আজকের বিশেষ আপডেট: ${topicInput}।`,
      'অনলাইনে শিখুন, নিজের দক্ষতা বাড়ান এবং প্রতিদিন এগিয়ে যান!',
      '',
      '🌐 ভিজিট করুন: https://www.massbd.org | https://massbd.org/job-training/',
      '📞 Hotline / WhatsApp: +8801758871568',
      '#BANGLABOOK #MASSBD #Update #OnlineSkills',
    ].join('\n');
  } else {
    const pick = ADMIN_AI_TOPICS[Math.floor(Math.random() * ADMIN_AI_TOPICS.length)];
    title = `${pick.title} (${new Date().toLocaleTimeString()})`;
    generatedText = pick.text;
  }

  const draft = {
    id: `bot-gen-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    sourceId: `gen-${Date.now()}`,
    sourceUrl: 'https://massbd.org',
    sourceTitle: title,
    generatedText,
    status: addToSchedule ? 'scheduled' : 'pending',
    authorName: 'ANWAR AI Bot (Admin)',
    trigger: 'admin-instant',
    createdAt: nowIso,
  };
  data.botQueue.unshift(draft);

  if (addToSchedule) {
    data.anwarSchedule = Array.isArray(data.anwarSchedule) ? data.anwarSchedule : [];
    data.anwarSchedule.unshift({
      id: `anwar-sch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      text: generatedText,
      type: 'post',
      scheduledAt: '',
      status: 'pending',
      createdAt: nowIso,
    });
  }

  data.updatedAt = nowIso;
  writeData(data);
  const activeUser = getActiveUser(req, data);
  res.status(201).json({
    success: true,
    draft,
    addedToSchedule: addToSchedule,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

// Send any Bot draft directly into ANWAR AI Schedule Queue
app.post('/api/admin/bot/:id/queue-schedule', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  data.botQueue = Array.isArray(data.botQueue) ? data.botQueue : [];
  const item = data.botQueue.find((q) => q.id === req.params.id);
  const text = String((req.body && req.body.content) || (item && item.generatedText) || '').trim();
  if (!text) return res.status(400).json({ error: 'Post content cannot be empty.' });

  data.anwarSchedule = Array.isArray(data.anwarSchedule) ? data.anwarSchedule : [];
  const nowIso = new Date().toISOString();
  data.anwarSchedule.unshift({
    id: `anwar-sch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    text,
    type: 'post',
    scheduledAt: '',
    status: 'pending',
    createdAt: nowIso,
  });
  if (item) {
    item.status = 'scheduled';
    item.generatedText = text;
  }
  data.updatedAt = nowIso;
  writeData(data);

  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

// Admin send direct Notification to any specific user OR all users
app.post('/api/admin/notify', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  const targetUserId = String((req.body && req.body.userId) || '').trim();
  const message = String((req.body && req.body.message) || '').trim();
  if (!message) return res.status(400).json({ error: 'Notification message is required.' });

  const adminUser =
    data.users.find((u) => String(u.email || '').toLowerCase() === ADMIN_EMAIL.toLowerCase()) ||
    data.users[0];
  const senderObj = {
    id: adminUser ? adminUser.id : 'admin-notify',
    name: 'Admin (BANGLA BOOK)',
    color: '#DA291C',
    avatar: (adminUser && adminUser.avatar) || '',
  };

  let sentCount = 0;
  if (targetUserId === 'ALL') {
    for (const u of data.users || []) {
      addNotification(data, {
        toUserId: u.id,
        fromUser: senderObj,
        type: 'chat_invite',
        message: `🛡 Admin Notice: ${message}`,
      });
      sentCount += 1;
    }
  } else {
    const target = data.users.find((u) => u.id === targetUserId);
    if (!target) return res.status(404).json({ error: 'Selected user not found.' });
    addNotification(data, {
      toUserId: target.id,
      fromUser: senderObj,
      type: 'chat_invite',
      message: `🛡 Admin Notice: ${message}`,
    });
    sentCount = 1;
  }

  data.updatedAt = new Date().toISOString();
  writeData(data);
  const activeUser = getActiveUser(req, data);
  res.status(201).json({
    success: true,
    sentCount,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

app.post('/api/admin/bot/config', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  const enabled = Boolean(req.body && req.body.enabled);
  const intervalHours = Math.min(Math.max(1, Number((req.body && req.body.intervalHours) || 6)), 168);
  data.botConfig = {
    ...(data.botConfig || {}),
    enabled,
    intervalHours,
    sourceUrl: 'https://massbd.org',
  };
  data.updatedAt = new Date().toISOString();
  writeData(data);
  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

app.post('/api/admin/bot/:id/approve', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  data.botQueue = Array.isArray(data.botQueue) ? data.botQueue : [];
  const item = data.botQueue.find((q) => q.id === req.params.id);
  if (item && item.status === 'approved') {
    return res.status(409).json({ error: 'This bot draft is already approved and published.' });
  }

  const finalContent = String((req.body && req.body.content) || (item && item.generatedText) || '').trim();
  if (!finalContent) return res.status(400).json({ error: 'Post content cannot be empty.' });

  const adminUser =
    data.users.find((u) => String(u.email || '').toLowerCase() === ADMIN_EMAIL.toLowerCase()) ||
    data.users[0];
  const nowIso = new Date().toISOString();
  const postId = `post-bot-${Date.now()}`;
  const newPost = {
    id: postId,
    authorId: adminUser ? adminUser.id : 'admin-bot',
    authorName: 'MASSBD Bot (Admin)',
    authorUsername: '@massbd_admin',
    authorColor: '#006A4E',
    authorAvatar: (adminUser && adminUser.avatar) || '',
    content: finalContent,
    media: [
      {
        id: `anwar-img-${Date.now()}`,
        filename: 'power-banner.jpg',
        originalName: 'MASSBD.jpg',
        category: 'image',
        mimeType: 'image/jpeg',
        url: (item && item.imageUrl) || '/images/power-banner.jpg',
      },
    ],
    likes: 0,
    dislikes: 0,
    likedBy: [],
    dislikedBy: [],
    shares: 0,
    sharedBy: [],
    comments: [],
    approvalStatus: 'approved',
    isBotPost: true,
    sourceUrl: (item && item.sourceUrl) || 'https://massbd.org',
    createdAt: nowIso,
    approvedAt: nowIso,
  };
  data.posts.unshift(newPost);
  if (item) {
    item.generatedText = finalContent;
    item.status = 'approved';
    item.publishedPostId = postId;
    item.approvedAt = nowIso;
  }
  data.updatedAt = nowIso;
  writeData(data);

  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    post: newPost,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

app.post('/api/admin/bot/:id/reject', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  data.botQueue = Array.isArray(data.botQueue) ? data.botQueue : [];
  const item = data.botQueue.find((q) => q.id === req.params.id);
  if (item) {
    item.status = 'rejected';
    item.rejectedAt = new Date().toISOString();
    writeData(data);
  }
  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

app.delete('/api/admin/bot/:id', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  data.botQueue = (data.botQueue || []).filter((q) => q.id !== req.params.id);
  writeData(data);
  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

// Background auto-scheduler for MASSBD Bot (queues drafts only — NEVER auto-publishes!)
function maybeRunScheduledBot() {
  try {
    const data = readData();
    const cfg = data.botConfig || {};
    if (cfg.enabled === false) return;
    const intervalMs = Math.max(1, Number(cfg.intervalHours) || 6) * 60 * 60 * 1000;
    const lastMs = cfg.lastRunAt ? new Date(cfg.lastRunAt).getTime() : 0;
    if (!lastMs || Date.now() - lastMs >= intervalMs) {
      runMassbdBot({ trigger: 'scheduled', limit: 3 }).catch(() => {});
    }
  } catch (_) {}
}
setTimeout(maybeRunScheduledBot, 30 * 1000);
setInterval(maybeRunScheduledBot, 60 * 60 * 1000);

// =====================================================================
// ANWAR AI HOURLY AUTO-POST / SMS SCHEDULER (Admin Configurable)
// =====================================================================
const ANWAR_DEFAULT_MESSAGES = [
  // 1) Academic Courses (MASSBD.ORG)
  {
    key: 'niche-academic-hsc',
    title: 'HSC, SSC, O/A Level & English Version Academic Courses',
    text: '📚 একাডেমিক সাফল্যের সেরা প্রস্তুতি — HSC, SSC, O Level, A Level, English Version এবং NU Chemistry!\nঘরে বসে অভিজ্ঞ শিক্ষকের সাথে অনলাইনে শিখুন ও পরীক্ষায় টপার হোন।\n\n🌐 বিস্তারিত: https://www.massbd.org\n📞 WhatsApp / Hotline: +8801758871568 | 📧 massbd6666@gmail.com\n#MASSBD #BanglaBook #HSC #SSC #OLevel #ALevel #EnglishVersion #NUChemistry #OnlineCourse #Education #Bangladesh #অনলাইনশিক্ষা',
  },
  // 2) Academic Courses (IELTS, PTE & Phonetics)
  {
    key: 'niche-academic-ielts',
    title: 'IELTS, PTE & Phonetics Mastery Courses',
    text: '🎯 IELTS, PTE এবং Phonetics-এ উচ্চ স্কোর চান?\nMASSBD-এর লাইভ অনলাইন একাডেমিক ক্লাস ও গাইডলাইনে আজই ভর্তি হয়ে ইংরেজিতে দক্ষ হোন!\n\n🌐 ভিজিট করুন: https://www.massbd.org\n📞 WhatsApp: +8801758871568\n#IELTS #PTE #Phonetics #SpokenEnglish #MASSBD #BanglaBook #LearnOnline #Education #Bangladesh #অনলাইনকোর্স',
  },
  // 3) Training Courses at MASSBD
  {
    key: 'niche-training-hub',
    title: 'MASSBD Skill & Career Training Hub',
    text: '🎓 নিজের দক্ষতাকে ক্যারিয়ারে রূপান্তর করুন — MASSBD ট্রেনিং কোর্স!\nপ্র্যাকটিক্যাল ট্রেনিং সম্পন্ন করে অনলাইন জব ও ইনকামের জন্য নিজেকে প্রস্তুত করুন।\n\n🔗 ট্রেনিং হাব: https://massbd.org/massbd-training-hub/\n📞 Hotline / WhatsApp: +8801758871568\n#MASSBD #TrainingCourse #SkillDevelopment #BanglaBook #CareerGrowth #DigitalSkills #Bangladesh #স্কিলডেভেলপমেন্ট',
  },
  // 4) Online Business (48-Hour Full Setup)
  {
    key: 'niche-online-business',
    title: 'Online Business Setup in 48 Hours',
    text: '💼 মাত্র ৪৮ ঘণ্টায় আপনার নিজস্ব অনলাইন বিজনেস সেটআপ করুন!\nZero Investment বা With Investment — Virtual Asset, Computer Access, Food, Electronics, Book, Dress সহ মার্কেটিং ও আইটি ফুল সাপোর্ট।\n\n🔗 শুরু করুন: https://massbd.org/job-training/\n📞 কল / WhatsApp: +8801758871568\n#OnlineBusiness #BusinessBD #Ecommerce #DigitalMarketing #MASSBD #BanglaBook #অনলাইনবিজনেস',
  },
  // 5) Online Income (BANGLA BOOK POWER + Earn Pound £)
  {
    key: 'niche-online-income',
    title: 'Online Income & Earn Pound (£) Opportunity',
    text: '£ অনলাইনে আয় করতে চান? মনে রাখবেন, অনলাইন ইনকাম একটি মাইন্ড গেম!\nকনটেন্ট রাইটিং করে পাউন্ড (£) আয় করুন অথবা BANGLA BOOK POWER-এ প্রতিদিন Like, Comment ও Share করে পয়েন্ট থেকে BDT আয় করুন।\n\n🔗 Apply Now: https://mdhossain7770h.github.io/massbd-portal/index.html\n📞 WhatsApp: +8801758871568\n#OnlineIncome #EarnOnline #EarnPound #BanglaBook #POWER #MASSBD #অনলাইনইনকাম',
  },
  // 6) Teaching & Tutoring Jobs / Become a Trainer
  {
    key: 'niche-teaching-tutoring',
    title: 'Teaching, Tutoring Jobs & Become a Trainer',
    text: '👨‍🏫 আপনি কি শিক্ষক, টিউটর বা ট্রেইনার হিসেবে কাজ করতে চান?\nঅনলাইন টিউটরিং জব, বই কেনা-বেচা, অডিও বুক এবং নিজের স্কিল সেল করার দারুণ সুযোগ MASSBD-এ!\n\n🌐 ভিজিট করুন: https://www.massbd.org\n📞 WhatsApp: +8801758871568 | 📧 massbd6666@gmail.com\n#Teaching #TutoringJobs #OnlineTutor #Trainer #Books #AudioBooks #MASSBD #BanglaBook #শিক্ষা',
  },
  // 7) Online Jobs Portal
  {
    key: 'niche-online-jobs',
    title: 'Online Jobs & Remote Career Portal',
    text: '🚀 ঘরে বসে অনলাইন জব খুঁজছেন?\nMASSBD Jobs Portal-এ লগইন করে জব, ফ্রিল্যান্সিং ও রিমোট কাজের সুযোগগুলো দেখে নিন এবং আজই আবেদন করুন!\n\n🔗 জবস পোর্টাল: https://jobs.massbd.org/job-login/?redirect_to=https%3A%2F%2Fjobs.massbd.org%2F\n📞 Hotline / WhatsApp: +8801758871568\n#OnlineJobs #JobsBD #RemoteJobs #Freelancing #MASSBD #BanglaBook #অনলাইনজব',
  },
  // 8) English Medium Course (O Level & A Level)
  {
    key: 'niche-english-medium',
    title: 'English Medium Course (O Level & A Level)',
    text: '🇬🇧 English Medium (O Level & A Level) শিক্ষার্থীদের জন্য বিশেষ অনলাইন কোর্স!\nঅভিজ্ঞ মেন্টর, কনসেপ্ট ক্লিয়ারিং ক্লাস ও পরীক্ষাভিত্তিক পূর্ণ প্রস্তুতি এখন ঘরে বসেই।\n\n🌐 ভিজিট করুন: https://www.massbd.org\n📞 Hotline / WhatsApp: +8801758871568\n#EnglishMedium #OLevel #ALevel #MASSBD #BanglaBook #OnlineCourse #Education #Bangladesh #ইংলিশমিডিয়াম',
  },
  // 9) English Version Course
  {
    key: 'niche-english-version',
    title: 'English Version Academic Course',
    text: '📘 English Version শিক্ষার্থীদের জন্য সহজ ও কার্যকর অনলাইন কোর্স!\nবিজ্ঞান, গণিত, ইংরেজি ও অন্যান্য সকল বিষয়ের স্পেশাল গাইডলাইন ও মেগা-মেমোরি টেকনিক।\n\n🌐 বিস্তারিত: https://www.massbd.org\n📞 WhatsApp: +8801758871568 | 📧 massbd6666@gmail.com\n#EnglishVersion #SSC #HSC #MASSBD #BanglaBook #LearnOnline #Education #Bangladesh #ইংলিশভার্সন',
  },
  // 10) HSC Course
  {
    key: 'niche-hsc-course',
    title: 'HSC Full Preparation Course',
    text: '🎓 HSC পরীক্ষায় A+ পেতে চান?\nMASSBD-এর HSC অনলাইন কোর্সে (Physics, Chemistry, Math, English ও আরও অনেক বিষয়) আজই যুক্ত হোন এবং নিজেকে এগিয়ে রাখুন!\n\n🌐 ভিজিট করুন: https://www.massbd.org\n📞 WhatsApp / Hotline: +8801758871568\n#HSC #HSCPreparation #HSCChemistry #MASSBD #BanglaBook #Education #OnlineCourse #এইচএসসি',
  },
  // 11) Trading
  {
    key: 'niche-trading',
    title: 'Online Trading & Smart Learning',
    text: '📈 অনলাইন ট্রেডিং ও ফিন্যান্সিয়াল স্কিল শিখতে চান?\nমনে রাখবেন, অনলাইন থেকে আয় করা একটি মাইন্ড গেম — আগে ভালোভাবে শিখুন, নিয়ম মেনে বুঝুন, তারপর শুরু করুন!\n\n🔗 বিস্তারিত জানুন: https://massbd.org/job-training/\n📞 WhatsApp: +8801758871568\n#Trading #OnlineTrading #MindGame #SkillFirst #FinancialSkills #MASSBD #BanglaBook #ট্রেডিং',
  },
  // 12) Content Writing
  {
    key: 'niche-content-writing',
    title: 'Content Writing Career & Training',
    text: '✍️ ভালো লিখতে পারেন? Content Writing এখন বিশ্বের সবচেয়ে চাহিদাসম্পন্ন অনলাইন স্কিল!\nসঠিক নিয়মে কনটেন্ট লেখা শিখে দেশ-বিদেশের ক্লায়েন্টদের জন্য কাজ করুন এবং নিয়মিত আয় করুন।\n\n🔗 আবেদন করুন: https://mdhossain7770h.github.io/massbd-portal/index.html\n📞 WhatsApp: +8801758871568\n#ContentWriting #WritingJobs #Freelancing #DigitalSkills #MASSBD #BanglaBook #কনটেন্টরাইটিং',
  },
  // 13) Online Training
  {
    key: 'niche-online-training',
    title: 'Professional Online Training Programs',
    text: '🎯 ঘরে বসে প্রফেশনাল Online Training করে নিজের স্কিলকে আয়ের উৎসে পরিণত করুন!\nকোর্স ও ট্রেনিং সম্পন্ন করে সার্টিফিকেট, কাজ ও সাপোর্ট নিন MASSBD-এর সাথে।\n\n🔗 ট্রেনিং হাব: https://massbd.org/massbd-training-hub/\n📞 Hotline / WhatsApp: +8801758871568\n#OnlineTraining #TrainingHub #SkillDevelopment #CareerGrowth #MASSBD #BanglaBook #অনলাইনট্রেনিং',
  },
  // 14) Pound Income (£)
  {
    key: 'niche-pound-income',
    title: 'Earn Pound (£) Online from Bangladesh',
    text: '💷 বাংলাদেশ থেকেই ব্রিটিশ পাউন্ড (£ Pound) আয় করার বাস্তব সুযোগ!\nকনটেন্ট রাইটিং ও অনলাইন ট্রেনিং সম্পন্ন করে আন্তর্জাতিক পর্যায়ে কাজ করুন এবং পাউন্ডে আয় শুরু করুন।\n\n🔗 Apply Now: https://mdhossain7770h.github.io/massbd-portal/index.html\n📞 WhatsApp / Hotline: +8801758871568\n#PoundIncome #EarnPound #EarnOnline #UKIncome #ContentWriting #MASSBD #BanglaBook #পাউন্ডইনকাম',
  },
];

function publishAnwarAiEntry(data, { text, type = 'sms', scheduleItem = null, trigger = 'scheduled', imageUrl = '' }) {
  let cleanText = String(text || '').trim();
  if (!cleanText) return null;
  // Strip any leftover Live Counter Dashboard / widget garbage text
  cleanText = cleanText
    .replace(/Live\s*Counter\s*Dashboard[\s\S]*?(?=📚|🔗|📞|#|\n\n|$)/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const adminUser =
    data.users.find((u) => String(u.email || '').toLowerCase() === ADMIN_EMAIL.toLowerCase()) ||
    data.users[0];
  const nowIso = new Date().toISOString();
  const postId = `post-anwar-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const prefix = type === 'sms' ? '📩 ANWAR AI SMS\n\n' : '🤖 ANWAR AI POST\n\n';
  const normalizedText = cleanText
    .replace(/https?:\/\/(?:www\.)?massbd\.org(?:\/[^\s<]*)?/gi, 'https://massbd.org/')
    .replace(/\bwww\.massbd\.org\b/gi, 'https://massbd.org/');
  const withLink = /https:\/\/massbd\.org\//i.test(normalizedText)
    ? normalizedText
    : `${normalizedText}\n\n🔗 বিস্তারিত: https://massbd.org/`;
  const finalContent = withLink.startsWith('📩 ANWAR AI') || withLink.startsWith('🤖 ANWAR AI')
    ? withLink
    : `${prefix}${withLink}`;

  const newPost = {
    id: postId,
    authorId: adminUser ? adminUser.id : 'anwar-ai',
    authorName: type === 'sms' ? 'ANWAR AI • SMS' : 'ANWAR AI (Admin)',
    authorUsername: '@anwar_ai',
    authorColor: '#1D4ED8',
    authorAvatar: (adminUser && adminUser.avatar) || '',
    content: finalContent,
    media: [
      {
        id: `anwar-img-${Date.now()}`,
        filename: 'power-banner.jpg',
        originalName: 'MASSBD.jpg',
        category: 'image',
        mimeType: 'image/jpeg',
        url: imageUrl || '/images/power-banner.jpg',
      },
    ],
    likes: 0,
    dislikes: 0,
    likedBy: [],
    dislikedBy: [],
    shares: 0,
    sharedBy: [],
    comments: [],
    approvalStatus: 'approved',
    isAnwarAiPost: true,
    anwarPostType: type,
    createdAt: nowIso,
    approvedAt: nowIso,
  };
  data.posts.unshift(newPost);

  if (scheduleItem) {
    scheduleItem.status = 'posted';
    scheduleItem.postedAt = nowIso;
    scheduleItem.publishedPostId = postId;
  }

  data.anwarSchedulerConfig = data.anwarSchedulerConfig || {
    enabled: true,
    intervalMinutes: 60,
    startHour: 0,
    endHour: 23,
    loopQueue: true,
    lastPostedAt: '',
    lastStatus: '',
    totalPosted: 0,
  };
  data.anwarSchedulerConfig.lastPostedAt = nowIso;
  data.anwarSchedulerConfig.totalPosted = (Number(data.anwarSchedulerConfig.totalPosted) || 0) + 1;
  data.anwarSchedulerConfig.lastStatus = `Posted 1 ${type.toUpperCase()} (${trigger}) at ${new Date(nowIso).toLocaleTimeString()}`;
  data.updatedAt = nowIso;
  return newPost;
}

function isWithinActiveHours(hour, startHour, endHour) {
  if (startHour <= endHour) return hour >= startHour && hour <= endHour;
  return hour >= startHour || hour <= endHour;
}

let anwarSchedulerRunning = false;

async function maybeRunAnwarScheduler() {
  if (anwarSchedulerRunning) return;
  anwarSchedulerRunning = true;
  try {
    const data = readData();
    const cfg = data.anwarSchedulerConfig || {};
    if (cfg.enabled === false) return;

    const now = new Date();
    const nowMs = now.getTime();
    const startHour = Number(cfg.startHour ?? 0);
    const endHour = Number(cfg.endHour ?? 23);
    if (!isWithinActiveHours(now.getHours(), startHour, endHour)) return;

    data.anwarSchedule = Array.isArray(data.anwarSchedule) ? data.anwarSchedule : [];

    // 1) Check exact date/time scheduled items first (only 1 per tick)
    const dueExact = data.anwarSchedule.find(
      (item) =>
        item.status === 'pending' &&
        item.scheduledAt &&
        new Date(item.scheduledAt).getTime() <= nowMs
    );
    if (dueExact) {
      publishAnwarAiEntry(data, {
        text: dueExact.text,
        type: dueExact.type || 'sms',
        scheduleItem: dueExact,
        trigger: 'scheduled-time',
      });
      writeData(data);
      return;
    }

    // 2) Otherwise enforce interval (default 60 min = 1 post/SMS per hour)
    const intervalMs = Math.max(15, Number(cfg.intervalMinutes) || 60) * 60 * 1000;
    const lastMs = cfg.lastPostedAt ? new Date(cfg.lastPostedAt).getTime() : 0;
    if (lastMs && nowMs - lastMs < intervalMs) return;

    // Pick next pending item without a future exact time
    const nextQueued = data.anwarSchedule.find(
      (item) =>
        item.status === 'pending' &&
        (!item.scheduledAt || new Date(item.scheduledAt).getTime() <= nowMs)
    );
    if (nextQueued) {
      publishAnwarAiEntry(data, {
        text: nextQueued.text,
        type: nextQueued.type || 'sms',
        scheduleItem: nextQueued,
        trigger: 'hourly-queue',
      });
      writeData(data);
      return;
    }

    // 3) STRICT 3-SOURCE HOURLY RULE: ANWAR AI may ONLY publish from:
    //    (a) Scheduled Queue (handled above)
    //    (b) Fresh content fetched directly from www.massbd.org
    //    (c) A clean remixed post taken from the existing FEED
    if (cfg.loopQueue !== false) {
      data.anwarPostedHistory = Array.isArray(data.anwarPostedHistory) ? data.anwarPostedHistory : [];
      const knownUrls = new Set([
        ...data.anwarPostedHistory.map((h) => String(h.url || '').toLowerCase()),
        ...(data.posts || []).map((p) => String(p.sourceUrl || '').toLowerCase()),
      ].filter(Boolean));
      const knownTitles = new Set([
        ...data.anwarPostedHistory.map((h) => String(h.title || '').toLowerCase().trim()),
        ...(data.posts || []).map((p) => String(p.sourceTitle || '').toLowerCase().trim()),
      ].filter(Boolean));
      for (const p of data.posts || []) {
        const mUrl = String(p.content || '').match(/https?:\/\/(?:www\.)?massbd\.org\/[^\s<]+/i);
        if (mUrl) knownUrls.add(mUrl[0].toLowerCase());
      }

      const nowIso = new Date().toISOString();
      let postText = '';
      let postSource = '';
      let postTitle = '';
      let postUrl = '';

      // Source (b): Fresh content from www.massbd.org
      try {
        const items = await fetchMassbdItems(60);
        const fresh = (items || []).find((it) => {
          const u = String(it.link || '').toLowerCase();
          const t = stripHtmlAndEntities(it.title || '').toLowerCase().trim();
          return u && !knownUrls.has(u) && (!t || !knownTitles.has(t));
        });
        if (fresh) {
          postTitle = stripHtmlAndEntities(fresh.title || '');
          postUrl = fresh.link;
          postText = formatBotPostText(fresh);
          postSource = 'massbd.org';
        }
      } catch (fetchErr) {
        console.warn('[ANWAR AI] www.massbd.org fetch warning:', fetchErr.message);
      }

      // Source (c): Remix a clean existing post from FEED
      if (!postText) {
        const remixedIds = new Set(
          data.anwarPostedHistory.map((h) => String(h.remixedFromPostId || '')).filter(Boolean)
        );
        const feedCandidates = (data.posts || []).filter((p) => {
          const body = String(p.content || '').trim();
          if (body.length < 20) return false;
          if (p.personalOnly || p.approvalStatus === 'pending') return false;
          if (p.isAnwarAiPost || p.isBotPost || p.isPromoPost) return false;
          if (remixedIds.has(p.id)) return false;
          if (runAiModerationAgent(body).flagged) return false;
          return true;
        });
        const picked = feedCandidates[0];
        if (picked) {
          const snippet = String(picked.content || '').trim().slice(0, 320);
          postTitle = `FEED Remix: ${snippet.slice(0, 50)}`;
          postUrl = `feed-remix:${picked.id}`;
          postSource = 'feed-remix';
          postText = `✨ Community Highlight Remix (from ${picked.authorName || 'BANGLA BOOK'}):\n\n"${snippet}"\n\n🚀 শিখুন, শেয়ার করুন ও প্রতিদিন আয় করুন — ভিজিট করুন: https://massbd.org/\n#BanglaBook #MASSBD #CommunityHighlight #Bangladesh #LearnAndEarn`;
          data.anwarPostedHistory.push({
            url: postUrl,
            title: postTitle,
            remixedFromPostId: picked.id,
            postedAt: nowIso,
          });
        }
      }

      // STRICT RULE: ALL AI posts of ANY type MUST seek Admin approval first — NEVER auto-publish directly to FEED!
      if (postText && (postSource === 'massbd.org' || postSource === 'feed-remix')) {
        data.botQueue = Array.isArray(data.botQueue) ? data.botQueue : [];
        const draftId = `bot-approval-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        data.botQueue.unshift({
          id: draftId,
          source: postSource,
          title: postTitle || 'ANWAR AI Draft',
          url: postUrl || 'https://massbd.org/',
          content: postText,
          imageUrl: '/images/power-banner.jpg',
          status: 'pending',
          requiresAdminApproval: true,
          createdAt: nowIso,
        });
        if (postSource === 'massbd.org') {
          data.anwarPostedHistory.push({
            url: postUrl,
            title: postTitle,
            postedAt: nowIso,
          });
        }
        data.anwarSchedulerConfig.lastStatus = `Queued draft from ${postSource} for Admin Approval (auto-publish disabled).`;
      } else {
        data.anwarSchedulerConfig.lastStatus = 'Waiting for next scheduled post, new www.massbd.org article, or clean FEED post to remix (Admin approval required).';
      }
      data.anwarSchedulerConfig.lastPostedAt = nowIso;
      data.updatedAt = nowIso;
      writeData(data);
    }
  } catch (err) {
    console.error('[ANWAR AI Scheduler] error:', err.message);
  } finally {
    anwarSchedulerRunning = false;
  }
}

setTimeout(maybeRunAnwarScheduler, 20 * 1000);
setInterval(maybeRunAnwarScheduler, 60 * 1000);

// Auto-restore latest USER DATA.json from Google Drive on boot (prevents Render Free Tier data loss!)
if (driveSync.isConfigured()) {
  driveSync
    .restoreUserDataJson()
    .then((restored) => {
      if (restored) {
        const normalized = ensure50DemoUsers(normalizeData(restored));
        const { dataFile } = getMasterStoragePaths();
        fs.writeFileSync(dataFile, JSON.stringify(normalized, null, 2), 'utf8');
        console.log('[Startup] Restored live data from Google Drive successfully.');
      }
    })
    .catch((err) => console.error('[Startup] Drive restore failed:', err.message));
}

// =====================================================================
// BOT AUTO-REPLY, SLANG/BAD-WORD CLEANER & ADMIN-APPROVED PROMO SYSTEM
// =====================================================================
function inferGenderFromName(name = '') {
  const tokens = String(name || '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const femaleNames = new Set([
    'tasnim','nusrat','farhana','ayesha','fatema','fatima','sadia','mim','riya','jannat',
    'tania','sabina','sumaiya','sumaya','sultana','akter','begum','khatun','lamia','sharmin',
    'mitu','priya','nadia','rima','shila','maliha','mehjabin','afia','samira','sonia',
    'rubina','rina','mona','tahmina','nishat','tisha','farzana','nasrin','parvin','yasmin',
    'shirin','nazma','salma','rehana','hasina','khaleda','rokeya','shampa','mou','puja',
    'bristi','tumpa','keya','dipa','nipa','ruma','sumi','poly','liza','eva','maria',
    'sara','sarah','anna','nina','faria','meher','humayra','anika','fabiha','maysha',
    'zara','elma','israt','jui','orpa','prity','rasha','shathi','suhana','tonni','urmi'
  ]);
  const maleNames = new Set([
    'rafiqul','rafiq','arif','kamrul','arafat','hasan','hossain','hosain','karim','tariq',
    'tanvir','sakib','rakib','mehedi','naim','anwar','rahim','salman','imran','fahim',
    'ashik','sajib','sohel','mamun','rashed','mizan','nasir','jamal','kamal','shafiq',
    'azad','babu','rubel','rony','tarek','faruk','monir','moshiur','shakil','siam','mahbub',
    'jabed','javed','faisal','rasel','habib','nazrul','iqbal','ripon','shawon','shuvo',
    'sagor','sajjad','shanto','tamim','towhid','wasim','yusuf','zahid','zafar','abdul',
    'abdullah','md','mohammad','muhammad','aminul','azhar','delwar','emran','enamul',
    'forhad','golam','harun','ismail','jahangir','khalil','liton','masud','milon','noman',
    'omar','parvez','qasim','razzak','reza','saiful','salam','samir','sarwar','shamim',
    'sharif','sujon','sumon','tohid','tusher','uzzal','wahid','zakir','zubair','admin'
  ]);
  // Check first name first, then remaining tokens
  for (const t of tokens) {
    if (femaleNames.has(t)) return 'female';
    if (maleNames.has(t)) return 'male';
  }
  const first = tokens[0] || '';
  if (/(a|i|ee|y)$/.test(first) && !['ali','rafi','roni','sami','tami','zaki','hadi','nabil'].includes(first)) {
    return 'female';
  }
  return 'male';
}

function normalizeQaKey(text = '') {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isQuestionText(text = '') {
  const s = String(text || '').trim();
  if (!s || s.length < 3) return false;
  if (s.includes('?')) return true;
  return /^(what|who|where|when|why|how|can|could|is|are|do|does|did|will|would|may|should|have|has|tell me|কি|কী|কেন|কোথায়|কখন|কিভাবে|পারি|হবে|যাবে)\b/i.test(s);
}

function findLearnedAnswer(learnedQa = [], userText = '') {
  const key = normalizeQaKey(userText);
  if (!key || !Array.isArray(learnedQa) || !learnedQa.length) return null;
  const exact = learnedQa.find((item) => item && item.answer && item.normalizedKey === key);
  if (exact) return exact.answer;
  const qWords = new Set(key.split(' ').filter((w) => w.length > 2));
  if (!qWords.size) return null;
  let best = null;
  let bestScore = 0;
  for (const item of learnedQa) {
    if (!item || !item.answer || !item.normalizedKey) continue;
    const words = item.normalizedKey.split(' ').filter((w) => w.length > 2);
    if (!words.length) continue;
    let overlap = 0;
    for (const w of words) {
      if (qWords.has(w)) overlap += 1;
    }
    const score = overlap / Math.max(qWords.size, words.length);
    if (score >= 0.7 && score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best ? best.answer : null;
}

function recordLearnedQaFromMessage(data, fromUser, peer, text) {
  const clean = String(text || '').trim();
  if (!clean || clean.length < 3) return;
  data.botLearnedQa = Array.isArray(data.botLearnedQa) ? data.botLearnedQa : [];
  const key = normalizeQaKey(clean);
  if (!key) return;

  if (isQuestionText(clean)) {
    const existing = data.botLearnedQa.find((item) => item.normalizedKey === key);
    if (existing) {
      existing.askedCount = Number(existing.askedCount || 0) + 1;
      existing.lastAskedAt = new Date().toISOString();
    } else {
      data.botLearnedQa.unshift({
        id: `qa-${Date.now()}-${Math.round(Math.random() * 1e4)}`,
        question: clean.slice(0, 300),
        normalizedKey: key,
        answer: '',
        askedBy: fromUser ? fromUser.name : 'User',
        askedCount: 1,
        source: 'user_question',
        createdAt: new Date().toISOString(),
        lastAskedAt: new Date().toISOString(),
      });
      if (data.botLearnedQa.length > 500) {
        data.botLearnedQa = data.botLearnedQa.slice(0, 500);
      }
    }
    return;
  }

  // If this non-question message is a direct reply to an unanswered question in the same thread, learn it!
  if (fromUser && peer) {
    const recentPeerMsgs = (data.messages || [])
      .filter((m) => !m.isBotReply && m.fromUserId === peer.id && m.toUserId === fromUser.id)
      .slice(-2);
    const lastPeerQ = [...recentPeerMsgs].reverse().find((m) => isQuestionText(m.text));
    if (lastPeerQ) {
      const qKey = normalizeQaKey(lastPeerQ.text);
      const entry = data.botLearnedQa.find((item) => item.normalizedKey === qKey);
      if (entry && !entry.answer) {
        entry.answer = clean.slice(0, 600);
        entry.source = 'user_reply';
        entry.learnedAt = new Date().toISOString();
      }
    }
  }
}

function generateBotSmartReply(userText, senderName = '', isDemoOrAdminPeer = false, peerName = '', learnedQa = []) {
  const lower = String(userText || '').toLowerCase();
  const displayPeer = String(peerName || '').trim();
  const rawSender = String(senderName || '').trim();
  const safeSender = /admin/i.test(rawSender) ? '' : rawSender;
  const hiPrefix = displayPeer
    ? `Hi${safeSender ? ` ${safeSender}` : ''}! This is ${displayPeer}.`
    : `Hello${safeSender ? ` ${safeSender}` : ''}!`;
  const peerGender = inferGenderFromName(displayPeer);

  const asksFemale = /\b(are|r|u|you)\b.{0,12}\b(female|girl|woman|lady|meye|mohila|nari)\b|\bfemale\s*\?|\bমেয়ে\b|\bমহিলা\b|\bনারী\b/.test(lower);
  const asksMale = /\b(are|r|u|you)\b.{0,12}\b(male|boy|man|guy|chele|purush)\b|\bmale\s*\?|\bছেলে\b|\bপুরুষ\b/.test(lower);
  const asksCanEarn = /\bcan\s+(i|we|anyone)\s+(earn|make\s*money|income)\b|\b(earn|make)\s+money\b|টাকা\s*আয়\s*করা\s*যাবে|ইনকাম\s*করা\s*যাবে/.test(lower);
  const asksGreeting = /\b(hi|hello|hey|salam|assalam|assalamu|hola|good\s*morning|good\s*evening|good\s*afternoon)\b|সালাম|হ্যালো|হাই|কেমন\s*আছ/.test(lower);
  const asksHowAreYou = /how\s*are\s*you|kemon\s*ach|what'?s\s*up|কেমন\s*আছেন|ভালো\s*আছেন/.test(lower);
  const asksBot = /@bot|@anwar|\bbot\b|\bhelp\b|সাহায্য/.test(lower);
  const asksIncome = /\b(income|earn|money|taka|bdt|pound|payment|withdraw|redeem|power)\b|আয়|টাকা|ইনকাম/.test(lower);
  const asksCourse = /\b(course|training|hsc|ssc|ielts|phonetics|book|tutor|education|skill)\b|কোর্স|শিক্ষা|ট্রেনিং|বই/.test(lower);
  const asksBusiness = /\b(business|invest|shop|sell|market|asset|food|electronics|dress)\b|বিজনেস|ব্যবসা/.test(lower);
  const asksContact = /\b(contact|whatsapp|phone|number|call|email|login|admin)\b|যোগাযোগ|নাম্বার|হোয়াটসঅ্যাপ/.test(lower);

  if (asksFemale) {
    return peerGender === 'female'
      ? `Yes of course! I am female. This is ${displayPeer || 'me'} 😊 How can I help you?`
      : `No, I am male. This is ${displayPeer || 'me'} 😊 How can I help you?`;
  }
  if (asksMale) {
    return peerGender === 'male'
      ? `Yes of course! I am male. This is ${displayPeer || 'me'} 😊 How can I help you?`
      : `No, I am female. This is ${displayPeer || 'me'} 😊 How can I help you?`;
  }
  if (asksCanEarn) {
    return `Yes! ${displayPeer ? `This is ${displayPeer}. ` : ''}You can earn money on BANGLA BOOK: 1 Reel = 10 TK, 1 Picture = 5 TK, Bangla Content = 3 TK, Group Making = 250 TK, Affiliate Commission = 1,000 TK, plus Like/Comment/Share (10 Pts = 0.01 TK)! For details visit https://www.massbd.org or WhatsApp: +8801758871568`;
  }

  // Self-learned Q&A memory check (learned from user questions & answers or Admin training)
  const learnedReply = findLearnedAnswer(learnedQa, userText);
  if (learnedReply) {
    return displayPeer ? `${learnedReply}` : learnedReply;
  }

  if (asksIncome) {
    return `Yes! ${hiPrefix} Earn on BANGLA BOOK: 1 Reel = 10 TK, 1 Picture = 5 TK, Bangla Content = 3 TK, Group Making = 250 TK, Affiliate Commission = 1,000 TK, plus Like/Comment/Share (10 Pts = 0.01 TK). For £ Pound training visit: https://mdhossain7770h.github.io/massbd-portal/index.html | WhatsApp: +8801758871568`;
  }
  if (asksCourse) {
    return `${hiPrefix} Explore HSC, O/A Level, IELTS, Phonetics, NU Chemistry & Online Training at https://www.massbd.org (or https://massbd.org/job-training/). Hotline/WhatsApp: +8801758871568`;
  }
  if (asksBusiness) {
    return `${hiPrefix} Start Zero Investment or Full Setup Business in 48 hours (Virtual Asset, Computer Access, Food, Electronics, Book, Dress) at https://massbd.org/job-training/ | Login: https://jobs.massbd.org/job-login/ | Call/WA: +8801758871568`;
  }
  if (asksContact) {
    return `${hiPrefix} Contact BANGLA BOOK / MASSBD Support:\n📞 Call / WhatsApp: +8801758871568\n📧 Email: massbd6666@gmail.com\n🌐 Website: https://www.massbd.org`;
  }
  if (asksHowAreYou) {
    return `${hiPrefix} Alhamdulillah, I'm doing great! 😊 How are you? Anything I can help you with on BANGLA BOOK?`;
  }
  if (asksGreeting) {
    return `${hiPrefix} 😊 Nice to hear from you. How can I help you today?`;
  }
  if (asksBot || isDemoOrAdminPeer) {
    return `${hiPrefix} Thanks for your message! 😊 I'll get back to you shortly. Feel free to ask about income, courses, business, or contact details!`;
  }
  return null;
}

// =====================================================================
// bKash / Nagad / Rocket WITHDRAW REQUEST SYSTEM
// =====================================================================
app.get('/api/withdraw/my', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  const requests = (data.withdrawRequests || []).filter((w) => w.userId === activeUser.id);
  const referralCount = (data.users || []).filter((u) => u.addedByUserId === activeUser.id).length;
  res.json({ requests, referralCount, balanceBdt: Number((activeUser.powerWallet && activeUser.powerWallet.bdt) || 0) });
});

app.post('/api/withdraw/request', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  const method = String((req.body && req.body.method) || '').trim();
  const accountNumber = String((req.body && req.body.accountNumber) || '').trim();
  const amountBdt = Number((req.body && req.body.amountBdt) || 0);
  const note = String((req.body && req.body.note) || '').trim();

  if (!['bKash', 'Nagad', 'Rocket'].includes(method)) {
    return res.status(400).json({ error: 'Please select bKash, Nagad, or Rocket.' });
  }
  const cleanNum = accountNumber.replace(/\D/g, '');
  if (cleanNum.length < 11) {
    return res.status(400).json({ error: 'Please enter a valid 11-digit bKash / Nagad / Rocket number.' });
  }
  if (!Number.isFinite(amountBdt) || amountBdt < 100) {
    return res.status(400).json({ error: 'Minimum withdrawal amount is 100 TK.' });
  }
  activeUser.powerWallet = activeUser.powerWallet || { bdt: 0, usd: 0, points: 0, lastApprovedAt: '', note: '' };
  const bal = Number(activeUser.powerWallet.bdt || 0);
  if (amountBdt > bal) {
    return res.status(400).json({ error: `Insufficient POWER balance (Available: ৳${bal.toFixed(2)} BDT).` });
  }

  activeUser.powerWallet.bdt = Number((bal - amountBdt).toFixed(2));
  data.withdrawRequests = Array.isArray(data.withdrawRequests) ? data.withdrawRequests : [];
  const reqItem = {
    id: `wd-${Date.now()}-${Math.round(Math.random() * 1e4)}`,
    userId: activeUser.id,
    userName: activeUser.name,
    method,
    accountNumber,
    amountBdt: Number(amountBdt.toFixed(2)),
    note,
    status: 'pending',
    adminNote: '',
    createdAt: new Date().toISOString(),
  };
  data.withdrawRequests.unshift(reqItem);
  writeData(data, activeUser.id);
  const requests = data.withdrawRequests.filter((w) => w.userId === activeUser.id);
  res.status(201).json({ ok: true, request: reqItem, requests, balanceBdt: activeUser.powerWallet.bdt, data: buildClientPayload(data, activeUser) });
});

app.get('/api/admin/withdrawals', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  res.json({ withdrawals: data.withdrawRequests || [] });
});

app.post('/api/admin/withdrawals/:id/decision', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  const item = (data.withdrawRequests || []).find((w) => w.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Withdrawal request not found.' });
  const decision = String((req.body && req.body.decision) || '').toLowerCase();
  const adminNote = String((req.body && req.body.note) || '').trim();
  if (decision !== 'paid' && decision !== 'rejected') {
    return res.status(400).json({ error: 'Decision must be paid or rejected.' });
  }
  if (item.status !== 'pending') {
    return res.status(400).json({ error: `Already marked as ${item.status.toUpperCase()}.` });
  }
  item.status = decision;
  item.adminNote = adminNote;
  item.decidedAt = new Date().toISOString();

  const user = data.users.find((u) => u.id === item.userId);
  if (user && decision === 'rejected') {
    user.powerWallet = user.powerWallet || { bdt: 0, usd: 0, points: 0, lastApprovedAt: '', note: '' };
    user.powerWallet.bdt = Number(((user.powerWallet.bdt || 0) + Number(item.amountBdt || 0)).toFixed(2));
  }
  if (user && typeof addNotification === 'function') {
    addNotification(data, {
      toUserId: user.id,
      fromUser: { id: 'admin-master', name: 'Admin (BANGLA BOOK)', avatar: '', color: '#DA291C' },
      type: 'withdraw_update',
      message:
        decision === 'paid'
          ? `✅ Your ${item.method} withdrawal of ৳${Number(item.amountBdt).toFixed(2)} to ${item.accountNumber} has been PAID!`
          : `❌ Your ${item.method} withdrawal of ৳${Number(item.amountBdt).toFixed(2)} was rejected & refunded to your POWER wallet.`,
    });
  }
  writeData(data, user ? user.id : undefined);
  res.json({ ok: true, withdrawals: data.withdrawRequests || [] });
});

// Multi-AI Personas: ANWAR AI, SETU AI, JOYA (STRICT RULE: 2 drafts/day each, Admin Approval MANDATORY before posting!)
const AI_PERSONAS = [
  { id: 'anwar-ai', name: 'ANWAR AI (Admin)', handle: '@anwar_ai', dailyDraftLimit: 2, requiresAdminApproval: true },
  { id: 'setu-ai', name: 'SETU AI', handle: '@setu_ai', dailyDraftLimit: 2, requiresAdminApproval: true },
  { id: 'joya-ai', name: 'JOYA', handle: '@joya_ai', dailyDraftLimit: 2, requiresAdminApproval: true },
];

app.get('/api/ai/personas', (req, res) => {
  res.json({ personas: AI_PERSONAS, rule: 'Each AI prepares up to 2 drafts per day. Admin Approval is STRICTLY mandatory before ANY post goes to FEED.' });
});

app.post('/api/ai/personas/queue-daily', (req, res) => {
  const data = readData();
  data.botQueue = Array.isArray(data.botQueue) ? data.botQueue : [];
  const today = new Date().toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();
  const added = [];
  for (const p of AI_PERSONAS) {
    if (p.id === 'anwar-ai') continue; // ANWAR AI uses existing hourly queue
    const usedToday = data.botQueue.filter(
      (q) => q && q.personaId === p.id && String(q.createdAt || '').slice(0, 10) === today
    ).length;
    const remaining = Math.max(0, p.dailyDraftLimit - usedToday);
    for (let i = 0; i < remaining; i++) {
      const draft = {
        id: `bot-${p.id}-${Date.now()}-${i}`,
        personaId: p.id,
        authorName: p.name,
        authorUsername: p.handle,
        source: 'massbd.org',
        title: `${p.name} Daily Draft #${usedToday + i + 1}`,
        url: 'https://massbd.org/',
        content: `✨ ${p.name} আপডেট!\nনতুন অনলাইন কোর্স, ট্রেনিং, ফ্রিল্যান্সিং ও ইনকাম গাইড সম্পর্কে জানতে ভিজিট করুন: https://massbd.org/\n#BANGLABOOK #MASSBD #OnlineIncome #SkillDevelopment`,
        imageUrl: '/images/power-banner.jpg',
        status: 'pending',
        requiresAdminApproval: true,
        createdAt: nowIso,
      };
      data.botQueue.unshift(draft);
      added.push(draft);
    }
  }
  if (added.length > 0) writeData(data);
  res.json({ ok: true, queuedCount: added.length, message: `Queued ${added.length} draft(s) for SETU AI & JOYA (Admin approval required before posting).` });
});

// Multi-Provider AI Failover & Auto-Training Endpoints (Gemini -> Groq -> OpenRouter -> Built-in Smart Rules)
app.get('/api/ai/status', (req, res) => {
  const data = readData();
  res.json({
    providers: aiRouter.getConfiguredProviders(),
    fallback: 'built-in-rules',
    autoTrainingEnabled: true,
    rulesLoaded: Boolean(aiKnowledge.readRulesMarkdown()),
    learnedQaCount: Array.isArray(data.botLearnedQa) ? data.botLearnedQa.length : 0,
  });
});

app.get('/api/ai/rules', (req, res) => {
  const data = readData();
  const learnedQa = Array.isArray(data.botLearnedQa) ? data.botLearnedQa : [];
  res.json({
    rules: aiKnowledge.BANGLA_BOOK_RULES,
    learnedQaCount: learnedQa.length,
    systemPromptPreview: aiKnowledge.buildAutoTrainingSystemPrompt(learnedQa).slice(0, 1500),
  });
});

app.post('/api/ai/auto-train', (req, res) => {
  const data = readData();
  const syncResult = aiKnowledge.syncCoreRulesToLearnedQa(data);
  if (syncResult.added > 0) writeData(data);
  res.json({
    ok: true,
    addedCoreRules: syncResult.added,
    totalLearnedQa: syncResult.total,
    message: `Auto-training complete! Synced ${syncResult.added} new core rule(s). Total learned Q&A: ${syncResult.total}.`,
  });
});

// Localhost-only Auto-Code & Auto-Deploy endpoint for the Bangla Voice Studio
app.post('/api/ai/auto-deploy', async (req, res) => {
  const host = String(req.hostname || '').toLowerCase();
  if (host !== 'localhost' && host !== '127.0.0.1') {
    return res.status(403).json({ error: 'Auto-deploy is allowed on localhost only.' });
  }
  const task = String((req.body && req.body.task) || '').trim();
  const autoDeploy = Boolean(req.body && req.body.autoDeploy);
  if (!task) return res.status(400).json({ ok: false, messageBn: 'অনুগ্রহ করে নির্দেশনা লিখুন বা ভয়েসে বলুন।' });

  const fsMod = require('fs');
  const pathMod = require('path');
  const { execSync } = require('child_process');
  const lower = task.toLowerCase();
  const targetFile =
    lower.includes('server') ? 'server.js'
      : lower.includes('css') || lower.includes('color') || lower.includes('style') ? 'public/styles.css'
      : lower.includes('rule') ? 'BANGLA-BOOK-AI-RULES.md'
      : lower.includes('html') || lower.includes('button') || lower.includes('text') || lower.includes('page') ? 'public/index.html'
      : 'public/app.js';
  const absPath = pathMod.join(__dirname, targetFile);
  if (!fsMod.existsSync(absPath)) {
    return res.status(404).json({ ok: false, messageBn: `ফাইল পাওয়া যায়নি: ${targetFile}` });
  }
  const content = fsMod.readFileSync(absPath, 'utf8');
  const preview = content.length > 24000 ? content.slice(0, 24000) : content;
  const patchPrompt = [
    `Edit file: ${targetFile}`,
    `User instruction: ${task}`,
    `Return ONLY a valid JSON object with keys: "file", "find", "replace", "summaryBn" (Bangla confirmation summary).`,
    `- "find" MUST match exact existing text inside the file.`,
    `- "replace" is the updated replacement text.`,
    `FILE CONTENT (first ${preview.length} chars):`,
    preview,
  ].join('\n');

  const aiRes = await aiRouter.generateWithFailover(patchPrompt, {
    includeRules: true,
    role: 'developer',
  });
  if (!aiRes.ok) {
    return res.status(502).json({ ok: false, messageBn: 'কোনো AI থেকে উত্তর পাওয়া যায়নি।' });
  }
  const fenced = String(aiRes.text || '').match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : String(aiRes.text || '').trim();
  const s = candidate.indexOf('{');
  const e = candidate.lastIndexOf('}');
  let patch = null;
  try {
    if (s >= 0 && e > s) patch = JSON.parse(candidate.slice(s, e + 1));
  } catch (_) {}
  if (!patch || !patch.find || typeof patch.replace !== 'string' || !content.includes(patch.find)) {
    return res.status(422).json({
      ok: false,
      messageBn: `নিরাপত্তার জন্য ফাইল পরিবর্তন করা হয়নি (সঠিক লাইন খুঁজে পাওয়া যায়নি)। AI উত্তর: ${String(aiRes.text || '').slice(0, 300)}`,
    });
  }

  const backupDir = pathMod.join(__dirname, '.ai-backups');
  fsMod.mkdirSync(backupDir, { recursive: true });
  fsMod.writeFileSync(pathMod.join(backupDir, `${pathMod.basename(targetFile)}.${Date.now()}.bak`), content, 'utf8');
  fsMod.writeFileSync(absPath, content.replace(patch.find, patch.replace), 'utf8');

  if (targetFile.endsWith('.js')) {
    try {
      execSync(`node --check "${targetFile}"`, { cwd: __dirname });
    } catch (_) {
      fsMod.writeFileSync(absPath, content, 'utf8');
      return res.status(500).json({ ok: false, messageBn: 'সিনট্যাক্স এরর ধরা পড়ায় ফাইল অটোমেটিক আগের অবস্থায় ফিরিয়ে নেওয়া হয়েছে!' });
    }
  }

  let deployed = false;
  if (autoDeploy) {
    try {
      execSync('npx -y firebase-tools@14 deploy --only hosting --project bangla-book-bd --non-interactive', { cwd: __dirname });
      deployed = true;
    } catch (err) {
      return res.status(500).json({ ok: false, messageBn: `ফাইল সেভ হয়েছে, কিন্তু ডিপ্লয় এরর: ${err.message}` });
    }
  }

  res.json({
    ok: true,
    file: targetFile,
    provider: aiRes.label || aiRes.provider,
    deployed,
    messageBn: `${patch.summaryBn || 'কোড আপডেট সম্পন্ন হয়েছে!'}${deployed ? ' ✅ এবং https://bangla-book-bd.web.app-এ লাইভ ডিপ্লয়ও সম্পন্ন হয়েছে!' : ' (ফাইল সেভ হয়েছে।)'}`,
  });
});

app.post('/api/ai/ask', async (req, res) => {
  const prompt = String((req.body && req.body.prompt) || '').trim();
  if (!prompt) return res.status(400).json({ error: 'Prompt is required.' });
  const data = readData();
  const learnedQa = Array.isArray(data.botLearnedQa) ? data.botLearnedQa : [];
  const serverHit = aiKnowledge.searchServerDataForAnswer(prompt, data);
  const serverContext = serverHit.found
    ? `RELEVANT SERVER DATA FOUND (${serverHit.source}):\n${serverHit.answer}`
    : `NO MATCHING RECORD IN SERVER DATA. Refer the user to WhatsApp ${aiKnowledge.WHATSAPP_NUMBER} (${aiKnowledge.WHATSAPP_LINK}).`;

  const result = await aiRouter.generateWithFailover(
    `${prompt}\n\n[${serverContext}]`,
    {
      learnedQa,
      includeRules: true,
      role: 'assistant',
      fallbackFn: (q) => {
        if (serverHit.found) return serverHit.answer;
        const legacy = generateBotSmartReply(q, '', true, 'BANGLA BOOK', learnedQa);
        return legacy || aiKnowledge.WHATSAPP_FALLBACK_REPLY;
      },
    }
  );
  if (result && result.ok && result.text && result.provider !== 'built-in-rules') {
    if (aiKnowledge.autoTrainFromConversation(data, prompt, result.text, `auto_${result.provider}`)) {
      writeData(data);
    }
  }
  res.json({
    ...result,
    serverMatch: { found: serverHit.found, source: serverHit.source },
    whatsappFallback: aiKnowledge.WHATSAPP_NUMBER,
  });
});

// Admin API: View, teach & manage self-learned Q&A memory
app.get('/api/admin/bot/learned-qa', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  res.json({ learnedQa: data.botLearnedQa || [] });
});

app.post('/api/admin/bot/learn', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const question = String((req.body && req.body.question) || '').trim();
  const answer = String((req.body && req.body.answer) || '').trim();
  if (!question || !answer) {
    return res.status(400).json({ error: 'Both question and answer are required.' });
  }
  const data = readData();
  data.botLearnedQa = Array.isArray(data.botLearnedQa) ? data.botLearnedQa : [];
  const key = normalizeQaKey(question);
  const existing = data.botLearnedQa.find((item) => item.normalizedKey === key);
  if (existing) {
    existing.question = question;
    existing.answer = answer;
    existing.source = 'admin_trained';
    existing.learnedAt = new Date().toISOString();
  } else {
    data.botLearnedQa.unshift({
      id: `qa-${Date.now()}-${Math.round(Math.random() * 1e4)}`,
      question,
      normalizedKey: key,
      answer,
      askedCount: 1,
      source: 'admin_trained',
      createdAt: new Date().toISOString(),
      learnedAt: new Date().toISOString(),
    });
  }
  writeData(data);
  res.status(201).json({ ok: true, learnedQa: data.botLearnedQa });
});

app.delete('/api/admin/bot/learned-qa/:id', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  data.botLearnedQa = (data.botLearnedQa || []).filter((item) => item.id !== req.params.id);
  writeData(data);
  res.json({ ok: true, learnedQa: data.botLearnedQa });
});

const BOT_PROMO_TEMPLATES = [
  '🎉 স্পেশাল অফার! ঘরে বসে অনলাইনে শিখুন ও আয় করুন — HSC, O/A Level, IELTS ও স্কিল ট্রেনিং। ভিজিট করুন: https://www.massbd.org | WhatsApp: +8801758871568',
  '⚡ BANGLA BOOK POWER অফার! প্রতিদিন অন্যের পোস্টে Like, Comment ও Share করে পয়েন্ট আয় করুন এবং BDT-তে রিডিম করুন! যোগাযোগ: +8801758871568',
  '💼 মাত্র ৪৮ ঘণ্টায় আপনার অনলাইন বিজনেস সেটআপ করুন (Virtual Asset, Computer Access, Food, Electronics, Book, Dress)। ভিজিট করুন: https://massbd.org/job-training/ | +8801758871568',
  '£ বিদেশী পাউন্ড (Pound) আয় করতে চান? আমাদের কনটেন্ট রাইটিং ও ট্রেনিং পেজে আজই আবেদন করুন: https://mdhossain7770h.github.io/massbd-portal/index.html',
];

// Admin toggle for Bot Auto-Reply
app.post('/api/admin/bot/auto-reply-config', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  data.botAutoReplyEnabled = Boolean(req.body && req.body.enabled);
  data.updatedAt = new Date().toISOString();
  writeData(data);
  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

// Admin 1-Click Bad Words & Slang Scanner + Auto-Remover across ALL posts, comments, and messages
app.post('/api/admin/bot/scan-slang', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  data.adminReviewQueue = Array.isArray(data.adminReviewQueue) ? data.adminReviewQueue : [];
  let removedPosts = 0;
  let removedComments = 0;
  let removedMessages = 0;
  const nowIso = new Date().toISOString();

  // 1) Scan & remove offending posts + comments
  const cleanPosts = [];
  for (const p of data.posts || []) {
    const postCheck = runAiModerationAgent(p.content || '');
    if (postCheck.flagged) {
      removedPosts += 1;
      data.adminReviewQueue.unshift({
        id: `ai-scan-p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        userId: p.authorId,
        userName: p.authorName || 'User',
        userEmail: p.authorUsername || '',
        type: 'post (auto-removed)',
        targetPostId: p.id,
        flaggedText: p.content || '',
        reasons: postCheck.reasons,
        detectedAt: nowIso,
        reviewStatus: 'reviewed',
      });
      continue;
    }
    const cleanComments = [];
    for (const c of p.comments || []) {
      const cCheck = runAiModerationAgent(c.text || '');
      if (cCheck.flagged) {
        removedComments += 1;
        data.adminReviewQueue.unshift({
          id: `ai-scan-c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          userId: c.authorId,
          userName: c.authorName || 'User',
          userEmail: '',
          type: 'comment (auto-removed)',
          targetPostId: p.id,
          flaggedText: c.text || '',
          reasons: cCheck.reasons,
          detectedAt: nowIso,
          reviewStatus: 'reviewed',
        });
        continue;
      }
      cleanComments.push(c);
    }
    p.comments = cleanComments;
    cleanPosts.push(p);
  }
  data.posts = cleanPosts;

  // 2) Scan & remove offending Messenger messages
  const cleanMessages = [];
  for (const m of data.messages || []) {
    const mCheck = runAiModerationAgent(m.text || '');
    if (mCheck.flagged) {
      removedMessages += 1;
      data.adminReviewQueue.unshift({
        id: `ai-scan-m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        userId: m.fromUserId,
        userName: m.fromName || 'User',
        userEmail: '',
        type: 'message (auto-removed)',
        targetPostId: null,
        flaggedText: m.text || '',
        reasons: mCheck.reasons,
        detectedAt: nowIso,
        reviewStatus: 'reviewed',
      });
      continue;
    }
    cleanMessages.push(m);
  }
  data.messages = cleanMessages;

  if (removedPosts + removedComments + removedMessages > 0) {
    data.updatedAt = nowIso;
    writeData(data);
  }

  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    removedPosts,
    removedComments,
    removedMessages,
    totalRemoved: removedPosts + removedComments + removedMessages,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

// Promotional Message Campaigns (STRICTLY requires Admin Approval before sending!)
app.post('/api/admin/promo/draft-bot', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  data.promoCampaigns = Array.isArray(data.promoCampaigns) ? data.promoCampaigns : [];
  const text = BOT_PROMO_TEMPLATES[data.promoCampaigns.length % BOT_PROMO_TEMPLATES.length];
  const item = {
    id: `promo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: 'MASSBD / BANGLA BOOK Promotional Offer',
    text,
    status: 'pending', // NEVER sent until Admin approves!
    createdBy: 'ANWAR AI Bot',
    createdAt: new Date().toISOString(),
    sentCount: 0,
  };
  data.promoCampaigns.unshift(item);
  data.updatedAt = new Date().toISOString();
  writeData(data);
  const activeUser = getActiveUser(req, data);
  res.status(201).json({
    success: true,
    promo: item,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

app.post('/api/admin/promo', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  const title = String((req.body && req.body.title) || 'Promotional Announcement').trim();
  const text = String((req.body && req.body.text) || '').trim();
  if (!text) return res.status(400).json({ error: 'Promotional message text is required.' });

  data.promoCampaigns = Array.isArray(data.promoCampaigns) ? data.promoCampaigns : [];
  const item = {
    id: `promo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title,
    text,
    status: 'pending', // Requires Admin Approval before sending to users!
    createdBy: 'Admin Draft',
    createdAt: new Date().toISOString(),
    sentCount: 0,
  };
  data.promoCampaigns.unshift(item);
  data.updatedAt = new Date().toISOString();
  writeData(data);
  const activeUser = getActiveUser(req, data);
  res.status(201).json({
    success: true,
    promo: item,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

app.post('/api/admin/promo/:id/approve', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  data.promoCampaigns = Array.isArray(data.promoCampaigns) ? data.promoCampaigns : [];
  const promo = data.promoCampaigns.find((p) => p.id === req.params.id);
  if (!promo) return res.status(404).json({ error: 'Promotional campaign not found.' });
  if (promo.status === 'approved') {
    return res.status(409).json({ error: 'Already approved and sent.' });
  }

  const finalText = String((req.body && req.body.text) || promo.text || '').trim();
  if (!finalText) return res.status(400).json({ error: 'Promotional message cannot be empty.' });

  const adminUser =
    data.users.find((u) => String(u.email || '').toLowerCase() === ADMIN_EMAIL.toLowerCase()) ||
    data.users[0];
  const nowIso = new Date().toISOString();

  // 1) Publish promotional post to FEED
  const postId = `post-promo-${Date.now()}`;
  data.posts.unshift({
    id: postId,
    authorId: adminUser ? adminUser.id : 'promo-bot',
    authorName: 'BANGLA BOOK Promo (Approved)',
    authorUsername: '@promo_admin',
    authorColor: '#DA291C',
    authorAvatar: (adminUser && adminUser.avatar) || '',
    content: `📣 ${promo.title}\n\n${finalText}`,
    media: [],
    likes: 0,
    dislikes: 0,
    likedBy: [],
    dislikedBy: [],
    shares: 0,
    sharedBy: [],
    comments: [],
    approvalStatus: 'approved',
    isPromoPost: true,
    createdAt: nowIso,
    approvedAt: nowIso,
  });

  // 2) Send Notification Bell alert to ALL active users
  let sentCount = 0;
  const senderObj = {
    id: adminUser ? adminUser.id : 'promo-bot',
    name: 'BANGLA BOOK Promo',
    color: '#DA291C',
    avatar: (adminUser && adminUser.avatar) || '',
  };
  for (const u of data.users || []) {
    if (u.status === 'blocked') continue;
    addNotification(data, {
      toUserId: u.id,
      fromUser: senderObj,
      type: 'chat_invite',
      message: `📣 ${promo.title}: ${finalText.slice(0, 120)}${finalText.length > 120 ? '...' : ''}`,
    });
    sentCount += 1;
  }

  promo.text = finalText;
  promo.status = 'approved';
  promo.approvedAt = nowIso;
  promo.publishedPostId = postId;
  promo.sentCount = sentCount;
  data.updatedAt = nowIso;
  writeData(data);

  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    sentCount,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

app.post('/api/admin/promo/:id/reject', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  data.promoCampaigns = Array.isArray(data.promoCampaigns) ? data.promoCampaigns : [];
  const promo = data.promoCampaigns.find((p) => p.id === req.params.id);
  if (!promo) return res.status(404).json({ error: 'Promotional campaign not found.' });
  promo.status = 'rejected';
  promo.rejectedAt = new Date().toISOString();
  writeData(data);
  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

app.post('/api/admin/anwar-schedule/config', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  const body = req.body || {};
  data.anwarSchedulerConfig = {
    ...(data.anwarSchedulerConfig || {}),
    enabled: Boolean(body.enabled),
    intervalMinutes: Math.min(Math.max(15, Number(body.intervalMinutes) || 60), 1440),
    startHour: Math.min(Math.max(0, Number(body.startHour) || 0), 23),
    endHour: Math.min(Math.max(0, Number(body.endHour ?? 23)), 23),
    loopQueue: Boolean(body.loopQueue),
  };
  data.updatedAt = new Date().toISOString();
  writeData(data);
  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

app.post('/api/admin/anwar-schedule', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  const text = String((req.body && req.body.text) || '').trim();
  const type = req.body && req.body.type === 'post' ? 'post' : 'sms';
  const rawAt = String((req.body && req.body.scheduledAt) || '').trim();
  if (!text) return res.status(400).json({ error: 'Message text is required.' });

  let scheduledAt = '';
  if (rawAt) {
    const dt = new Date(rawAt);
    if (!Number.isNaN(dt.getTime())) scheduledAt = dt.toISOString();
  }

  data.anwarSchedule = Array.isArray(data.anwarSchedule) ? data.anwarSchedule : [];
  const item = {
    id: `anwar-sch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    text,
    type,
    scheduledAt,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };
  data.anwarSchedule.unshift(item);
  data.updatedAt = new Date().toISOString();
  writeData(data);

  const activeUser = getActiveUser(req, data);
  res.status(201).json({
    success: true,
    item,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

app.post('/api/admin/anwar-schedule/:id/post-now', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  data.anwarSchedule = Array.isArray(data.anwarSchedule) ? data.anwarSchedule : [];
  const item = data.anwarSchedule.find((x) => x.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Scheduled message not found.' });

  const post = publishAnwarAiEntry(data, {
    text: item.text,
    type: item.type || 'sms',
    scheduleItem: item,
    trigger: 'admin-post-now',
  });
  writeData(data);

  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    post,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

app.delete('/api/admin/anwar-schedule/:id', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  data.anwarSchedule = (data.anwarSchedule || []).filter((x) => x.id !== req.params.id);
  writeData(data);
  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

// =====================================================================
// NOTIFICATIONS: Friendship Accept & Chat Invite (Facebook-style Bell)
// =====================================================================
function addNotification(data, { toUserId, fromUser, type = 'general', message = '' }) {
  if (!toUserId || !fromUser || toUserId === fromUser.id) return null;
  data.notifications = Array.isArray(data.notifications) ? data.notifications : [];
  const notif = {
    id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    toUserId,
    fromUserId: fromUser.id,
    fromName: fromUser.name || 'User',
    fromColor: fromUser.color || '#006A4E',
    fromAvatar: fromUser.avatar || '',
    type, // 'friend_accept' | 'chat_invite'
    message,
    read: false,
    createdAt: new Date().toISOString(),
  };
  data.notifications.unshift(notif);
  if (data.notifications.length > 300) data.notifications = data.notifications.slice(0, 300);
  return notif;
}

app.post('/api/notifications/invite-chat/:peerId', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  const peer = data.users.find((u) => u.id === req.params.peerId);
  if (!peer) return res.status(404).json({ error: 'User not found.' });
  if (peer.id === activeUser.id) return res.status(400).json({ error: 'Cannot invite yourself.' });

  const notif = addNotification(data, {
    toUserId: peer.id,
    fromUser: activeUser,
    type: 'chat_invite',
    message: `${activeUser.name} invited you to chat in Messenger!`,
  });
  writeData(data, activeUser.id);
  res.status(201).json({ success: true, notification: notif, data: buildClientPayload(data, activeUser) });
});

app.post('/api/notifications/read', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  data.notifications = Array.isArray(data.notifications) ? data.notifications : [];
  const targetId = req.body && req.body.id ? String(req.body.id) : '';
  for (const n of data.notifications) {
    if (n.toUserId === activeUser.id && (!targetId || n.id === targetId)) {
      n.read = true;
    }
  }
  writeData(data, activeUser.id);
  res.json({ success: true, data: buildClientPayload(data, activeUser) });
});

// POWER Page Posts — OPEN TO ALL USERS & ADMIN (Job updates, Text, Link/URL, Photo/Video/Audio/File)
app.post('/api/admin/power-posts', upload.array('files', 10), (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  if (!checkUserCanAct(activeUser, res)) return;

  const adminTokenHdr = String(req.headers['x-admin-token'] || '').trim();
  const expectedAdmin = createPersistentAdminToken();
  const isAdmin =
    Boolean(adminTokenHdr) &&
    (activeAdminTokens.has(adminTokenHdr) ||
      (adminTokenHdr.length === expectedAdmin.length &&
        crypto.timingSafeEqual(Buffer.from(adminTokenHdr), Buffer.from(expectedAdmin))));

  data.powerPosts = Array.isArray(data.powerPosts) ? data.powerPosts : [];
  const text = String((req.body && req.body.text) || '').trim();
  const link = String((req.body && req.body.link) || '').trim();
  const files = req.files || [];
  if (!text && !link && files.length === 0) {
    return res.status(400).json({ error: 'Please add text, a link/URL, or attach a pic/video/audio/file.' });
  }
  if ((text || link) && !enforceAiModeration(data, activeUser, `${text} ${link}`, 'power-post', null, res)) return;

  const media = files.map((f, idx) => {
    const mime = f.mimetype || '';
    let kind = 'file';
    if (mime.startsWith('image/')) kind = 'image';
    else if (mime.startsWith('video/')) kind = 'video';
    else if (mime.startsWith('audio/')) kind = 'audio';
    return {
      id: `media-pwr-${Date.now()}-${idx}`,
      filename: f.filename,
      originalName: f.originalname,
      mimeType: mime,
      size: f.size,
      url: buildPersistentMediaUrl(f),
      kind,
      category: kind,
    };
  });

  const safeLink = link && !/^https?:\/\//i.test(link) ? `https://${link}` : link;
  const nowIso = new Date().toISOString();
  const authorDisplay = isAdmin ? 'Admin (POWER)' : activeUser.name;
  const post = {
    id: `pwr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    authorId: activeUser.id,
    authorName: authorDisplay,
    isAdminPost: isAdmin,
    text,
    link: safeLink,
    media,
    createdAt: nowIso,
  };
  data.powerPosts.unshift(post);

  // Also publish directly to FEED so all users see job posts in both POWER and FEED!
  const feedContent = [text, safeLink].filter(Boolean).join('\n\n') || '⚡ Job / POWER Update';
  data.posts.unshift({
    id: `post-pwr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    authorId: activeUser.id,
    authorName: authorDisplay,
    authorUsername: isAdmin ? '@admin' : activeUser.username,
    authorColor: isAdmin ? '#006A4E' : activeUser.color || '#1D4ED8',
    authorAvatar: activeUser.avatar || '',
    content: feedContent,
    media,
    likes: [],
    dislikes: [],
    shares: 0,
    comments: [],
    personalOnly: false,
    approvalStatus: 'approved',
    isPowerPost: true,
    createdAt: nowIso,
    approvedAt: nowIso,
  });

  data.updatedAt = nowIso;
  writeData(data, activeUser.id);

  res.status(201).json({
    success: true,
    post,
    data: buildClientPayload(data, activeUser),
  });
});

// Edit POWER page post (author OR Admin — also updates mirrored FEED post!)
app.put('/api/admin/power-posts/:id', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  const target = (data.powerPosts || []).find((p) => p.id === req.params.id);
  if (!target) return res.status(404).json({ error: 'Post not found.' });

  const adminTokenHdr = String(req.headers['x-admin-token'] || '').trim();
  const expectedAdmin = createPersistentAdminToken();
  const isAdmin =
    Boolean(adminTokenHdr) &&
    (activeAdminTokens.has(adminTokenHdr) ||
      (adminTokenHdr.length === expectedAdmin.length &&
        crypto.timingSafeEqual(Buffer.from(adminTokenHdr), Buffer.from(expectedAdmin))));
  if (!isAdmin && target.authorId !== activeUser.id) {
    return res.status(403).json({ error: 'Only Admin or the post author can edit this post.' });
  }

  const newText = String((req.body && req.body.text) ?? target.text ?? '').trim();
  const newLink = String((req.body && req.body.link) ?? target.link ?? '').trim();
  const safeLink = newLink && !/^https?:\/\//i.test(newLink) ? `https://${newLink}` : newLink;
  if ((newText || safeLink) && !enforceAiModeration(data, activeUser, `${newText} ${safeLink}`, 'power-post-edit', null, res)) return;

  target.text = newText;
  target.link = safeLink;
  target.editedAt = new Date().toISOString();

  // Also update matching mirrored FEED post if found
  const mirrored = (data.posts || []).find(
    (p) => p.isPowerPost && p.authorId === target.authorId && p.createdAt === target.createdAt
  );
  if (mirrored) {
    mirrored.content = [newText, safeLink].filter(Boolean).join('\n\n') || mirrored.content;
    mirrored.editedAt = target.editedAt;
  }

  data.updatedAt = target.editedAt;
  writeData(data, activeUser.id);
  res.json({
    success: true,
    post: target,
    data: buildClientPayload(data, activeUser),
  });
});

app.delete('/api/admin/power-posts/:id', (req, res) => {
  const data = readData();
  const activeUser = getActiveUser(req, data);
  const target = (data.powerPosts || []).find((p) => p.id === req.params.id);
  if (!target) return res.status(404).json({ error: 'Post not found.' });

  const adminTokenHdr = String(req.headers['x-admin-token'] || '').trim();
  const expectedAdmin = createPersistentAdminToken();
  const isAdmin =
    Boolean(adminTokenHdr) &&
    (activeAdminTokens.has(adminTokenHdr) ||
      (adminTokenHdr.length === expectedAdmin.length &&
        crypto.timingSafeEqual(Buffer.from(adminTokenHdr), Buffer.from(expectedAdmin))));
  if (!isAdmin && target.authorId !== activeUser.id) {
    return res.status(403).json({ error: 'Only Admin or the post author can delete this post.' });
  }

  data.powerPosts = (data.powerPosts || []).filter((p) => p.id !== req.params.id);
  data.updatedAt = new Date().toISOString();
  writeData(data, activeUser.id);
  res.json({
    success: true,
    data: buildClientPayload(data, activeUser),
  });
});

app.delete('/api/admin/users/:id', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const data = readData();
  const targetId = req.params.id;
  if (data.users.length <= 1) {
    return res.status(400).json({ error: 'Cannot remove the last remaining user account.' });
  }
  const exists = data.users.some((u) => u.id === targetId);
  if (!exists) {
    return res.status(404).json({ error: 'User not found.' });
  }

  data.users = data.users
    .filter((u) => u.id !== targetId)
    .map((u) => ({
      ...u,
      connections: (u.connections || []).filter((cid) => cid !== targetId),
    }));
  data.posts = data.posts.filter((p) => p.authorId !== targetId);

  writeData(data);
  const activeUser = getActiveUser(req, data);
  res.json({
    success: true,
    ...buildAdminOverview(data),
    data: buildClientPayload(data, activeUser),
  });
});

app.listen(PORT, () => {
  const { storageDir } = getMasterStoragePaths();
  console.log(`BANGLA BOOK is running at http://localhost:${PORT}`);
  console.log(`Master All-Users Storage Folder: ${storageDir}`);
  // Auto-load & auto-train all BANGLA BOOK rules and 21 Q&As on startup (zero manual action needed)
  try {
    const bootData = readData();
    const syncRes = aiKnowledge.syncCoreRulesToLearnedQa(bootData);
    if (syncRes.added > 0) writeData(bootData);
    const activeProviders = aiRouter
      .getConfiguredProviders()
      .filter((p) => p.configured)
      .map((p) => p.name);
    console.log(
      `[AI Auto-Start] READY | Providers: ${activeProviders.length ? activeProviders.join(', ') : 'built-in-rules'} | Rules Synced: +${syncRes.added} (Total Q&A: ${syncRes.total})`
    );
  } catch (err) {
    console.warn('[AI Auto-Start] Warning:', err.message);
  }
});
