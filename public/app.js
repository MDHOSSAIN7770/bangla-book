// BANGLA BOOK — Multi-User Frontend with Dual Google Drive Storage

let appData = null;
let appConfig = null;
let activeUserId = localStorage.getItem('bb_active_user_id') || 'user-me';
let authToken = localStorage.getItem('bb_auth_token') || '';
// Persistent session: defaults to logged in on first visit and stays logged in across all refreshes until explicit Logout
let isLoggedIn = localStorage.getItem('bb_session_logged_in') !== 'false';
if (localStorage.getItem('bb_session_logged_in') === null) {
  localStorage.setItem('bb_session_logged_in', 'true');
}
let currentPage = 'common';
let feedFilter = 'all';
let personalTab = 'posts';
let searchQuery = '';
let pendingFiles = [];
let openCommentsSet = new Set();
let shareTargetPostId = null;
let editTargetPostId = null;
let editRemovedMediaIds = [];
let adminToken = localStorage.getItem('bb_admin_token') || '';
let adminOverview = { users: [], posts: [], reviewQueue: [], paymentLedger: [], redemptionHistory: [], botQueue: [], botConfig: { enabled: true, intervalHours: 6 }, anwarSchedule: [], anwarSchedulerConfig: { enabled: true, intervalMinutes: 60, startHour: 0, endHour: 23, loopQueue: true, totalPosted: 0 }, promoCampaigns: [], botAutoReplyEnabled: true };
let adminActiveTab = 'users';
let activeMessengerPeerId = null;
let messengerPollTimer = null;

function handleAiBlockResponse(json) {
  if (json && json.blockedByAI) {
    isLoggedIn = false;
    authToken = '';
    localStorage.setItem('bb_session_logged_in', 'false');
    localStorage.removeItem('bb_auth_token');
    updateAuthUI();
    const errEl = document.getElementById('loginErrorMsg');
    if (errEl) errEl.textContent = json.error;
    showToast(json.error);
    return true;
  }
  return false;
}
let userPrefs = JSON.parse(localStorage.getItem('bb_prefs') || 'null') || {
  showDriveBadges: true,
  autoSyncDrive: true,
  defaultFilter: 'all',
};
feedFilter = userPrefs.defaultFilter || 'all';

const DRIVE_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbz6HHDxCwO8F_bNJZTbChnEWH7XFpsHiUxM0_Qt-9LENS9oBqgodk9PtstJzCPf4Viayw/exec';

const IS_FIREBASE_HOST = /\.web\.app$|\.firebaseapp\.com$/i.test(window.location.hostname || '');
const API_ORIGIN = IS_FIREBASE_HOST ? 'https://bangla-book.onrender.com' : '';
if (IS_FIREBASE_HOST) {
  // Render free backend is suspended; go straight to Google Drive with zero timeout delay!
  window.__renderIsDown = true;
}

let __driveFallbackPromise = null;
let __driveFallbackData = null;

async function loadDirectFromGoogleDrive(forceRefresh = false) {
  if (!forceRefresh && __driveFallbackData) return __driveFallbackData;
  if (__driveFallbackPromise) return __driveFallbackPromise;
  __driveFallbackPromise = (async () => {
    const sep = DRIVE_SCRIPT_URL.includes('?') ? '&' : '?';
    const res = await fetch(`${DRIVE_SCRIPT_URL}${forceRefresh ? `${sep}t=${Date.now()}` : ''}`, { redirect: 'follow' });
    if (!res.ok) throw new Error('Google Drive fetch failed');
    const raw = await res.json();
    if (raw && raw.users) __driveFallbackData = raw;
    try {
      const lite = {
        users: (raw.users || []).map((u) => ({ ...u, avatar: '', cover: '' })),
        messages: (raw.messages || []).slice(-100),
        notifications: (raw.notifications || []).slice(0, 60),
        posts: (raw.posts || []).slice(0, 30).map((p) => ({ ...p, media: (p.media || []).filter((m) => !String(m.url || '').startsWith('data:')) })),
        powerPosts: (raw.powerPosts || []).slice(0, 20),
        updatedAt: raw.updatedAt || new Date().toISOString(),
      };
      localStorage.setItem('bb_drive_cache_lite', JSON.stringify(lite));
    } catch (_) {}
    return __driveFallbackData;
  })();
  try {
    return await __driveFallbackPromise;
  } finally {
    __driveFallbackPromise = null;
  }
}

function buildClientPayloadFromDrive(raw, uid) {
  const users = Array.isArray(raw && raw.users) ? raw.users : [];
  const posts = Array.isArray(raw && raw.posts) ? raw.posts : [];
  const active = users.find((u) => u.id === uid) || users[0] || {
    id: 'guest',
    name: 'BANGLA BOOK Member',
    username: '@member',
    color: '#006A4E',
    powerWallet: { bdt: 0, usd: 0, points: 0 },
    connections: [],
  };
  const RETENTION_45D_MS = 45 * 24 * 60 * 60 * 1000;
  const nowMsRetention = Date.now();
  const visiblePosts = posts
    .filter((p) => {
      const isAdminOrPower =
        p.isPowerPost ||
        p.page === 'power' ||
        p.authorId === 'admin-master' ||
        /admin/i.test(String(p.authorName || '')) ||
        p.isAnwarAi;
      if (!isAdminOrPower && p.createdAt) {
        const ageMs = nowMsRetention - new Date(p.createdAt).getTime();
        if (ageMs >= RETENTION_45D_MS) return false;
      }
      return !p.personalOnly || p.authorId === active.id;
    })
    .map((p) => ({
      ...p,
      inFeed: !p.personalOnly,
      likedByMe: Array.isArray(p.likes) && p.likes.includes(active.id),
      dislikedByMe: Array.isArray(p.dislikes) && p.dislikes.includes(active.id),
    }));
  const network = users
    .filter((u) => u.id !== active.id)
    .map((u) => ({
      id: u.id,
      name: u.name,
      username: u.username,
      avatar: u.avatar || '',
      color: u.color || '#006A4E',
      role: u.headline || u.roleLevel || 'User',
      whatsapp: u.whatsapp || '',
      telegram: u.telegram || '',
      facebookHandle: u.facebookHandle || '',
      xHandle: u.xHandle || '',
      instagramHandle: u.instagramHandle || '',
      connected: Array.isArray(active.connections) && active.connections.includes(u.id),
      requestSent: Array.isArray(active.pendingSent) && active.pendingSent.includes(u.id),
      requestReceived: Array.isArray(active.pendingReceived) && active.pendingReceived.includes(u.id),
      lastSeenAt: u.lastSeenAt || u.lastLoginAt || u.addedAt || '',
      isOnline: Boolean(
        u.lastSeenAt &&
        !/(@banglabook\.com|@example\.com)$/i.test(String(u.email || '')) &&
        Date.now() - new Date(u.lastSeenAt).getTime() < 5 * 60 * 1000
      ),
    }));
  const isAdminUser = String(active.email || '').toLowerCase() === 'mrahaman27@gmail.com';
  // Global Logout-From-All-Devices Checker: if user logged out on another device, force logout here too!
  try {
    const curTok = localStorage.getItem('bb_auth_token') || '';
    const mVer = curTok.match(/-v(\d+)$/);
    const localVer = mVer ? Number(mVer[1]) : 0;
    const serverVer = Number(active.tokenVersion || 0);
    if (curTok && localStorage.getItem('bb_session_logged_in') === 'true' && serverVer > localVer) {
      isLoggedIn = false;
      authToken = '';
      localStorage.setItem('bb_session_logged_in', 'false');
      localStorage.removeItem('bb_auth_token');
      setTimeout(() => {
        if (typeof updateAuthUI === 'function') updateAuthUI();
        if (typeof showToast === 'function') showToast('Logged out from all devices.');
      }, 60);
    }
  } catch (_) {}
  const allGroups = Array.isArray(raw && raw.chatGroups) ? raw.chatGroups : [];
  const chatGroups = isAdminUser
    ? allGroups
    : allGroups.filter((g) => g && (g.createdBy === active.id || (Array.isArray(g.memberIds) && g.memberIds.includes(active.id))));
  return {
    profile: { ...active, dailyPostLimit: isAdminUser ? 999999 : 3, postsToday: 0, levelLabel: active.roleLevel || 'User' },
    users,
    posts: visiblePosts,
    network,
    chatGroups,
    powerPosts: Array.isArray(raw && raw.powerPosts) ? raw.powerPosts : [],
    marketingSubmissions: Array.isArray(raw && raw.marketingSubmissions) ? raw.marketingSubmissions : [],
    failedLogins: Array.isArray(raw && raw.failedLogins) ? raw.failedLogins : [],
    notifications: Array.isArray(raw && raw.notifications)
      ? raw.notifications.filter((n) => n.toUserId === active.id)
      : [],
    onlineUsers: [],
    unreadMessageCount: 0,
    unreadBySender: {},
    source: 'google-drive-direct',
  };
}

function makeJsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

let __driveSyncInFlight = false;
let __driveSyncPending = false;

function saveDirectToGoogleDrive(raw) {
  // CRITICAL SAFETY GUARD: Never overwrite Master Google Drive with a partial/stale subset!
  if (!raw || !Array.isArray(raw.users) || raw.users.length < 60) {
    console.warn('[DriveDirect] BLOCKED unsafe overwrite (users count too low:', raw && raw.users ? raw.users.length : 0, ')');
    return Promise.resolve(false);
  }
  raw.updatedAt = new Date().toISOString();
  __driveFallbackData = raw;
  // Optimistic instant UI: return immediately & sync to Google Drive in background!
  __driveSyncPending = true;
  if (!__driveSyncInFlight) {
    __driveSyncInFlight = true;
    (async () => {
      while (__driveSyncPending) {
        __driveSyncPending = false;
        try {
          const res = await fetch(DRIVE_SCRIPT_URL, {
            method: 'POST',
            redirect: 'follow',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(__driveFallbackData),
          });
          if (res.ok && typeof showToast === 'function') {
            showToast('Send ✓');
          }
        } catch (err) {
          console.warn('[DriveDirect] background POST warning:', err.message);
        }
      }
      __driveSyncInFlight = false;
    })();
  }
  return Promise.resolve(true);
}

function normMobile11Client(val) {
  const d = String(val || '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('01')) return d;
  if (d.length === 13 && d.startsWith('8801')) return d.slice(2);
  return '';
}

function fileToDataUrlClient(file) {
  return new Promise((resolve) => {
    // Auto-compress large images on client so ANY phone/camera photo uploads smoothly & fast!
    if (file && file.type && file.type.startsWith('image/') && file.size > 150 * 1024) {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          try {
            const maxDim = 900;
            let { width, height } = img;
            if (width > maxDim || height > maxDim) {
              const ratio = Math.min(maxDim / width, maxDim / height);
              width = Math.round(width * ratio);
              height = Math.round(height * ratio);
            }
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            canvas.getContext('2d').drawImage(img, 0, 0, width, height);
            resolve(canvas.toDataURL('image/jpeg', 0.72));
          } catch (_) {
            resolve(typeof reader.result === 'string' ? reader.result : '');
          }
        };
        img.onerror = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        img.src = typeof reader.result === 'string' ? reader.result : '';
      };
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}

async function handleDirectDriveWrite(url, options = {}) {
  const raw = await loadDirectFromGoogleDrive();
  if (!raw || !Array.isArray(raw.users)) {
    return makeJsonResponse({ error: 'Could not reach Google Drive database.' }, 503);
  }
  raw.posts = Array.isArray(raw.posts) ? raw.posts : [];
  raw.messages = Array.isArray(raw.messages) ? raw.messages : [];
  // Strict rule: do NOT preserve chat messages older than 90 days
  const chatCutoffMs = Date.now() - 90 * 24 * 60 * 60 * 1000;
  raw.messages = raw.messages.filter((m) => {
    if (!m || !m.createdAt) return true;
    const t = new Date(m.createdAt).getTime();
    return Number.isNaN(t) || t >= chatCutoffMs;
  });
  raw.powerPosts = Array.isArray(raw.powerPosts) ? raw.powerPosts : [];
  raw.withdrawRequests = Array.isArray(raw.withdrawRequests) ? raw.withdrawRequests : [];

  const bodyObj = (() => {
    try {
      if (options.body instanceof FormData) return { __formData: options.body };
      return options.body ? JSON.parse(options.body) : {};
    } catch (_) {
      return {};
    }
  })();

  const active = raw.users.find((u) => u.id === activeUserId) || raw.users[0];
  const nowIso = new Date().toISOString();

  // 1) Sign Up (POST /api/users/register)
  if (/^\/api\/users\/register/.test(url)) {
    const name = String(bodyObj.name || '').trim();
    const roleLevel = String(bodyObj.roleLevel || '').trim();
    const email = String(bodyObj.email || '').trim().toLowerCase();
    const whatsapp = String(bodyObj.whatsapp || '').trim();
    const password = String(bodyObj.password || '').trim();
    const mobile11 = normMobile11Client(whatsapp);
    const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    if (!name) return makeJsonResponse({ error: 'All fields are mandatory: Full Name is required.' }, 400);
    if (!roleLevel) return makeJsonResponse({ error: 'All fields are mandatory: Please select a Level.' }, 400);
    if (!mobile11) return makeJsonResponse({ error: 'All fields are mandatory: Enter a valid 11-digit WhatsApp / Mobile No.' }, 400);
    if (!emailValid) return makeJsonResponse({ error: 'All fields are mandatory: Enter a valid Email Address.' }, 400);
    // Anti-Fake / Anti-Robotic Email & Fake BD Mobile Validator
    const checkFakeEmail = (em) => {
      const [local, dom] = String(em || '').toLowerCase().split('@');
      if (!local || !dom) return 'Invalid email format.';
      const disposable = new Set([
        'mailinator.com','tempmail.com','temp-mail.org','10minutemail.com','guerrillamail.com',
        'yopmail.com','trashmail.com','sharklasers.com','getnada.com','fakeinbox.com',
        'maildrop.cc','dispostable.com','throwawaymail.com','mintemail.com','moakt.com',
        'emailondeck.com','example.com','test.com','fake.com','spam4.me','mailnesia.com',
        'tmpmail.org','tmpmail.net','mohmal.com','mailcatch.com','mytemp.email','grr.la',
      ]);
      if (disposable.has(dom) || /(tempmail|trashmail|fake|guerrilla|mailinator|yopmail|10min)/i.test(dom)) {
        return '🚫 Disposable / fake email domains are strictly blocked. Please use a real Gmail/Yahoo/Outlook email.';
      }
      if (local.length < 3 || /^\d+$/.test(local) || /(.)\1{4,}/.test(local) || /\d{8,}/.test(local)) {
        return '🚫 Robotic or fake email pattern detected. Please use your real email address.';
      }
      if (/^(test|fake|bot|spam|noreply|no-reply|asdf|qwerty|abc|xyz|demo|robot)\d*$/i.test(local)) {
        return '🚫 Robotic / test email addresses are strictly blocked.';
      }
      return '';
    };
    const checkFakeMobile = (m11) => {
      if (!/^01[3-9]\d{8}$/.test(m11)) {
        return '🚫 Invalid Bangladesh mobile prefix. Use a real 11-digit BD number (013–019).';
      }
      const tail = m11.slice(3);
      if (/^(\d)\1{7}$/.test(tail) || /01234567|12345678|23456789|87654321|98765432|000000|111111|999999/.test(m11)) {
        return '🚫 Fake / repeated / sequential mobile number detected. Please enter your real WhatsApp / Mobile No.';
      }
      return '';
    };
    const fakeEmailErr = checkFakeEmail(email);
    if (fakeEmailErr) return makeJsonResponse({ error: fakeEmailErr }, 400);
    const fakeMobErr = checkFakeMobile(mobile11);
    if (fakeMobErr) return makeJsonResponse({ error: fakeMobErr }, 400);
    if (password.length < 4) return makeJsonResponse({ error: 'All fields are mandatory: Password must be at least 4 characters.' }, 400);
    const normEmailCanon = (em) => {
      const clean = String(em || '').trim().toLowerCase();
      const parts = clean.split('@');
      if (parts.length === 2 && (parts[1] === 'gmail.com' || parts[1] === 'googlemail.com')) {
        return `${parts[0].replace(/\./g, '').split('+')[0]}@gmail.com`;
      }
      return clean;
    };
    const emailCanon = normEmailCanon(email);
    const blk = raw.blockedRegistry || { emails: [], mobiles: [] };
    const blkEmails = new Set((blk.emails || []).map(normEmailCanon));
    const blkMobiles = new Set((blk.mobiles || []).map(normMobile11Client));
    const isRestrictedMatch =
      blkEmails.has(emailCanon) ||
      blkMobiles.has(mobile11) ||
      raw.users.some((u) => {
        const st = String(u.status || '').toLowerCase();
        if (!['restricted', 'blocked', 'banned'].includes(st)) return false;
        return (emailCanon && normEmailCanon(u.email) === emailCanon) || (mobile11 && normMobile11Client(u.whatsapp) === mobile11);
      });
    if (isRestrictedMatch) {
      return makeJsonResponse({ error: '🚫 This Email or Mobile No is RESTRICTED / BLOCKED by Admin. You cannot open a new account.' }, 403);
    }
    if (emailCanon && raw.users.some((u) => normEmailCanon(u.email) === emailCanon)) {
      return makeJsonResponse({ error: 'ONE EMAIL = ONE ACCOUNT: This Email is already registered. Please login.' }, 409);
    }
    if (mobile11 && raw.users.some((u) => normMobile11Client(u.whatsapp) === mobile11)) {
      return makeJsonResponse({ error: 'ONE MOBILE = ONE ACCOUNT: This Mobile No is already registered. Please login.' }, 409);
    }
    const newUser = {
      id: `user-${Date.now()}`,
      name,
      username: `@${name.toLowerCase().replace(/[^a-z0-9_]/g, '') || 'user'}`,
      email,
      whatsapp,
      passwordPlain: String(bodyObj.password || ''),
      status: 'active',
      roleLevel: bodyObj.roleLevel || 'User',
      level: bodyObj.roleLevel || 'User',
      addedByUserId: bodyObj.refUserId || '',
      addedAt: nowIso,
      powerWallet: { bdt: 0, usd: 0, points: 0, lastApprovedAt: '', note: '' },
      headline: `${bodyObj.roleLevel || 'User'} on BANGLA BOOK`,
      bio: `${bodyObj.roleLevel || 'User'} member of BANGLA BOOK.`,
      location: 'Bangladesh',
      joined: new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
      avatar: '',
      cover: '',
      color: raw.users.length % 2 === 0 ? '#006A4E' : '#DA291C',
      connections: raw.users[0] ? [raw.users[0].id] : [],
    };
    raw.users.unshift(newUser);
    // Automatically notify Admin whenever a new user joins
    raw.notifications = Array.isArray(raw.notifications) ? raw.notifications : [];
    const adminUser = raw.users.find(
      (u) => String(u.email || '').toLowerCase() === 'mrahaman27@gmail.com' || u.id === 'admin-master'
    );
    raw.notifications.unshift({
      id: `notif-join-${Date.now()}`,
      toUserId: adminUser ? adminUser.id : 'admin-master',
      fromUserId: newUser.id,
      fromUserName: newUser.name,
      fromUserColor: newUser.color || '#006A4E',
      type: 'new_user_join',
      message: `🆕 New user joined: ${newUser.name} (${newUser.roleLevel}) | Mobile: ${whatsapp} | Email: ${email}`,
      read: false,
      createdAt: nowIso,
    });
    await saveDirectToGoogleDrive(raw);
    // Notify Admin (mrahaman27@gmail.com) for approval — user gets Thanks email AFTER Admin approves!
    try {
      const emailEndpoint = 'https://script.google.com/macros/s/AKfycbwYnAPvVfjDWjZ6iBxR7LlfWxsRh8PR-PNty487_X483n6SiEyM9lwBXuOSGAN3cpDLhQ/exec';
      const userPayload = {
        name: newUser.name,
        roleLevel: newUser.roleLevel,
        whatsapp: newUser.whatsapp,
        email: newUser.email,
        addedAt: newUser.addedAt,
      };
      fetch(emailEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'notify_new_user_email',
          to: 'mrahaman27@gmail.com',
          user: userPayload,
        }),
      }).catch(() => {});
    } catch (_) {}
    return makeJsonResponse({ user: newUser, authToken: `drive-${newUser.id}`, data: buildClientPayloadFromDrive(raw, newUser.id) }, 201);
  }

  // 2) Login (POST /api/auth/login) — protected by Brute-Force Rate Limiter & Lockout
  if (/^\/api\/auth\/login/.test(url)) {
    const lockUntil = Number(localStorage.getItem('bb_login_lock_until') || 0);
    if (lockUntil && Date.now() < lockUntil) {
      const waitSec = Math.ceil((lockUntil - Date.now()) / 1000);
      return makeJsonResponse({ error: `🔒 Too many failed attempts. Security lock active (${waitSec}s left).` }, 429);
    }
    const idRaw = String(bodyObj.identifier || bodyObj.email || '').trim();
    const pwd = String(bodyObj.password || '');
    const isEmail = idRaw.includes('@');
    const mob = normMobile11Client(idRaw);
    const isAdminCred = isEmail && idRaw.toLowerCase() === 'mrahaman27@gmail.com';
    const bumpBruteLock = () => {
      try {
        const key = 'bb_login_fail_count';
        const cnt = Number(localStorage.getItem(key) || 0) + 1;
        if (cnt >= 5) {
          localStorage.setItem('bb_login_lock_until', String(Date.now() + 2 * 60 * 1000));
          localStorage.setItem(key, '0');
        } else {
          localStorage.setItem(key, String(cnt));
        }
      } catch (_) {}
    };
    const recordFailedLogin = (reasonText) => {
      bumpBruteLock();
      try {
        if (!idRaw) return;
        raw.failedLogins = Array.isArray(raw.failedLogins) ? raw.failedLogins : [];
        const entry = {
          id: `flogin-${Date.now()}-${Math.floor(Math.random() * 1e3)}`,
          identifier: idRaw,
          isEmail,
          mobile: mob || '',
          reason: reasonText,
          createdAt: nowIso,
          device: (navigator && navigator.userAgent ? navigator.userAgent.slice(0, 90) : 'Web'),
        };
        raw.failedLogins.unshift(entry);
        if (raw.failedLogins.length > 150) raw.failedLogins = raw.failedLogins.slice(0, 150);
        const adminTargetId = (raw.users.find((u) => String(u.email || '').toLowerCase() === 'mrahaman27@gmail.com') || {}).id || 'admin-master';
        raw.notifications = Array.isArray(raw.notifications) ? raw.notifications : [];
        raw.notifications.unshift({
          id: `notif-fl-${Date.now()}`,
          toUserId: adminTargetId,
          fromUserId: 'system-tracer',
          fromUserName: 'Login Tracer',
          fromUserColor: '#DC2626',
          type: 'ai_approval_needed',
          message: `⚠️ Failed Login Attempt: "${idRaw}" — ${reasonText}. Open Admin Panel → Registration Data to contact.`,
          read: false,
          createdAt: nowIso,
        });
        saveDirectToGoogleDrive(raw).catch(() => {});
        fetch('https://script.google.com/macros/s/AKfycbwYnAPvVfjDWjZ6iBxR7LlfWxsRh8PR-PNty487_X483n6SiEyM9lwBXuOSGAN3cpDLhQ/exec', {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'notify_new_user_email',
            to: 'mrahaman27@gmail.com',
            user: {
              name: `[FAILED LOGIN TRACE] ${idRaw}`,
              roleLevel: `Reason: ${reasonText}`,
              whatsapp: mob || 'N/A',
              email: isEmail ? idRaw : `Not email (entered: ${idRaw})`,
              addedAt: nowIso,
            },
          }),
        }).catch(() => {});
      } catch (_) {}
    };
    if (isAdminCred && pwd !== 'Z@rajshahi4512') {
      recordFailedLogin('Wrong admin password');
      return makeJsonResponse({ error: 'Incorrect admin password. Please try again.' }, 401);
    }
    const user = isEmail
      ? raw.users.find((u) => String(u.email || '').toLowerCase() === idRaw.toLowerCase())
      : mob
      ? raw.users.find((u) => normMobile11Client(u.whatsapp) === mob)
      : null;
    if (!user) {
      recordFailedLogin('Unregistered / Not Found');
      return makeJsonResponse({ error: 'আপনার অ্যাকাউন্ট এখনো রেজিস্টার করা নেই। অনুগ্রহ করে এখনই রেজিস্টার করুন (REGISTER NOW)!' }, 404);
    }
    if (!isAdminCred && (user.status === 'banned' || user.status === 'blocked')) {
      recordFailedLogin(`Account ${user.status.toUpperCase()}`);
      return makeJsonResponse({ error: `Account is ${user.status.toUpperCase()} by Admin.` }, 403);
    }
      user.lastSeenAt = nowIso;
      user.lastLoginAt = nowIso;
      // Persist real user's login & Last Seen timestamp immediately to Google Drive (non-blocking)
      saveDirectToGoogleDrive(raw).catch(() => {});
      const curVer = Number(user.tokenVersion || 0);
    const verTok = isAdminCred ? `drive-admin-master-v${curVer}` : `drive-${user.id}-v${curVer}`;
    return makeJsonResponse({
      user,
      token: verTok,
      authToken: verTok,
      adminToken: isAdminCred ? verTok : '',
      warning: 'YOU ARE SO ACTIVE !!!',
      data: buildClientPayloadFromDrive(raw, user.id),
    });
  }

  // 2b) Global Logout from ALL Devices (POST /api/auth/logout)
  if (/^\/api\/auth\/logout/.test(url)) {
    if (active) {
      active.tokenVersion = Number(active.tokenVersion || 0) + 1;
      active.loggedOutAllAt = nowIso;
      // Clear online window immediately on logout so user shows Offline right away
      active.lastSeenAt = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      await saveDirectToGoogleDrive(raw);
    }
    return makeJsonResponse({ ok: true, loggedOutAllDevices: true });
  }

  // Track Last Seen automatically on every authenticated action in Direct Drive mode
  if (active && active.id) {
    active.lastSeenAt = nowIso;
  }
  const DAILY_LIMIT_MSG = 'YOUR LIMITE IS FINISHED FOR TODAY';
  const isDriveAdmin = String(active.email || '').toLowerCase() === 'mrahaman27@gmail.com';
  const todayBucket = new Date().toISOString().slice(0, 10);
  const checkDriveDailyLimit = (key, maxCount) => {
    if (isDriveAdmin) return true;
    active.dailyActionCounts = active.dailyActionCounts || {};
    const cur = (active.dailyActionCounts[todayBucket] && Number(active.dailyActionCounts[todayBucket][key] || 0)) || 0;
    return cur < maxCount;
  };
  const bumpDriveDailyLimit = (key) => {
    active.dailyActionCounts = active.dailyActionCounts || {};
    const prev = active.dailyActionCounts[todayBucket] || {};
    active.dailyActionCounts = { [todayBucket]: { ...prev, [key]: Number(prev[key] || 0) + 1 } };
  };

  // 3) Create Post (POST /api/posts)
  if (/^\/api\/posts(\?|$)/.test(url)) {
    if (!checkDriveDailyLimit('totalPosts', 3)) {
      return makeJsonResponse({ error: DAILY_LIMIT_MSG }, 429);
    }
    let content = '';
    let personalOnly = false;
    const media = [];
    const skippedFiles = [];
    const inferCategoryAndMime = (f) => {
      const t = String(f.type || '').toLowerCase();
      const n = String(f.name || '').toLowerCase();
      if (t.startsWith('image/') || /\.(jpe?g|png|gif|webp|bmp|heic|heif)$/i.test(n)) {
        return { category: 'image', mimeType: t.startsWith('image/') ? t : 'image/jpeg' };
      }
      if (t.startsWith('video/') || /\.(mp4|mov|webm|mkv|3gp|avi|m4v)$/i.test(n)) {
        return { category: 'video', mimeType: t.startsWith('video/') ? t : 'video/mp4' };
      }
      if (t.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|aac)$/i.test(n)) {
        return { category: 'audio', mimeType: t.startsWith('audio/') ? t : 'audio/mpeg' };
      }
      return { category: 'document', mimeType: t || 'application/octet-stream' };
    };
    if (bodyObj.__formData) {
      const fd = bodyObj.__formData;
      content = String(fd.get('content') || '').trim();
      personalOnly = fd.get('personalOnly') === 'true' || fd.get('personalOnly') === '1';
      const files = fd.getAll('files').filter((f) => f && typeof f === 'object' && f.size > 0);
      for (let i = 0; i < Math.min(files.length, 6); i++) {
        const f = files[i];
        const info = inferCategoryAndMime(f);
        // Images are always auto-compressed client-side first (accept up to 50 MB raw camera photo!).
        // Videos / audio / docs accept up to 10 MB directly.
        const maxBytes = info.category === 'image' ? 50 * 1024 * 1024 : 10 * 1024 * 1024;
        if (f.size > maxBytes) {
          const mb = (f.size / (1024 * 1024)).toFixed(1);
          const limitMb = info.category === 'image' ? 50 : 10;
          skippedFiles.push(`${f.name || 'File'} (${mb} MB > max ${limitMb} MB)`);
          continue;
        }
        const dataUrl = await fileToDataUrlClient(f);
        if (dataUrl) {
          media.push({
            id: `media-${Date.now()}-${i}`,
            originalName: f.name || `file-${i}`,
            category: info.category,
            mimeType: info.category === 'image' ? 'image/jpeg' : info.mimeType,
            url: dataUrl,
          });
        } else {
          skippedFiles.push(`${f.name || 'File'} (ফাইলটি পড়া যায়নি / unreadable)`);
        }
      }
    } else {
      content = String(bodyObj.content || '').trim();
      personalOnly = Boolean(bodyObj.personalOnly);
    }
    if (!content && !media.length) {
      if (skippedFiles.length > 0) {
        return makeJsonResponse({
          error: `ফাইল আপলোড করা যায়নি: ${skippedFiles.join(', ')}.\n\nটিপস: বড় ভিডিও হলে (১০ MB-এর বেশি) ছোট করে আপলোড করুন অথবা YouTube / Facebook / Google Drive ভিডিও লিংক পোস্টে পেস্ট করুন!`,
        }, 400);
      }
      return makeJsonResponse({ error: 'অনুগ্রহ করে কিছু লিখুন অথবা একটি ছবি/ভিডিও যুক্ত করুন (Please write text or attach media).' }, 400);
    }
    // Count daily limit ONLY after the post is actually valid!
    bumpDriveDailyLimit('totalPosts');
    const newPost = {
      id: `post-${Date.now()}-${Math.round(Math.random() * 1e4)}`,
      authorId: active.id,
      authorName: active.name,
      authorUsername: active.username || '',
      authorAvatar: active.avatar || '',
      authorColor: active.color || '#006A4E',
      content,
      media,
      likes: [],
      dislikes: [],
      shares: 0,
      comments: [],
      createdAt: nowIso,
      personalOnly,
      approvalStatus: 'approved',
      savedToMasterDrive: true,
    };
    raw.posts.unshift(newPost);
    // Reward rule: +0.10 Point automatically whenever a user posts to FEED
    if (!personalOnly) {
      active.powerWallet = active.powerWallet || { bdt: 0, usd: 0, points: 0, lastApprovedAt: '', note: '' };
      active.powerWallet.points = Number(((Number(active.powerWallet.points || 0)) + 0.10).toFixed(2));
    }
    // Strict rule: notify Admin (bell + email) on EVERY Reel, Video Link, Picture, or Content Post
    const hasVideoFile = media.some((m) => m.category === 'video');
    const hasImageFile = media.some((m) => m.category === 'image');
    const hasVideoLink = /(youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|facebook\.com\/.*(video|watch|reel)|fb\.watch|instagram\.com\/reel|\.(mp4|webm|mov|mkv)(\?|$))/i.test(content);
    const postTypeParts = [];
    if (hasVideoFile) postTypeParts.push('REEL / VIDEO');
    if (hasVideoLink) postTypeParts.push('VIDEO LINK');
    if (hasImageFile) postTypeParts.push('PICTURE');
    if (!postTypeParts.length || content) {
      if (!hasVideoLink || content.replace(/https?:\/\/\S+/g, '').trim()) postTypeParts.push('CONTENT');
    }
    const postTypeLabel = Array.from(new Set(postTypeParts)).join(' + ') || 'CONTENT';
    const postSnippet = (content || (media[0] && media[0].originalName) || 'Media Attachment').replace(/\s+/g, ' ').slice(0, 180);
    const adminNotifTarget = (raw.users.find((u) => String(u.email || '').toLowerCase() === 'mrahaman27@gmail.com') || {}).id || 'admin-master';
    raw.notifications = Array.isArray(raw.notifications) ? raw.notifications : [];
    raw.notifications.unshift({
      id: `notif-${Date.now()}-${Math.floor(Math.random() * 1e4)}`,
      toUserId: adminNotifTarget,
      fromUserId: active.id,
      fromUserName: active.name,
      type: 'admin_post_alert',
      postId: newPost.id,
      message: `📝 [${postTypeLabel}] by ${active.name} (${personalOnly ? 'OWN Page' : 'FEED'}): ${postSnippet}`,
      read: false,
      createdAt: nowIso,
    });
    await saveDirectToGoogleDrive(raw);
    try {
      const emailEndpoint = 'https://script.google.com/macros/s/AKfycbwYnAPvVfjDWjZ6iBxR7LlfWxsRh8PR-PNty487_X483n6SiEyM9lwBXuOSGAN3cpDLhQ/exec';
      fetch(emailEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'notify_new_user_email',
          to: 'mrahaman27@gmail.com',
          user: {
            name: `[${postTypeLabel}] ${active.name}`,
            roleLevel: `${active.roleLevel || active.level || 'User'} | ${personalOnly ? 'OWN Page' : 'FEED'}`,
            whatsapp: active.whatsapp || 'N/A',
            email: `${active.email || 'N/A'} | Post: ${postSnippet}`,
            addedAt: newPost.createdAt,
          },
        }),
      }).catch(() => {});
    } catch (_) {}
    return makeJsonResponse({ post: newPost, data: buildClientPayloadFromDrive(raw, active.id) }, 201);
  }

  // 4) Like / Dislike
  const likeMatch = url.match(/^\/api\/posts\/([^/?]+)\/(like|dislike)/);
  if (likeMatch) {
    const pid = decodeURIComponent(likeMatch[1]);
    const act = likeMatch[2];
    const post = raw.posts.find((p) => p.id === pid);
    if (!post) return makeJsonResponse({ error: 'Post not found' }, 404);
    post.likes = Array.isArray(post.likes) ? post.likes : [];
    post.dislikes = Array.isArray(post.dislikes) ? post.dislikes : [];
    if (post.likes.includes(active.id) || post.dislikes.includes(active.id)) {
      return makeJsonResponse({ error: 'Strict Rule: Like or Dislike allowed only ONCE per post.' }, 409);
    }
    if (act === 'like') {
      if (!checkDriveDailyLimit('like', 10)) {
        return makeJsonResponse({ error: DAILY_LIMIT_MSG }, 429);
      }
      bumpDriveDailyLimit('like');
      post.likes.push(active.id);
      if (post.authorId !== active.id) {
        active.powerWallet = active.powerWallet || { bdt: 0, usd: 0, points: 0 };
        active.powerWallet.points = Math.round((active.powerWallet.points || 0) + 10);
        raw.notifications = Array.isArray(raw.notifications) ? raw.notifications : [];
        raw.notifications.unshift({
          id: `notif-like-${Date.now()}`,
          toUserId: post.authorId,
          fromUserId: active.id,
          fromUserName: active.name,
          fromUserColor: active.color || '#006A4E',
          type: 'post_like',
          postId: post.id,
          message: `👍 ${active.name} liked your post!`,
          read: false,
          createdAt: nowIso,
        });
      }
    } else {
      post.dislikes.push(active.id);
    }
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({ post, data: buildClientPayloadFromDrive(raw, active.id) });
  }

  // 5) Comment
  const cmtMatch = url.match(/^\/api\/posts\/([^/?]+)\/comments/);
  if (cmtMatch) {
    const pid = decodeURIComponent(cmtMatch[1]);
    const post = raw.posts.find((p) => p.id === pid);
    if (!post) return makeJsonResponse({ error: 'Post not found' }, 404);
    const text = String(bodyObj.text || '').trim();
    if (!text) return makeJsonResponse({ error: 'Comment cannot be empty' }, 400);
    if (!checkDriveDailyLimit('comment', 10)) {
      return makeJsonResponse({ error: DAILY_LIMIT_MSG }, 429);
    }
    bumpDriveDailyLimit('comment');
    const comment = { id: `c-${Date.now()}`, authorId: active.id, authorName: active.name, text, createdAt: nowIso };
    post.comments = Array.isArray(post.comments) ? post.comments : [];
    post.comments.push(comment);
    if (post.authorId !== active.id) {
      active.powerWallet = active.powerWallet || { bdt: 0, usd: 0, points: 0 };
      active.powerWallet.points = Math.round((active.powerWallet.points || 0) + 10);
      raw.notifications = Array.isArray(raw.notifications) ? raw.notifications : [];
      raw.notifications.unshift({
        id: `notif-cmt-${Date.now()}`,
        toUserId: post.authorId,
        fromUserId: active.id,
        fromUserName: active.name,
        fromUserColor: active.color || '#006A4E',
        type: 'post_comment',
        postId: post.id,
        message: `💬 ${active.name} commented on your post: "${text.slice(0, 60)}${text.length > 60 ? '...' : ''}"`,
        read: false,
        createdAt: nowIso,
      });
    }
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({ comment, post, data: buildClientPayloadFromDrive(raw, active.id) }, 201);
  }

  // 6) Share (+10 Pts for others' content & optional repost to FEED)
  const shareMatch = url.match(/^\/api\/posts\/([^/?]+)\/share/);
  if (shareMatch) {
    const pid = decodeURIComponent(shareMatch[1]);
    const post = raw.posts.find((p) => p.id === pid);
    if (!post) return makeJsonResponse({ error: 'Post not found' }, 404);
    if (!checkDriveDailyLimit('share', 10)) {
      return makeJsonResponse({ error: DAILY_LIMIT_MSG }, 429);
    }
    bumpDriveDailyLimit('share');
    post.shares = Number(post.shares || 0) + 1;
    if (post.authorId !== active.id) {
      active.powerWallet = active.powerWallet || { bdt: 0, usd: 0, points: 0 };
      active.powerWallet.points = Math.round((active.powerWallet.points || 0) + 10);
      raw.notifications = Array.isArray(raw.notifications) ? raw.notifications : [];
      raw.notifications.unshift({
        id: `notif-share-${Date.now()}`,
        toUserId: post.authorId,
        fromUserId: active.id,
        fromUserName: active.name,
        fromUserColor: active.color || '#006A4E',
        type: 'post_share',
        postId: post.id,
        message: `🔁 ${active.name} shared your post!`,
        read: false,
        createdAt: nowIso,
      });
    }
    if (bodyObj.repostToFeed) {
      const note = String(bodyObj.note || '').trim();
      raw.posts.unshift({
        id: `post-${Date.now()}-${Math.round(Math.random() * 1e4)}`,
        authorId: active.id,
        authorName: active.name,
        authorUsername: active.username || '',
        authorAvatar: active.avatar || '',
        authorColor: '#DA291C',
        content: note ? `${note}\n\nShared from ${post.authorName}:\n"${post.content}"` : `Shared from ${post.authorName}:\n"${post.content}"`,
        media: post.media || [],
        likes: [],
        dislikes: [],
        shares: 0,
        comments: [],
        createdAt: nowIso,
        personalOnly: false,
        approvalStatus: 'approved',
        isSharedRepost: true,
        savedToMasterDrive: true,
      });
    }
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({ post, data: buildClientPayloadFromDrive(raw, active.id) });
  }

  // 7a) Chat Groups Create / Delete (POST /api/chat-groups, DELETE /api/chat-groups/:id)
  raw.chatGroups = Array.isArray(raw.chatGroups) ? raw.chatGroups : [];
  if (/^\/api\/chat-groups(\?|$)/.test(url) && options.method === 'POST') {
    const name = String(bodyObj.name || '').trim();
    const rawMembers = Array.isArray(bodyObj.memberIds) ? bodyObj.memberIds : [];
    const memberIds = Array.from(new Set([active.id, ...rawMembers.filter(Boolean)]));
    if (!name) return makeJsonResponse({ error: 'Please enter a group name.' }, 400);
    if (memberIds.length < 2) return makeJsonResponse({ error: 'Please select at least 1 other member.' }, 400);
    const group = {
      id: `grp-${Date.now()}-${Math.floor(Math.random() * 1e3)}`,
      name,
      createdBy: active.id,
      createdByName: active.name,
      memberIds,
      createdAt: nowIso,
    };
    raw.chatGroups.unshift(group);
    raw.notifications = Array.isArray(raw.notifications) ? raw.notifications : [];
    for (const mid of memberIds) {
      if (mid !== active.id) {
        raw.notifications.unshift({
          id: `notif-grp-${Date.now()}-${Math.floor(Math.random() * 1e4)}`,
          toUserId: mid,
          fromUserId: active.id,
          fromUserName: active.name,
          fromUserColor: '#006A4E',
          type: 'chat_group_added',
          message: `👥 ${active.name} added you to group "${name}"!`,
          read: false,
          createdAt: nowIso,
        });
      }
    }
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({ ok: true, group, data: buildClientPayloadFromDrive(raw, active.id) }, 201);
  }
  const grpDelMatch = url.match(/^\/api\/chat-groups\/([^/?]+)/);
  if (grpDelMatch && options.method === 'DELETE') {
    const gid = decodeURIComponent(grpDelMatch[1]);
    const idx = raw.chatGroups.findIndex((g) => g.id === gid);
    if (idx === -1) return makeJsonResponse({ error: 'Group not found' }, 404);
    const isAdminGrp = String(active.email || '').toLowerCase() === 'mrahaman27@gmail.com';
    if (raw.chatGroups[idx].createdBy !== active.id && !isAdminGrp) {
      return makeJsonResponse({ error: 'Only the group creator or Admin can delete this group.' }, 403);
    }
    raw.chatGroups.splice(idx, 1);
    raw.messages = raw.messages.filter((m) => m.toUserId !== gid);
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({ ok: true, data: buildClientPayloadFromDrive(raw, active.id) });
  }

  // 7b) Messenger Edit Sent Message (PUT /api/messages/:peerId/:msgId)
  const msgEditMatch = url.match(/^\/api\/messages\/([^/?]+)\/([^/?]+)/);
  if (msgEditMatch && options.method === 'PUT') {
    const peerId = decodeURIComponent(msgEditMatch[1]);
    const msgId = decodeURIComponent(msgEditMatch[2]);
    const msg = (raw.messages || []).find((m) => m.id === msgId);
    if (!msg) return makeJsonResponse({ error: 'Message not found' }, 404);
    const isDriveAdminMsg = String(active.email || '').toLowerCase() === 'mrahaman27@gmail.com';
    if (msg.fromUserId !== active.id && !isDriveAdminMsg) {
      return makeJsonResponse({ error: 'You can only edit your own messages.' }, 403);
    }
    const newText = String(bodyObj.text || '').trim();
    if (!newText) return makeJsonResponse({ error: 'Message cannot be empty.' }, 400);
    msg.text = newText;
    msg.editedAt = nowIso;
    const isGroupMsg = peerId.startsWith('grp-');
    const thread = isGroupMsg
      ? raw.messages.filter((m) => m.toUserId === peerId)
      : raw.messages.filter((m) => (m.fromUserId === active.id && m.toUserId === peerId) || (m.fromUserId === peerId && m.toUserId === active.id));
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({ ok: true, message: msg, messages: thread });
  }

  // 7c) Messenger Unsend / Delete Sent Message (DELETE /api/messages/:peerId/:msgId)
  if (msgEditMatch && options.method === 'DELETE') {
    const peerId = decodeURIComponent(msgEditMatch[1]);
    const msgId = decodeURIComponent(msgEditMatch[2]);
    const idx = (raw.messages || []).findIndex((m) => m.id === msgId);
    if (idx === -1) return makeJsonResponse({ error: 'Message not found' }, 404);
    const msg = raw.messages[idx];
    const isDriveAdminMsg = String(active.email || '').toLowerCase() === 'mrahaman27@gmail.com';
    if (msg.fromUserId !== active.id && !isDriveAdminMsg) {
      return makeJsonResponse({ error: 'You can only unsend your own messages.' }, 403);
    }
    raw.messages.splice(idx, 1);
    const thread = raw.messages.filter((m) => (m.fromUserId === active.id && m.toUserId === peerId) || (m.fromUserId === peerId && m.toUserId === active.id));
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({ ok: true, deletedId: msgId, messages: thread });
  }

  // 7d) Chat Invite Bell Notification (POST /api/notifications/invite-chat/:peerId)
  const inviteMatch = url.match(/^\/api\/notifications\/invite-chat\/([^/?]+)/);
  if (inviteMatch && options.method === 'POST') {
    const peerId = decodeURIComponent(inviteMatch[1]);
    raw.notifications = Array.isArray(raw.notifications) ? raw.notifications : [];
    raw.notifications.unshift({
      id: `notif-inv-${Date.now()}`,
      toUserId: peerId,
      fromUserId: active.id,
      fromUserName: active.name,
      fromUserColor: active.color || '#1D4ED8',
      type: 'chat_invite',
      message: `💬 ${active.name} invited you to chat in BANGLA BOOK Messenger!`,
      read: false,
      createdAt: nowIso,
    });
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({ ok: true, data: buildClientPayloadFromDrive(raw, active.id) });
  }

  // 7) Messenger Send (POST /api/messages/:peerId)
  const msgMatch = url.match(/^\/api\/messages\/([^/?]+)/);
  if (msgMatch) {
    const peerId = decodeURIComponent(msgMatch[1]);
    const isGroupSend = peerId.startsWith('grp-');
    if (isGroupSend) {
      const grp = (raw.chatGroups || []).find((g) => g.id === peerId);
      if (!grp) return makeJsonResponse({ error: 'Group not found' }, 404);
      const text = String(bodyObj.text || '').trim();
      const replyTo = bodyObj.replyTo && typeof bodyObj.replyTo === 'object' ? {
        id: String(bodyObj.replyTo.id || ''),
        senderName: String(bodyObj.replyTo.senderName || ''),
        text: String(bodyObj.replyTo.text || '').slice(0, 120),
      } : null;
      const msg = { id: `msg-${Date.now()}`, fromUserId: active.id, fromName: active.name, toUserId: grp.id, toName: grp.name, isGroup: true, text, ...(replyTo ? { replyTo } : {}), createdAt: nowIso, read: false };
      raw.messages.push(msg);
      raw.notifications = Array.isArray(raw.notifications) ? raw.notifications : [];
      for (const mid of grp.memberIds || []) {
        if (mid !== active.id) {
          raw.notifications.unshift({
            id: `notif-gmsg-${Date.now()}-${Math.floor(Math.random() * 1e4)}`,
            toUserId: mid,
            fromUserId: active.id,
            fromUserName: active.name,
            fromUserColor: '#006A4E',
            type: 'new_message',
            message: `👥 [${grp.name}] ${active.name}: "${text.slice(0, 60)}${text.length > 60 ? '...' : ''}"`,
            read: false,
            createdAt: nowIso,
          });
        }
      }
      const thread = raw.messages.filter((m) => m.toUserId === grp.id);
      await saveDirectToGoogleDrive(raw);
      return makeJsonResponse({ message: msg, messages: thread }, 201);
    }
    const peer = raw.users.find((u) => u.id === peerId);
    if (!peer) return makeJsonResponse({ error: 'User not found' }, 404);
    const text = String(bodyObj.text || '').trim();
    const replyTo = bodyObj.replyTo && typeof bodyObj.replyTo === 'object' ? {
      id: String(bodyObj.replyTo.id || ''),
      senderName: String(bodyObj.replyTo.senderName || ''),
      text: String(bodyObj.replyTo.text || '').slice(0, 120),
    } : null;
    const msg = { id: `msg-${Date.now()}`, fromUserId: active.id, fromName: active.name, toUserId: peer.id, toName: peer.name, text, ...(replyTo ? { replyTo } : {}), createdAt: nowIso, read: false };
    raw.messages.push(msg);
    // Notify recipient in Bell Notification (🔔) immediately when a message is sent
    raw.notifications = Array.isArray(raw.notifications) ? raw.notifications : [];
    raw.notifications.unshift({
      id: `notif-msg-${Date.now()}`,
      toUserId: peer.id,
      fromUserId: active.id,
      fromUserName: active.name,
      fromUserColor: active.color || '#006A4E',
      type: 'new_message',
      message: `💬 ${active.name} sent you a message: "${text.slice(0, 60)}${text.length > 60 ? '...' : ''}"`,
      read: false,
      createdAt: nowIso,
    });
    const thread = raw.messages.filter((m) => (m.fromUserId === active.id && m.toUserId === peerId) || (m.fromUserId === peerId && m.toUserId === active.id));
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({ message: msg, messages: thread }, 201);
  }

  // 8) Withdraw Request (POST /api/withdraw/request)
  if (/^\/api\/withdraw\/request/.test(url)) {
    const amountBdt = Number(bodyObj.amountBdt || 0);
    const bal = Number((active.powerWallet && active.powerWallet.bdt) || 0);
    if (amountBdt < 100) return makeJsonResponse({ error: 'Minimum withdrawal is 100 TK.' }, 400);
    if (amountBdt > bal) return makeJsonResponse({ error: `Insufficient balance (৳${bal.toFixed(2)}).` }, 400);
    active.powerWallet.bdt = Number((bal - amountBdt).toFixed(2));
    const reqItem = { id: `wd-${Date.now()}`, userId: active.id, userName: active.name, method: bodyObj.method, accountNumber: bodyObj.accountNumber, amountBdt, note: bodyObj.note || '', status: 'pending', createdAt: nowIso };
    raw.withdrawRequests.unshift(reqItem);
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({ ok: true, request: reqItem, requests: raw.withdrawRequests.filter((w) => w.userId === active.id), balanceBdt: active.powerWallet.bdt, data: buildClientPayloadFromDrive(raw, active.id) }, 201);
  }

  // 9) Edit / Delete Post (PUT/DELETE /api/posts/:id)
  const postEditDelMatch = url.match(/^\/api\/posts\/([^/?]+)(\?|$)/);
  if (postEditDelMatch && (options.method === 'PUT' || options.method === 'DELETE')) {
    const pid = decodeURIComponent(postEditDelMatch[1]);
    const idx = raw.posts.findIndex((p) => p.id === pid);
    if (idx === -1) return makeJsonResponse({ error: 'Post not found' }, 404);
    if (options.method === 'DELETE') {
      raw.posts.splice(idx, 1);
      await saveDirectToGoogleDrive(raw);
      return makeJsonResponse({ ok: true, data: buildClientPayloadFromDrive(raw, active.id) });
    }
    const newText = bodyObj.__formData ? String(bodyObj.__formData.get('content') || '') : String(bodyObj.content || '');
    if (newText.trim()) raw.posts[idx].content = newText.trim();
    raw.posts[idx].editedAt = nowIso;
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({ post: raw.posts[idx], data: buildClientPayloadFromDrive(raw, active.id) });
  }

  // 10) Add / Remove Friend (supports /api/network/toggle/:id, /api/network/:id/toggle, /api/network/:id/connect)
  // 10b) Decline Friend Request (POST /api/network/decline/:id)
  const frDeclineMatch = url.match(/^\/api\/network\/decline\/([^/?]+)/);
  if (frDeclineMatch) {
    const fid = decodeURIComponent(frDeclineMatch[1]);
    active.pendingReceived = (Array.isArray(active.pendingReceived) ? active.pendingReceived : []).filter((x) => x !== fid);
    const sender = (raw.users || []).find((u) => u.id === fid);
    if (sender) {
      sender.pendingSent = (Array.isArray(sender.pendingSent) ? sender.pendingSent : []).filter((x) => x !== active.id);
    }
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({ ok: true, data: buildClientPayloadFromDrive(raw, active.id) });
  }

  const friendMatch =
    url.match(/^\/api\/network\/(toggle|connect)\/([^/?]+)/) ||
    url.match(/^\/api\/network\/([^/?]+)\/(toggle|connect)/);
  if (friendMatch) {
    const fid = decodeURIComponent(
      friendMatch[1] === 'toggle' || friendMatch[1] === 'connect' ? friendMatch[2] : friendMatch[1]
    );
    const targetUser = (raw.users || []).find((u) => u.id === fid);
    active.connections = Array.isArray(active.connections) ? active.connections : [];
    active.pendingSent = Array.isArray(active.pendingSent) ? active.pendingSent : [];
    active.pendingReceived = Array.isArray(active.pendingReceived) ? active.pendingReceived : [];
    if (targetUser) {
      targetUser.connections = Array.isArray(targetUser.connections) ? targetUser.connections : [];
      targetUser.pendingSent = Array.isArray(targetUser.pendingSent) ? targetUser.pendingSent : [];
      targetUser.pendingReceived = Array.isArray(targetUser.pendingReceived) ? targetUser.pendingReceived : [];
    }
    raw.notifications = Array.isArray(raw.notifications) ? raw.notifications : [];

    // Case 1: Already mutual friends -> Unfriend mutually
    if (active.connections.includes(fid)) {
      active.connections = active.connections.filter((x) => x !== fid);
      if (targetUser) targetUser.connections = targetUser.connections.filter((x) => x !== active.id);
      await saveDirectToGoogleDrive(raw);
      return makeJsonResponse({ connected: false, status: 'none', data: buildClientPayloadFromDrive(raw, active.id) });
    }
    // Case 2: Incoming request waiting -> ACCEPT mutually (like Facebook!)
    if (active.pendingReceived.includes(fid)) {
      active.pendingReceived = active.pendingReceived.filter((x) => x !== fid);
      if (targetUser) {
        targetUser.pendingSent = targetUser.pendingSent.filter((x) => x !== active.id);
        if (!targetUser.connections.includes(active.id)) targetUser.connections.push(active.id);
      }
      if (!active.connections.includes(fid)) active.connections.push(fid);
      if (targetUser) {
        raw.notifications.unshift({
          id: `notif-facc-${Date.now()}`,
          toUserId: fid,
          fromUserId: active.id,
          fromUserName: active.name,
          fromUserColor: active.color || '#006A4E',
          type: 'friend_accept',
          message: `🎉 ${active.name} accepted your friend request! You are now friends.`,
          read: false,
          createdAt: nowIso,
        });
      }
      await saveDirectToGoogleDrive(raw);
      return makeJsonResponse({ connected: true, status: 'accepted', data: buildClientPayloadFromDrive(raw, active.id) });
    }
    // Case 3: Request already sent by you -> CANCEL request
    if (active.pendingSent.includes(fid)) {
      active.pendingSent = active.pendingSent.filter((x) => x !== fid);
      if (targetUser) targetUser.pendingReceived = targetUser.pendingReceived.filter((x) => x !== active.id);
      await saveDirectToGoogleDrive(raw);
      return makeJsonResponse({ connected: false, status: 'cancelled', data: buildClientPayloadFromDrive(raw, active.id) });
    }
    // Case 4: Send NEW Friend Request (requires other user to Accept!)
    if (!checkDriveDailyLimit('addFriend', 10)) {
      return makeJsonResponse({ error: DAILY_LIMIT_MSG }, 429);
    }
    bumpDriveDailyLimit('addFriend');
    active.pendingSent.push(fid);
    if (targetUser) {
      if (!targetUser.pendingReceived.includes(active.id)) targetUser.pendingReceived.push(active.id);
      raw.notifications.unshift({
        id: `notif-fr-${Date.now()}`,
        toUserId: fid,
        fromUserId: active.id,
        fromUserName: active.name,
        fromUserColor: active.color || '#006A4E',
        type: 'friend_request',
        message: `👤 ${active.name} sent you a friend request! Open Network to Accept or Decline.`,
        read: false,
        createdAt: nowIso,
      });
    }
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({ connected: false, status: 'requested', data: buildClientPayloadFromDrive(raw, active.id) });
  }

  // 11) POWER Page Post (POST /api/power/posts or /api/admin/power-posts)
  if (/^\/api\/(power|admin\/power-posts)(\/posts)?(\?|$)/.test(url)) {
    const text = bodyObj.__formData ? String(bodyObj.__formData.get('text') || '').trim() : String(bodyObj.text || '').trim();
    const link = bodyObj.__formData ? String(bodyObj.__formData.get('link') || '').trim() : String(bodyObj.link || '').trim();
    const pPost = { id: `power-${Date.now()}`, authorId: active.id, authorName: active.name, text, link, media: [], createdAt: nowIso };
    raw.powerPosts.unshift(pPost);
    raw.posts.unshift({ id: `post-pwr-${Date.now()}`, authorId: active.id, authorName: active.name, authorUsername: active.username || '', authorColor: '#006A4E', content: `${text}${link ? `\n${link}` : ''}`.trim(), media: [], likes: [], dislikes: [], shares: 0, comments: [], createdAt: nowIso, personalOnly: false, approvalStatus: 'approved', isPowerPost: true });
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({ ok: true, powerPost: pPost, data: buildClientPayloadFromDrive(raw, active.id) }, 201);
  }

  // 12) Admin Login (POST /api/admin/login)
  if (/^\/api\/admin\/login(\?|$)/.test(url)) {
    const email = String(bodyObj.email || '').trim().toLowerCase();
    const pwd = String(bodyObj.password || '');
    if (email !== 'mrahaman27@gmail.com' || pwd !== 'Z@rajshahi4512') {
      return makeJsonResponse({ error: 'Invalid admin email or password.' }, 401);
    }
    const today = new Date().toISOString().slice(0, 10);
    return makeJsonResponse({
      token: 'drive-admin-master',
      adminToken: 'drive-admin-master',
      users: raw.users || [],
      posts: raw.posts || [],
      dailyReport: {
        date: today,
        totalUsersToday: (raw.users || []).length,
        totalUsersAsOnToday: (raw.users || []).length,
        newUsersToday: (raw.users || []).filter((u) => String(u.addedAt || '').slice(0, 10) === today).length,
        newlyPostedToday: (raw.posts || []).filter((p) => String(p.createdAt || '').slice(0, 10) === today).length,
      },
      reviewQueue: raw.adminReviewQueue || [],
      paymentLedger: raw.paymentLedger || [],
      redemptionHistory: raw.redemptionHistory || [],
      botQueue: raw.botQueue || [],
      anwarSchedule: raw.anwarSchedule || [],
      promoCampaigns: raw.promoCampaigns || [],
      withdrawals: raw.withdrawRequests || [],
    });
  }

  // 13) Admin Approve Payment (POST /api/admin/payment-urls/approve)
  if (/^\/api\/admin\/payment-urls\/approve/.test(url)) {
    const user = raw.users.find((u) => u.id === bodyObj.userId);
    if (!user) return makeJsonResponse({ error: 'User not found.' }, 404);
    const totalBdt = Number(
      (
        Number(bodyObj.likes || 0) * 0.01 +
        Number(bodyObj.comments || 0) * 0.01 +
        Number(bodyObj.shares || 0) * 0.01 +
        Number(bodyObj.members || 0) * 5 +
        Number(bodyObj.reels || 0) * 10 +
        Number(bodyObj.contentPosts || 0) * 10 +
        Number(bodyObj.banglaContent || 0) * 3 +
        Number(bodyObj.pictures || 0) * 5 +
        Number(bodyObj.affiliateCommission || 0) * 1000 +
        Number(bodyObj.groupMaking || 0) * 250 +
        Number(bodyObj.courseComplete || 0) * 1000 +
        Number(bodyObj.trainingComplete || 0) * 1000 +
        Number(bodyObj.teachingContent || 0) * 350 +
        Number(bodyObj.engMedContent || 0) * 500
      ).toFixed(2)
    );
    user.powerWallet = user.powerWallet || { bdt: 0, usd: 0, points: 0 };
    user.powerWallet.bdt = Number(((user.powerWallet.bdt || 0) + totalBdt).toFixed(2));
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({ ok: true, totalBdt, users: raw.users, posts: raw.posts, data: buildClientPayloadFromDrive(raw, active.id) });
  }

  // 14) Admin Withdrawal Decision (POST /api/admin/withdrawals/:id/decision)
  const wdDecMatch = url.match(/^\/api\/admin\/withdrawals\/([^/?]+)\/decision/);
  if (wdDecMatch) {
    const wid = decodeURIComponent(wdDecMatch[1]);
    const item = (raw.withdrawRequests || []).find((w) => w.id === wid);
    if (!item) return makeJsonResponse({ error: 'Withdrawal not found.' }, 404);
    item.status = bodyObj.decision === 'paid' ? 'paid' : 'rejected';
    if (item.status === 'rejected') {
      const u = raw.users.find((x) => x.id === item.userId);
      if (u) {
        u.powerWallet = u.powerWallet || { bdt: 0, usd: 0, points: 0 };
        u.powerWallet.bdt = Number(((u.powerWallet.bdt || 0) + Number(item.amountBdt || 0)).toFixed(2));
      }
    }
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({ ok: true, withdrawals: raw.withdrawRequests || [] });
  }

  // 15) Admin User Actions (Edit / Save User Changes, Wallet BDT/Pts, Status Block/Ban/Active, Level, Delete)
  const admWalletMatch = url.match(/^\/api\/admin\/users\/([^/?]+)\/wallet/);
  if (admWalletMatch) {
    const uid = decodeURIComponent(admWalletMatch[1]);
    const u = raw.users.find((x) => x.id === uid);
    if (!u) return makeJsonResponse({ error: 'User not found.' }, 404);
    u.powerWallet = u.powerWallet || { bdt: 0, usd: 0, points: 0, lastApprovedAt: '', note: '' };
    const mode = String(bodyObj.mode || 'add').toLowerCase();
    const bdt = Number(bodyObj.bdt || 0);
    const usd = Number(bodyObj.usd || 0);
    const points = Number(bodyObj.points || 0);
    if (mode === 'set') {
      u.powerWallet.bdt = Math.max(0, Number(bdt.toFixed(2)));
      u.powerWallet.usd = Math.max(0, Number(usd.toFixed(2)));
      u.powerWallet.points = Math.max(0, Math.round(points));
    } else {
      u.powerWallet.bdt = Math.max(0, Number(((u.powerWallet.bdt || 0) + bdt).toFixed(2)));
      u.powerWallet.usd = Math.max(0, Number(((u.powerWallet.usd || 0) + usd).toFixed(2)));
      u.powerWallet.points = Math.max(0, Math.round((u.powerWallet.points || 0) + points));
    }
    u.powerWallet.lastApprovedAt = nowIso;
    u.powerWallet.note = String(bodyObj.note || `Updated by Admin (${mode})`).trim();
    // STRICT RULE: NEVER email a user directly without Admin approval first!
    // First send an approval request email to Admin (mrahaman27@gmail.com) and queue in emailApprovalQueue.
    if (bdt > 0 && u.email && String(u.email).includes('@')) {
      raw.emailApprovalQueue = Array.isArray(raw.emailApprovalQueue) ? raw.emailApprovalQueue : [];
      const draftId = `email-appr-${Date.now()}`;
      const subjectLine = `You received +৳${bdt.toFixed(2)} TK on BANGLA BOOK!`;
      raw.emailApprovalQueue.unshift({
        id: draftId,
        toUserEmail: u.email,
        toUserName: u.name,
        subject: subjectLine,
        note: `${u.powerWallet.note} | New Balance: ৳${u.powerWallet.bdt.toFixed(2)} BDT`,
        status: 'pending_admin_approval',
        createdAt: nowIso,
      });
      try {
        fetch('https://script.google.com/macros/s/AKfycbwYnAPvVfjDWjZ6iBxR7LlfWxsRh8PR-PNty487_X483n6SiEyM9lwBXuOSGAN3cpDLhQ/exec', {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'notify_new_user_email',
            to: 'mrahaman27@gmail.com',
            user: {
              name: `[APPROVAL REQUIRED BEFORE EMAILING USER] ${u.name} (${u.email})`,
              roleLevel: `Proposed Email: ${subjectLine} | ${u.powerWallet.note} | Reply/Approve in Admin Panel before sending to user.`,
              whatsapp: u.whatsapp || '',
              email: u.email,
              addedAt: nowIso,
            },
          }),
        }).catch(() => {});
      } catch (_) {}
    }
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({ ok: true, user: u, users: raw.users, data: buildClientPayloadFromDrive(raw, active.id) });
  }

  const admStatusMatch = url.match(/^\/api\/admin\/users\/([^/?]+)\/status/);
  if (admStatusMatch) {
    const uid = decodeURIComponent(admStatusMatch[1]);
    const u = raw.users.find((x) => x.id === uid);
    if (!u) return makeJsonResponse({ error: 'User not found.' }, 404);
    const prevStatus = String(u.status || '').toLowerCase();
    const nextStatus = String(bodyObj.status || 'active').toLowerCase();
    u.status = nextStatus;
    u.statusReason = String(bodyObj.reason || '').trim();
    // Maintain permanent blockedRegistry so restricted/blocked/banned people can NEVER open a new account
    raw.blockedRegistry = raw.blockedRegistry && typeof raw.blockedRegistry === 'object' ? raw.blockedRegistry : { emails: [], mobiles: [] };
    raw.blockedRegistry.emails = Array.isArray(raw.blockedRegistry.emails) ? raw.blockedRegistry.emails : [];
    raw.blockedRegistry.mobiles = Array.isArray(raw.blockedRegistry.mobiles) ? raw.blockedRegistry.mobiles : [];
    const uEm = String(u.email || '').trim().toLowerCase();
    const uMob = normMobile11Client(u.whatsapp);
    if (['restricted', 'blocked', 'banned'].includes(nextStatus)) {
      if (uEm && !raw.blockedRegistry.emails.includes(uEm)) raw.blockedRegistry.emails.push(uEm);
      if (uMob && !raw.blockedRegistry.mobiles.includes(uMob)) raw.blockedRegistry.mobiles.push(uMob);
    } else if (nextStatus === 'active') {
      if (uEm) raw.blockedRegistry.emails = raw.blockedRegistry.emails.filter((x) => x !== uEm);
      if (uMob) raw.blockedRegistry.mobiles = raw.blockedRegistry.mobiles.filter((x) => x !== uMob);
    }
    // STRICT RULE: Queue user email in emailApprovalQueue & email Admin FIRST for approval!
    if (nextStatus === 'active' && u.email && String(u.email).includes('@') && (prevStatus !== 'active' || bodyObj.sendThanksEmail)) {
      raw.emailApprovalQueue = Array.isArray(raw.emailApprovalQueue) ? raw.emailApprovalQueue : [];
      raw.emailApprovalQueue.unshift({
        id: `email-appr-${Date.now()}`,
        toUserEmail: u.email,
        toUserName: u.name,
        subject: `${u.name} — APPROVED & THANK YOU!`,
        note: `Account approved by Admin (mrahaman27@gmail.com)`,
        status: 'pending_admin_approval',
        createdAt: nowIso,
      });
      try {
        fetch('https://script.google.com/macros/s/AKfycbwYnAPvVfjDWjZ6iBxR7LlfWxsRh8PR-PNty487_X483n6SiEyM9lwBXuOSGAN3cpDLhQ/exec', {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'notify_new_user_email',
            to: 'mrahaman27@gmail.com',
            user: {
              name: `[APPROVAL REQUIRED BEFORE EMAILING USER] ${u.name} (${u.email})`,
              roleLevel: `Proposed Email: APPROVED & THANK YOU! | Confirm in Admin Panel before emailing user.`,
              whatsapp: u.whatsapp || '',
              email: u.email,
              addedAt: nowIso,
            },
          }),
        }).catch(() => {});
      } catch (_) {}
    }
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({ ok: true, user: u, users: raw.users, data: buildClientPayloadFromDrive(raw, active.id) });
  }

  const admLevelMatch = url.match(/^\/api\/admin\/users\/([^/?]+)\/level/);
  if (admLevelMatch) {
    const uid = decodeURIComponent(admLevelMatch[1]);
    const u = raw.users.find((x) => x.id === uid);
    if (!u) return makeJsonResponse({ error: 'User not found.' }, 404);
    const lvl = String(bodyObj.roleLevel || bodyObj.level || 'User').trim();
    u.roleLevel = lvl;
    u.level = lvl;
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({ ok: true, user: u, users: raw.users, data: buildClientPayloadFromDrive(raw, active.id) });
  }

  const admUserMatch = url.match(/^\/api\/admin\/users\/([^/?]+)(\?|$)/);
  if (admUserMatch) {
    const uid = decodeURIComponent(admUserMatch[1]);
    const idx = raw.users.findIndex((x) => x.id === uid);
    if (idx === -1) return makeJsonResponse({ error: 'User not found.' }, 404);
    const method = String(options.method || 'GET').toUpperCase();
    if (method === 'DELETE') {
      if (String(raw.users[idx].email || '').toLowerCase() === 'mrahaman27@gmail.com') {
        return makeJsonResponse({ error: 'Cannot delete Master Admin account.' }, 400);
      }
      raw.users.splice(idx, 1);
      await saveDirectToGoogleDrive(raw);
      return makeJsonResponse({ ok: true, users: raw.users, data: buildClientPayloadFromDrive(raw, active.id) });
    }
    if (method === 'PUT' || method === 'PATCH' || method === 'POST') {
      const u = raw.users[idx];
      if (bodyObj.name !== undefined && String(bodyObj.name).trim()) u.name = String(bodyObj.name).trim();
      if (bodyObj.username !== undefined && String(bodyObj.username).trim()) u.username = String(bodyObj.username).trim();
      if (bodyObj.email !== undefined) u.email = String(bodyObj.email).trim().toLowerCase();
      if (bodyObj.whatsapp !== undefined) u.whatsapp = String(bodyObj.whatsapp).trim();
      if (bodyObj.location !== undefined) u.location = String(bodyObj.location).trim();
      if (bodyObj.headline !== undefined) u.headline = String(bodyObj.headline).trim();
      if (bodyObj.bio !== undefined) u.bio = String(bodyObj.bio).trim();
      if (bodyObj.roleLevel !== undefined || bodyObj.level !== undefined) {
        const lvl = String(bodyObj.roleLevel || bodyObj.level || u.roleLevel || 'User').trim();
        u.roleLevel = lvl;
        u.level = lvl;
      }
      if (bodyObj.status !== undefined) u.status = String(bodyObj.status).toLowerCase();
      if (bodyObj.welcomeEmailSent !== undefined) u.welcomeEmailSent = Boolean(bodyObj.welcomeEmailSent);
      if (bodyObj.welcomeEmailSentAt !== undefined) u.welcomeEmailSentAt = String(bodyObj.welcomeEmailSentAt || '');
      if (bodyObj.password && String(bodyObj.password).trim()) {
        u.passwordPlain = String(bodyObj.password).trim();
      }
      await saveDirectToGoogleDrive(raw);
      return makeJsonResponse({ ok: true, user: u, users: raw.users, data: buildClientPayloadFromDrive(raw, active.id) });
    }
  }

  // 16b) Admin Edit / Delete Post (PUT/DELETE /api/admin/posts/:id)
  const admPostEditDelMatch = url.match(/^\/api\/admin\/posts\/([^/?]+)(\?|$)/);
  if (admPostEditDelMatch && (options.method === 'DELETE' || options.method === 'PUT')) {
    const pid = decodeURIComponent(admPostEditDelMatch[1]);
    raw.posts = Array.isArray(raw.posts) ? raw.posts : [];
    const idx = raw.posts.findIndex((p) => p.id === pid);
    if (idx === -1) return makeJsonResponse({ error: 'Post not found.' }, 404);
    if (options.method === 'DELETE') {
      raw.posts.splice(idx, 1);
      // Also remove from powerPosts & clean up related notifications so it is FULLY removed from the system!
      if (Array.isArray(raw.powerPosts)) {
        raw.powerPosts = raw.powerPosts.filter((pp) => pp && pp.id !== pid && `post-${pp.id}` !== pid);
      }
      if (Array.isArray(raw.notifications)) {
        raw.notifications = raw.notifications.filter((n) => !n || n.postId !== pid);
      }
      await saveDirectToGoogleDrive(raw);
      return makeJsonResponse({
        ok: true,
        deletedId: pid,
        users: raw.users,
        posts: raw.posts,
        data: buildClientPayloadFromDrive(raw, active.id),
      });
    }
    const newContent = String(bodyObj.content || '').trim();
    if (!newContent) return makeJsonResponse({ error: 'Post content cannot be empty.' }, 400);
    raw.posts[idx].content = newContent;
    raw.posts[idx].editedAt = nowIso;
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({
      ok: true,
      post: raw.posts[idx],
      users: raw.users,
      posts: raw.posts,
      data: buildClientPayloadFromDrive(raw, active.id),
    });
  }

  // 16) Admin Pay & Approve Post (POST /api/admin/posts/:id/pay)
  const admPayPostMatch = url.match(/^\/api\/admin\/posts\/([^/?]+)\/pay/);
  if (admPayPostMatch) {
    const pid = decodeURIComponent(admPayPostMatch[1]);
    const post = (raw.posts || []).find((p) => p.id === pid);
    if (!post) return makeJsonResponse({ error: 'Post not found.' }, 404);
    const amountBdt = Number(bodyObj.amountBdt || 0);
    if (!Number.isFinite(amountBdt) || amountBdt < 0) {
      return makeJsonResponse({ error: 'Enter a valid TK amount.' }, 400);
    }
    const existingPaid = Number(post.paidBdt || post.paidAmountBdt || 0);
    if (existingPaid > 0) {
      return makeJsonResponse({ error: `Already Paid & Approved (৳${existingPaid.toFixed(2)} BDT)!` }, 409);
    }
    const author = (raw.users || []).find((u) => u.id === post.authorId);
    if (author && amountBdt > 0) {
      author.powerWallet = author.powerWallet || { bdt: 0, usd: 0, points: 0, lastApprovedAt: '', note: '' };
      author.powerWallet.bdt = Number(((author.powerWallet.bdt || 0) + amountBdt).toFixed(2));
      author.powerWallet.lastApprovedAt = nowIso;
      author.powerWallet.note = `Approved post payment: +৳${amountBdt.toFixed(2)} BDT`;
    }
    post.approvalStatus = 'approved';
    const newPaidTotal = Number((existingPaid + amountBdt).toFixed(2));
    post.paidBdt = newPaidTotal;
    post.paidAmountBdt = newPaidTotal;
    post.paidAt = nowIso;
    raw.paymentLedger = Array.isArray(raw.paymentLedger) ? raw.paymentLedger : [];
    raw.paymentLedger.unshift({
      id: `pay-${Date.now()}`,
      postId: post.id,
      userId: post.authorId,
      userName: author ? author.name : (post.authorName || 'User'),
      amountBdt: Number(amountBdt.toFixed(2)),
      note: `Pay & Approve post (${post.id})`,
      createdAt: nowIso,
    });
    if (author && amountBdt > 0) {
      raw.notifications = Array.isArray(raw.notifications) ? raw.notifications : [];
      raw.notifications.unshift({
        id: `notif-pay-${Date.now()}`,
        toUserId: author.id,
        fromUserId: 'admin-master',
        fromUserName: 'Admin (BANGLA BOOK)',
        fromUserColor: '#DA291C',
        type: 'payment_approved',
        message: `💰 Admin approved your post & added +৳${amountBdt.toFixed(2)} BDT to your wallet!`,
        read: false,
        createdAt: nowIso,
      });
    }
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({
      ok: true,
      post,
      users: raw.users,
      posts: raw.posts,
      paymentLedger: raw.paymentLedger,
      data: buildClientPayloadFromDrive(raw, active.id),
    });
  }

  // 17) Admin Send Bell Notification to 1 user or ALL users (POST /api/admin/notify)
  if (/^\/api\/admin\/notify(\?|$)/.test(url)) {
    const targetUserId = String(bodyObj.userId || '').trim();
    const message = String(bodyObj.message || '').trim();
    if (!targetUserId || !message) {
      return makeJsonResponse({ error: 'Select a user and enter a message.' }, 400);
    }
    raw.notifications = Array.isArray(raw.notifications) ? raw.notifications : [];
    const recipients =
      targetUserId === 'ALL'
        ? (raw.users || [])
        : (raw.users || []).filter((u) => u.id === targetUserId);
    if (!recipients.length) {
      return makeJsonResponse({ error: 'Recipient user not found.' }, 404);
    }
    for (const r of recipients) {
      raw.notifications.unshift({
        id: `notif-adm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        toUserId: r.id,
        fromUserId: 'admin-master',
        fromUserName: 'Admin (BANGLA BOOK)',
        fromUserColor: '#DA291C',
        type: 'admin_notice',
        message: `🔔 ${message}`,
        read: false,
        createdAt: nowIso,
      });
    }
    await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({
      ok: true,
      sentCount: recipients.length,
      data: buildClientPayloadFromDrive(raw, active.id),
    });
  }

  // 18) Admin Bulk Auto-Register (POST /api/admin/users/bulk-register)
  if (/^\/api\/admin\/users\/bulk-register/.test(url)) {
    const entries = Array.isArray(bodyObj.entries) ? bodyObj.entries : [];
    let addedCount = 0;
    let skippedCount = 0;
    raw.users = Array.isArray(raw.users) ? raw.users : [];
    for (const entry of entries) {
      const email = String(entry.email || '').trim().toLowerCase();
      const wa = String(entry.whatsapp || '').trim();
      const mob11 = normMobile11Client(wa);
      const dupEmail = email && raw.users.some((u) => String(u.email || '').toLowerCase() === email);
      const dupMob = mob11 && raw.users.some((u) => normMobile11Client(u.whatsapp) === mob11);
      if (dupEmail || dupMob || (!email && !wa)) {
        skippedCount++;
        continue;
      }
      const name = String(entry.name || (email ? email.split('@')[0] : 'Member')).trim();
      const lvl = String(entry.roleLevel || 'User').trim();
      raw.users.unshift({
        id: `user-${Date.now()}-${addedCount}-${Math.floor(Math.random() * 1e3)}`,
        name,
        username: `@${name.toLowerCase().replace(/[^a-z0-9_]/g, '') || 'user'}`,
        email,
        whatsapp: wa,
        status: 'active',
        statusReason: '',
        roleLevel: lvl,
        level: lvl,
        addedByUserId: 'admin-master',
        addedAt: nowIso,
        welcomeEmailSent: false,
        powerWallet: { bdt: 0, usd: 0, points: 0, lastApprovedAt: '', note: '' },
        headline: `${lvl} on BANGLA BOOK`,
        bio: `${lvl} member of BANGLA BOOK.`,
        location: 'Bangladesh',
        joined: new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
        avatar: '',
        cover: '',
        color: addedCount % 2 === 0 ? '#006A4E' : '#DA291C',
        connections: ['admin-master'],
        privacy: { showEmail: false, showMobile: false },
      });
      addedCount++;
    }
    if (addedCount > 0) await saveDirectToGoogleDrive(raw);
    return makeJsonResponse({
      ok: true,
      addedCount,
      skippedCount,
      users: raw.users,
      data: buildClientPayloadFromDrive(raw, active.id),
    });
  }

  return null;
}

async function apiFetch(url, options = {}) {
  const baseHeaders = { 'x-user-id': activeUserId };
  if (authToken) baseHeaders['x-auth-token'] = authToken;
  const headers = Object.assign(baseHeaders, options.headers || {});
  const targetUrl = /^https?:\/\//i.test(url) ? url : `${API_ORIGIN}${url}`;

  const isFirebaseHost = Boolean(API_ORIGIN);
  const method = String((options && options.method) || 'GET').toUpperCase();

  // Direct Google Drive Read & Write (instant — skips suspended Render backend!)
  if (isFirebaseHost) {
    if (!window.__renderIsDown) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 1800);
        const res = await fetch(targetUrl, Object.assign({}, options, { headers, signal: controller.signal }));
        clearTimeout(timer);
        if (res.ok || (res.status >= 400 && res.status < 500)) return res;
        window.__renderIsDown = true;
      } catch (_) {
        window.__renderIsDown = true;
      }
    }
    if (method === 'GET') {
      if (/^\/api\/config/.test(url)) {
        return makeJsonResponse({ masterStorageDir: 'Google Drive (Direct Cloud Live)', driveConnected: true });
      }
      if (/^\/api\/presence\/ping/.test(url)) {
        return makeJsonResponse({ onlineUsers: [], unreadMessageCount: 0 });
      }
      if (/^\/api\/messages\/([^/?]+)/.test(url)) {
        const peerId = decodeURIComponent(url.match(/^\/api\/messages\/([^/?]+)/)[1]);
        const raw = await loadDirectFromGoogleDrive();
        const allMsgs = Array.isArray(raw && raw.messages) ? raw.messages : [];
        const thread = String(peerId || '').startsWith('grp-')
          ? allMsgs.filter((m) => m.toUserId === peerId)
          : allMsgs.filter((m) => (m.fromUserId === activeUserId && m.toUserId === peerId) || (m.fromUserId === peerId && m.toUserId === activeUserId));
        // Real read receipt: mark incoming messages from peer as Seen and save to Google Drive
        if (!String(peerId || '').startsWith('grp-')) {
          let markedSeen = false;
          const seenNow = new Date().toISOString();
          for (const m of thread) {
            if (m && m.fromUserId === peerId && m.toUserId === activeUserId && !m.read) {
              m.read = true;
              m.readAt = seenNow;
              markedSeen = true;
            }
          }
          if (markedSeen && raw) {
            saveDirectToGoogleDrive(raw).catch(() => {});
          }
        }
        return makeJsonResponse({ messages: thread, source: 'google-drive-direct' });
      }
      if (/^\/api\/data/.test(url)) {
        const raw = await loadDirectFromGoogleDrive();
        if (raw) return makeJsonResponse(buildClientPayloadFromDrive(raw, activeUserId));
      }
      if (/^\/api\/admin\/users/.test(url)) {
        const raw = await loadDirectFromGoogleDrive();
        const today = new Date().toISOString().slice(0, 10);
        return makeJsonResponse({
          users: (raw && raw.users) || [],
          posts: (raw && raw.posts) || [],
          dailyReport: {
            date: today,
            totalUsersToday: ((raw && raw.users) || []).length,
            totalUsersAsOnToday: ((raw && raw.users) || []).length,
            newUsersToday: ((raw && raw.users) || []).filter((u) => String(u.addedAt || '').slice(0, 10) === today).length,
            newlyPostedToday: ((raw && raw.posts) || []).filter((p) => String(p.createdAt || '').slice(0, 10) === today).length,
          },
          reviewQueue: (raw && raw.adminReviewQueue) || [],
          paymentLedger: (raw && raw.paymentLedger) || [],
          redemptionHistory: (raw && raw.redemptionHistory) || [],
          botQueue: (raw && raw.botQueue) || [],
          anwarSchedule: (raw && raw.anwarSchedule) || [],
          promoCampaigns: (raw && raw.promoCampaigns) || [],
        });
      }
      if (/^\/api\/admin\/withdrawals/.test(url)) {
        const raw = await loadDirectFromGoogleDrive();
        return makeJsonResponse({ withdrawals: (raw && raw.withdrawRequests) || [] });
      }
      if (/^\/api\/admin\/bot\/learned-qa/.test(url)) {
        const raw = await loadDirectFromGoogleDrive();
        return makeJsonResponse({ learnedQa: (raw && raw.botLearnedQa) || [] });
      }
    } else if (method === 'POST' || method === 'PUT' || method === 'DELETE') {
      const handled = await handleDirectDriveWrite(url, options);
      if (handled) return handled;
    }
  }

  return fetch(targetUrl, Object.assign({}, options, { headers }));
}

function togglePasswordVisibility(inputId, btn) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const isPwd = input.type === 'password';
  input.type = isPwd ? 'text' : 'password';
  if (btn) btn.textContent = isPwd ? '🙈' : '👁';
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => el.classList.add('hidden'), 3400);
}

function logActivity(msg) {
  const list = document.getElementById('storageActivityList');
  if (!list) return;
  const li = document.createElement('li');
  li.textContent = `${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} — ${msg}`;
  list.prepend(li);
  while (list.children.length > 6) list.removeChild(list.lastChild);
}

function initials(name) {
  const words = (name || 'BB')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  return (words.length ? words : ['B', 'B'])
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
}

function formatTime(iso) {
  const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diff < 60) return 'Just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderAvatarHtml(avatarUrl, name, color = '#006A4E', extraClass = '') {
  if (avatarUrl) {
    return `<div class="avatar ${extraClass}"><img loading="lazy" decoding="async" src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(name)}" /></div>`;
  }
  return `<div class="avatar ${extraClass}" style="background:${escapeHtml(color)}">${escapeHtml(initials(name))}</div>`;
}

function getPersonalDriveStatus() {
  if (!appData || !appData.profile) return { connected: false, label: 'Not Connected', detail: 'Optional — connect your own Drive' };
  const pd = appData.profile.personalDrive || {};
  const cloudSlot = window.banglaBookDrive.getPersonalSlot(appData.profile.id, appData.profile.username);
  const cloudOn = cloudSlot.isConnected();
  const folderOn = Boolean(pd.connectedFolder);

  if (cloudOn && folderOn) {
    return { connected: true, label: 'Cloud + PC', detail: pd.connectedFolder };
  }
  if (cloudOn) {
    return { connected: true, label: 'Drive Cloud', detail: `Google Drive: ${cloudSlot.rootFolderName}` };
  }
  if (folderOn) {
    return { connected: true, label: 'PC Drive Folder', detail: pd.connectedFolder };
  }
  return { connected: false, label: 'Not Connected', detail: 'Optional — connect your own Drive' };
}

async function autoSyncCloudDrives() {
  if (!userPrefs.autoSyncDrive) return;
  if (!window.banglaBookDrive || !appData) return;

  // 1. Auto-sync ALL USERS data to Master Google Drive if Master Cloud is connected
  if (window.banglaBookDrive.master.isConnected()) {
    try {
      const rawAll = await (await apiFetch('/api/raw-all-users')).json();
      await window.banglaBookDrive.master.syncJson(rawAll);
      logActivity('Auto-synced ALL users to Master Google Drive');
    } catch (err) {
      console.error('Master Drive auto-sync failed:', err);
    }
  }

  // 2. Auto-sync CURRENT USER'S OWN data to their Personal Google Drive if connected
  const personalSlot = window.banglaBookDrive.getPersonalSlot(
    appData.profile.id,
    appData.profile.username
  );
  if (personalSlot.isConnected()) {
    try {
      const rawPersonal = await (await apiFetch('/api/raw-personal')).json();
      await personalSlot.syncJson(rawPersonal);
      logActivity(`Auto-synced ${appData.profile.name}'s data to their own Google Drive`);
    } catch (err) {
      console.error('Personal Drive auto-sync failed:', err);
    }
  }
}

async function loadInitial() {
  // 1) INSTANT PAINT (<0.1s): Render immediately from local cache so page refresh feels lightning fast!
  if (IS_FIREBASE_HOST) {
    try {
      const cachedRaw = localStorage.getItem('bb_drive_cache_lite');
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw);
        if (cached && Array.isArray(cached.users) && cached.users.length > 0) {
          appData = buildClientPayloadFromDrive(cached, activeUserId);
          appConfig = { masterStorageDir: 'Google Drive (Direct Cloud Live)', driveConnected: true };
          renderAll();
          updateAuthUI();
        }
      }
    } catch (_) {}
  }

  // 2) LIVE REVALIDATE: Fetch fresh full data from Google Drive / backend and update smoothly!
  try {
    const [dataRes, cfgRes] = await Promise.all([apiFetch('/api/data'), apiFetch('/api/config')]);
    appData = await dataRes.json();
    try {
      appConfig = await cfgRes.json();
    } catch (_) {
      appConfig = { masterStorageDir: 'Google Drive (Direct Cloud Live)', driveConnected: true };
    }
    if (appData.profile && appData.profile.id) {
      activeUserId = appData.profile.id;
      localStorage.setItem('bb_active_user_id', activeUserId);
    }
    renderAll();
    updateAuthUI();
    if (appData && appData.source === 'google-drive-direct') {
      showToast(`☁ Live synced: ${(appData.users || []).length} users & ${(appData.posts || []).length} posts!`);
    }
  } catch (err) {
    if (!appData) console.error('[loadInitial] error:', err.message);
  }
}

function closeLoginOverlay() {
  const overlay = document.getElementById('loginOverlay');
  if (overlay) overlay.classList.add('hidden');
}

function updateAuthUI() {
  const overlay = document.getElementById('loginOverlay');
  const authBtn = document.getElementById('authActionBtn');
  if (authBtn) {
    authBtn.textContent = isLoggedIn ? 'Logout' : 'Login';
    authBtn.title = isLoggedIn ? 'Logout from BANGLA BOOK' : 'Login to BANGLA BOOK';
  }
  if (overlay) {
    overlay.classList.toggle('hidden', isLoggedIn);
  }
  if (!isLoggedIn && appData && appData.users) {
    const pills = document.getElementById('quickLoginUsers');
    if (pills) {
      pills.innerHTML = appData.users
        .map(
          (u) =>
            `<button type="button" class="pill" onclick="quickLoginUser('${escapeHtml(u.id)}')">${escapeHtml(u.name)}</button>`
        )
        .join('');
    }
  }
}

async function handleAuthButton() {
  if (isLoggedIn) {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch (_) {}
    isLoggedIn = false;
    authToken = '';
    localStorage.setItem('bb_session_logged_in', 'false');
    localStorage.removeItem('bb_auth_token');
    updateAuthUI();
    showToast('Logged out of BANGLA BOOK.');
  } else {
    updateAuthUI();
  }
}

async function quickLoginUser(userId) {
  activeUserId = userId;
  isLoggedIn = true;
  localStorage.setItem('bb_active_user_id', activeUserId);
  localStorage.setItem('bb_session_logged_in', 'true');
  await loadInitial();
  showToast(`Welcome back, ${appData.profile.name}!`);
}

function navigate(page) {
  currentPage = page;
  document.querySelectorAll('.page-section').forEach((sec) => sec.classList.remove('active'));
  document.getElementById(`page-${page}`).classList.add('active');
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.page === page);
  });
  renderAll();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function setFeedFilter(filter) {
  feedFilter = filter;
  document.querySelectorAll('.filter-pills .pill').forEach((p) => {
    p.classList.toggle('active', p.dataset.filter === filter);
  });
  renderCommonFeed();
}

function setPersonalTab(tab) {
  personalTab = tab;
  document.querySelectorAll('.profile-subtabs .subtab').forEach((t) => {
    t.classList.toggle('active', t.dataset.ptab === tab);
  });
  renderPersonalFeed();
}

// =========================================================
// Facebook-style Notifications (Friendship Accept & Chat Invite)
// =========================================================
function toggleNotificationsPanel(event) {
  if (event && event.stopPropagation) event.stopPropagation();
  const dd = document.getElementById('notifDropdown');
  if (!dd) return;
  const willOpen = dd.classList.contains('hidden');
  dd.classList.toggle('hidden', !willOpen);
  if (willOpen) renderNotifications();
}

document.addEventListener('click', (e) => {
  const wrap = document.getElementById('notifBellWrap');
  const dd = document.getElementById('notifDropdown');
  if (wrap && dd && !dd.classList.contains('hidden') && !wrap.contains(e.target)) {
    dd.classList.add('hidden');
  }
});

function renderNotifications() {
  const list = (appData && appData.notifications) || [];
  const unreadCount = (appData && appData.unreadNotificationCount) || list.filter((n) => !n.read).length;

  const badge = document.getElementById('navNotifBadge');
  if (badge) {
    badge.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
    badge.classList.toggle('hidden', unreadCount <= 0);
  }
  const mob = document.getElementById('mobileNotifCount');
  if (mob) mob.textContent = unreadCount > 0 ? `(${unreadCount})` : '';

  const box = document.getElementById('notifDropdownList');
  if (!box) return;
  if (!list.length) {
    box.innerHTML = '<div class="empty-state" style="padding:18px;">No notifications yet. Friendship acceptances & chat invites will appear here!</div>';
    return;
  }
  box.innerHTML = list
    .map(
      (n) => `
      <div class="notif-item ${n.read ? '' : 'unread'}" onclick="handleNotificationClick('${escapeHtml(n.id)}', '${escapeHtml(n.type || '')}', '${escapeHtml(n.fromUserId || '')}', '${escapeHtml(n.postId || '')}')">
        ${renderAvatarHtml(n.fromAvatar || '', n.fromName || n.fromUserName || 'User', n.fromColor || '#006A4E')}
        <div class="notif-item-body">
          <div class="notif-item-text">
            <strong>${n.type === 'friend_accept' || n.type === 'friend_request' ? '🤝' : n.type === 'admin_post_alert' || n.type === 'post_like' || n.type === 'post_comment' || n.type === 'post_share' ? '📝' : n.type === 'ai_approval_needed' ? '🤖' : '💬'}</strong> ${escapeHtml(n.message || '')}
          </div>
          <div class="notif-item-time">${new Date(n.createdAt).toLocaleString()}</div>
        </div>
        ${n.read ? '' : '<span class="notif-unread-dot" title="Unread"></span>'}
      </div>`
    )
    .join('');
}

async function markAllNotificationsRead() {
  const res = await apiFetch('/api/notifications/read', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  const json = await res.json();
  if (res.ok && json.data) {
    appData = json.data;
    renderNotifications();
    showToast('All notifications marked as read.');
  }
}

async function handleNotificationClick(notifId, type, fromUserId, postId = '') {
  const dd = document.getElementById('notifDropdown');
  if (dd) dd.classList.add('hidden');
  try {
    const res = await apiFetch('/api/notifications/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: notifId }),
    });
    const json = await res.json();
    if (res.ok && json.data) {
      appData = json.data;
      renderNotifications();
    }
  } catch (_) {}

  // Smart routing so clicking ANY notification opens the exact Post / Page / Admin Panel / Chat!
  const t = String(type || '').toLowerCase();
  if (t === 'ai_approval_needed' || t === 'new_user_join') {
    if (typeof closeChatModal === 'function') closeChatModal();
    if (typeof openAdminModal === 'function') openAdminModal();
    return;
  }
  if (t === 'admin_post_alert' || t === 'post_like' || t === 'post_comment' || t === 'post_share' || t === 'payment_approved' || postId) {
    if (typeof closeChatModal === 'function') closeChatModal();
    if (typeof closeAdminModal === 'function') closeAdminModal();
    if (typeof navigate === 'function') navigate('common');
    else if (typeof switchPage === 'function') switchPage('common');
    setTimeout(() => {
      if (postId) {
        const el = document.querySelector(`[data-post-id="${postId}"]`) || document.getElementById(`post-${postId}`) || document.getElementById(postId);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.style.outline = '3px solid #fbbf24';
          setTimeout(() => { el.style.outline = ''; }, 3000);
          return;
        }
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }, 120);
    return;
  }
  if (t === 'friend_request' || t === 'friend_accept') {
    if (typeof closeChatModal === 'function') closeChatModal();
    if (typeof navigate === 'function') navigate('network');
    return;
  }
  if (fromUserId) {
    openChatModal(fromUserId);
  }
}

async function sendChatInvite(peerId, peerName) {
  const res = await apiFetch(`/api/notifications/invite-chat/${encodeURIComponent(peerId)}`, {
    method: 'POST',
  });
  const json = await res.json();
  if (res.ok) {
    showToast(`Chat invite notification sent to ${peerName || 'user'}! 🔔`);
  } else {
    showToast(json.error || 'Could not send chat invite.');
  }
}

function renderAll() {
  if (!appData) return;
  renderSidebarAndProfile();
  renderCommonFeed();
  renderPersonalFeed();
  renderNetworkPage();
  renderAllUsersPage();
  renderOnlineUsers(appData.onlineUsers || []);
  renderMarketingList();
  updateUnreadBadge(appData.unreadMessageCount || 0);
  renderNotifications();
  renderPowerOfficialPosts();
  renderStorageInfo();
}

function getComputedOnlineTotal() {
  const baseDateMs = Date.parse('2026-12-25T00:00:00Z');
  const daysElapsed = Math.max(0, Math.floor((Date.now() - baseDateMs) / 86400000));
  const grownBase = Math.round(1000 * Math.pow(1.05, daysElapsed));
  const registeredTotal = (appData && appData.users ? appData.users.length : 0);
  const newlyJoined = registeredTotal;
  const totalUsers = grownBase + newlyJoined;
  // Rotate between 50% and 75% of total users every 30 minutes
  const slot30m = Math.floor(Date.now() / (30 * 60 * 1000));
  const onlinePct = slot30m % 2 === 0 ? 0.5 : 0.75;
  const totalOnline = Math.max(1, Math.round(totalUsers * onlinePct));
  return { daysElapsed, grownBase, registeredTotal, newlyJoined, totalUsers, onlinePct: Math.round(onlinePct * 100), totalOnline };
}

function openAllUsersPage() {
  renderAllUsersPage();
  navigate('allusers');
}

function getDailyNewUsersSlice(list, limit = 10) {
  if (!Array.isArray(list) || list.length <= limit) return list || [];
  // Deterministic daily rotation by date (YYYY-MM-DD) so each user sees 10 new users per day
  const today = new Date().toISOString().slice(0, 10);
  let seed = 0;
  for (let i = 0; i < today.length; i += 1) seed = (seed * 31 + today.charCodeAt(i)) >>> 0;
  const start = seed % list.length;
  const picked = [];
  for (let i = 0; i < Math.min(limit, list.length); i += 1) {
    picked.push(list[(start + i) % list.length]);
  }
  return picked;
}

function renderAllUsersPage() {
  const stats = getComputedOnlineTotal();
  const totalEl = document.getElementById('allUsersOnlineTotal');
  const daysEl = document.getElementById('allUsersDaysElapsed');
  const regEl = document.getElementById('allUsersRegisteredCount');
  const newEl = document.getElementById('allUsersNewlyJoinedLabel');
  const noteEl = document.getElementById('allUsersDailyLimitNote');
  if (totalEl) totalEl.textContent = stats.totalOnline.toLocaleString();
  if (daysEl) daysEl.textContent = `Day ${stats.daysElapsed + 1} • Base: ${stats.grownBase.toLocaleString()}`;
  if (regEl) regEl.textContent = stats.registeredTotal.toLocaleString();
  if (newEl) newEl.textContent = `+${stats.newlyJoined.toLocaleString()} Newly Joined`;

  const grid = document.getElementById('allUsersDirectoryGrid');
  if (!grid || !appData) return;
  const isAdminSession = Boolean(adminToken);
  const q = (document.getElementById('allUsersSearchInput')?.value || '').trim().toLowerCase();
  const rawPeople = (appData.network || []).slice();
  const notConnected = rawPeople.filter((m) => !m.connected);
  const alreadyConnected = rawPeople.filter((m) => m.connected);

  // Regular users see max 10 NEW (not-yet-connected) users per day; Admin sees all users
  let people = isAdminSession
    ? rawPeople
    : [...getDailyNewUsersSlice(notConnected, 10), ...alreadyConnected];

  if (noteEl) {
    noteEl.textContent = isAdminSession
      ? `Admin view: showing all ${rawPeople.length} users.`
      : `Daily discovery limit: showing ${Math.min(10, notConnected.length)} new user(s) today (${alreadyConnected.length} existing friend(s)). Full list is inside Admin Panel.`;
  }

  if (q) {
    people = people.filter(
      (m) =>
        (m.name || '').toLowerCase().includes(q) ||
        (m.role || '').toLowerCase().includes(q) ||
        (m.location || '').toLowerCase().includes(q)
    );
  }
  grid.innerHTML = people.length
    ? people
        .map(
          (m) => `
        <div class="network-card">
          ${renderAvatarHtml('', m.name, m.color, 'avatar-lg')}
          <strong>${escapeHtml(m.name)}</strong>
          <div class="small muted">${escapeHtml(m.role)}</div>
          <div class="small muted">${escapeHtml(m.location)}</div>
          <div style="display:flex;gap:6px;width:100%;margin-top:4px;">
            <button class="btn ${m.connected ? 'btn-outline-red' : 'btn-green'}" style="flex:1;padding:6px 8px;font-size:0.8rem;" onclick="toggleNetwork('${escapeHtml(m.id)}')">
              ${m.connected ? 'Friend ✓' : '+ Add Friend'}
            </button>
            <button class="btn btn-outline-green" style="padding:6px 10px;font-size:0.8rem;" onclick="openChatModal('${escapeHtml(m.id)}')">
              Chat
            </button>
          </div>
        </div>`
        )
        .join('')
    : '<div class="empty-state">No users match your search.</div>';
}

function renderMarketingList() {
  const listEl = document.getElementById('marketingSubmissionsList');
  const countEl = document.getElementById('marketingCount');
  const items = (appData && appData.marketingSubmissions) || [];
  if (countEl) countEl.textContent = items.length;
  if (!listEl) return;
  if (!items.length) {
    listEl.innerHTML = '<div class="empty-state">No marketing links submitted yet. Copy a post from FEED, share it on social media, and paste the link above!</div>';
    return;
  }
  listEl.innerHTML = items
    .map(
      (item) => `
      <div class="post-card">
        <div class="post-header">
          <div>
            <div class="post-author-name">${escapeHtml(item.authorName)} <span class="tag-green">${escapeHtml(item.platform)}</span></div>
            <div class="post-time">${formatTime(item.createdAt)}</div>
          </div>
          <span class="status-badge-restricted">Submitted for Review</span>
        </div>
        ${item.link ? `<div style="margin-bottom:8px;word-break:break-all;"><strong>Link:</strong> <a href="${escapeHtml(item.link)}" target="_blank" rel="noopener" style="color:var(--bb-green);font-weight:700;">${escapeHtml(item.link)}</a></div>` : ''}
        ${item.note ? `<div class="post-body-text" style="margin-bottom:0;">${escapeHtml(item.note)}</div>` : ''}
      </div>`
    )
    .join('');
}

function updateUnreadBadge(count) {
  const badge = document.getElementById('navUnreadBadge');
  if (!badge) return;
  if (count > 0) {
    badge.textContent = count;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

function renderOnlineUsers(onlineUsers) {
  const countBadge = document.getElementById('onlineCountBadge');
  const listEl = document.getElementById('onlineUsersList');
  const list = Array.isArray(onlineUsers) ? onlineUsers : [];
  if (countBadge) {
    const stats = getComputedOnlineTotal();
    countBadge.textContent = `${stats.totalOnline.toLocaleString()} Live`;
    countBadge.title = `${stats.onlinePct}% of ${stats.totalUsers.toLocaleString()} total users (rotates 50% / 75% every 30 min)`;
  }
  if (!listEl) return;
  if (!list.length) {
    listEl.innerHTML = '<p class="muted small">No users online right now.</p>';
    return;
  }
  listEl.innerHTML = list
    .map(
      (u) => `
      <div class="online-user-row">
        <div class="quick-network-item" style="min-width:0;">
          <div class="online-avatar-wrap">
            ${renderAvatarHtml(u.avatar, u.name, u.color)}
            <span class="online-avatar-dot" title="Online Now"></span>
          </div>
          <div style="min-width:0;">
            <div class="post-author-name small">${escapeHtml(u.name)}${u.isMe ? ' <span class="badge-green" style="font-size:0.65rem;">You</span>' : ''}</div>
            <div class="muted" style="font-size:0.74rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(u.role)}</div>
          </div>
        </div>
        ${!u.isMe ? `<button class="admin-mini-btn" onclick="openChatModal()">Chat</button>` : ''}
      </div>`
    )
    .join('');
}

async function pingPresence() {
  if (!isLoggedIn) return;
  try {
    const res = await apiFetch('/api/presence/ping', { method: 'POST' });
    if (res.ok) {
      const json = await res.json();
      if (appData) appData.onlineUsers = json.onlineUsers || [];
      renderOnlineUsers(json.onlineUsers || []);
      updateUnreadBadge(json.unreadMessageCount || 0);
    }
  } catch (_) {}
}

function renderStorageInfo() {
  if (!appConfig || !appData) return;

  const masterCloudOn = window.banglaBookDrive.master.isConnected();
  const personalStatus = getPersonalDriveStatus();

  document.getElementById('sidebarMasterPath').textContent = appConfig.masterStorageDir;
  document.getElementById('masterDriveBadge').textContent = masterCloudOn ? 'Cloud + PC' : 'PC Active';

  document.getElementById('sidebarPersonalPath').textContent = personalStatus.detail;
  const pBadge = document.getElementById('personalDriveBadge');
  pBadge.textContent = personalStatus.label;
  pBadge.className = personalStatus.connected ? 'badge-green' : 'badge-red';

  const topBadge = document.getElementById('storageBadge');
  const dot = document.getElementById('driveStatusDot');
  const label = document.getElementById('driveStatusLabel');

  if (personalStatus.connected) {
    topBadge.textContent = 'Dual Drive Active';
    if (dot) dot.classList.add('cloud');
    if (label) label.textContent = 'Google Drive (Master + My Drive)';
  } else if (masterCloudOn) {
    topBadge.textContent = 'Master Cloud';
    if (dot) dot.classList.add('cloud');
    if (label) label.textContent = 'Google Drive (Master Connected)';
  } else {
    topBadge.textContent = 'Master Active';
    if (dot) dot.classList.remove('cloud');
    if (label) label.textContent = 'Google Drive Storage';
  }

  const profileDriveTag = document.getElementById('profileDriveTag');
  if (profileDriveTag) {
    profileDriveTag.textContent = personalStatus.connected
      ? `Master Drive + My Drive (${personalStatus.label})`
      : 'Master Drive Synced';
  }

  const exportPersonalLink = document.getElementById('exportPersonalLink');
  if (exportPersonalLink) {
    exportPersonalLink.href = `/api/export-personal?userId=${encodeURIComponent(activeUserId)}`;
  }
}

function renderSidebarAndProfile() {
  const { profile, posts, network } = appData;
  const myPosts = posts.filter((p) => p.authorId === profile.id);
  const connected = network.filter((n) => n.connected);
  const totalLikes = myPosts.reduce((sum, p) => sum + (p.likes ? p.likes.length : 0), 0);

  // Top bar account pill & POWER BDT / USD wallet (Admin-approved only)
  document.getElementById('topUserInitials').textContent = initials(profile.name);
  document.getElementById('topUserName').textContent = profile.name;
  const wallet = profile.powerWallet || { bdt: 0, usd: 0, points: 0 };
  const topBdtEl = document.getElementById('topPowerBdt');
  const topUsdEl = document.getElementById('topPowerUsd');
  const sidePointsEl = document.getElementById('sidePointsValue');
  const topPointsEl = document.getElementById('topPointsValue');
  if (topBdtEl) topBdtEl.textContent = `৳${Number(wallet.bdt || 0).toLocaleString()} BDT`;
  if (topUsdEl) topUsdEl.textContent = `$${Number(wallet.usd || 0).toFixed(2)} USD`;
  if (sidePointsEl) sidePointsEl.textContent = Number(wallet.points || 0).toLocaleString();
  if (topPointsEl) topPointsEl.textContent = `${Number(wallet.points || 0).toLocaleString()} Pts`;

  // Left sidebar
  const sideAvatar = document.getElementById('sideAvatar');
  sideAvatar.innerHTML = profile.avatar
    ? `<img src="${escapeHtml(profile.avatar)}" alt="${escapeHtml(profile.name)}" />`
    : escapeHtml(initials(profile.name));

  const compAvatar = document.getElementById('composerAvatar');
  compAvatar.innerHTML = profile.avatar
    ? `<img src="${escapeHtml(profile.avatar)}" alt="${escapeHtml(profile.name)}" />`
    : escapeHtml(initials(profile.name));

  document.getElementById('sideName').textContent = profile.name;
  document.getElementById('sideHeadline').textContent = profile.headline || '';
  document.getElementById('statPosts').textContent = myPosts.length;
  document.getElementById('statNetwork').textContent = connected.length;
  const rightFriendsEl = document.getElementById('rightTotalFriendsCount');
  if (rightFriendsEl) rightFriendsEl.textContent = connected.length.toLocaleString();
  document.getElementById('statLikes').textContent = totalLikes;

  const sideLevel = document.getElementById('sideLevelBadge');
  const sideDaily = document.getElementById('sideDailyLimitBadge');
  const profileLevel = document.getElementById('profileLevelTag');
  const lvlLabel = profile.levelLabel || 'USER';
  const limitNum = profile.dailyPostLimit || 999999;
  const todayNum = profile.postsToday || 0;
  const isUnlimited = limitNum >= 999;
  if (sideLevel) sideLevel.textContent = lvlLabel;
  if (sideDaily) sideDaily.textContent = isUnlimited ? `${todayNum} Posted • Unlimited` : `${todayNum} / ${limitNum} Today`;
  if (profileLevel) profileLevel.textContent = isUnlimited ? `${lvlLabel} (Unlimited Posts & Shares • Unlimited Friends)` : `${lvlLabel} (${limitNum} posts/day • Unlimited Friends)`;

  // Personal page hero
  const profileAvatar = document.getElementById('profileAvatar');
  profileAvatar.innerHTML = profile.avatar
    ? `<img src="${escapeHtml(profile.avatar)}" alt="${escapeHtml(profile.name)}" />`
    : escapeHtml(initials(profile.name));

  const coverEl = document.getElementById('profileCover');
  coverEl.style.backgroundImage = profile.cover ? `url("${profile.cover}")` : '';
  const miniCoverEl = document.querySelector('.mini-cover');
  if (miniCoverEl) {
    miniCoverEl.style.backgroundImage = profile.cover ? `url("${profile.cover}")` : '';
    miniCoverEl.style.backgroundSize = 'cover';
    miniCoverEl.style.backgroundPosition = 'center';
  }

  document.getElementById('profileName').textContent = profile.name;
  document.getElementById('profileUsername').textContent = profile.username;
  document.getElementById('profileHeadline').textContent = profile.headline || '';
  document.getElementById('profileBio').textContent = profile.bio || '';
  document.getElementById('profileLocation').textContent = profile.location || 'Bangladesh';
  document.getElementById('profileJoined').textContent = `Joined ${profile.joined || '2026'}`;

  // Update Facebook, Instagram, LinkedIn button labels based on connected state
  const links = profile.socialLinks || {};
  const fbBtn = document.getElementById('btnConnectFacebook');
  const igBtn = document.getElementById('btnConnectInstagram');
  const liBtn = document.getElementById('btnConnectLinkedIn');
  if (fbBtn) fbBtn.textContent = links.facebook ? 'Facebook Connected ✓' : 'Connect Facebook';
  if (igBtn) igBtn.textContent = links.instagram ? 'Instagram Connected ✓' : 'Connect Instagram';
  if (liBtn) liBtn.textContent = links.linkedin ? 'LinkedIn Connected ✓' : 'Connect LinkedIn';

  // Right sidebar Quick Network
  const quickList = document.getElementById('quickNetworkList');
  quickList.innerHTML = connected.length
    ? connected
        .slice(0, 5)
        .map(
          (m) => `
      <div class="quick-network-item">
        ${renderAvatarHtml('', m.name, m.color)}
        <div>
          <div class="post-author-name small">${escapeHtml(m.name)}</div>
          <div class="muted" style="font-size:0.76rem">${escapeHtml(m.role)}</div>
        </div>
      </div>`
        )
        .join('')
    : '<p class="muted small">No connections yet.</p>';
}

function extractYouTubeIds(text) {
  const src = String(text || '');
  const regex = /(?:https?:\/\/)?(?:www\.|m\.)?(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^\s"'<>]*&)?v=|shorts\/|embed\/))([A-Za-z0-9_-]{11})/gi;
  const ids = [];
  let match;
  while ((match = regex.exec(src)) !== null) {
    if (match[1] && !ids.includes(match[1])) ids.push(match[1]);
  }
  return ids;
}

function buildYouTubeEmbedHtml(text) {
  const ids = extractYouTubeIds(text);
  if (!ids.length) return '';
  return ids
    .slice(0, 2)
    .map(
      (id) => `
      <div class="yt-embed-wrap" style="position:relative;width:100%;padding-top:56.25%;margin-top:8px;border-radius:10px;overflow:hidden;background:#000;border:2px solid var(--bb-green);">
        <iframe
          src="https://www.youtube.com/embed/${escapeHtml(id)}"
          title="YouTube video player"
          style="position:absolute;top:0;left:0;width:100%;height:100%;border:0;"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowfullscreen
          loading="lazy"
        ></iframe>
      </div>`
    )
    .join('');
}

function formatRichPostText(text) {
  const escaped = escapeHtml(text || '');
  return escaped.replace(
    /(https?:\/\/[^\s<]+)/gi,
    (url) => `<a href="${url}" target="_blank" rel="noopener noreferrer" style="color:#1D4ED8;font-weight:600;text-decoration:underline;word-break:break-all;">${url}</a>`
  );
}

function buildPostCardHtml(post) {
  const isMine = post.authorId === appData.profile.id;
  const isFriend = (appData.profile.connections || []).includes(post.authorId);
  const likeCount = post.likes ? post.likes.length : 0;
  const dislikeCount = post.dislikes ? post.dislikes.length : 0;
  const commentCount = post.comments ? post.comments.length : 0;
  const shareCount = post.shares || 0;
  const showComments = openCommentsSet.has(post.id);

  const driveBadgeText = post.savedToPersonalDrive
    ? 'Master + User Drive'
    : 'Master Drive';
  const addFriendInline =
    !isMine && !isFriend
      ? `<button class="add-friend-inline-btn" onclick="toggleNetwork('${escapeHtml(post.authorId)}')">+ Add Friend</button>`
      : '';

  let mediaHtml = '';
  if (post.media && post.media.length > 0) {
    mediaHtml =
      '<div class="post-media-grid">' +
      post.media
        .map((m) => {
          const links = [];
          if (m.masterDriveWebViewLink) {
            links.push(
              `<a class="btn btn-outline-green small" href="${escapeHtml(m.masterDriveWebViewLink)}" target="_blank" rel="noopener">Master Drive</a>`
            );
          }
          if (m.personalDriveWebViewLink) {
            links.push(
              `<a class="btn btn-outline-red small" href="${escapeHtml(m.personalDriveWebViewLink)}" target="_blank" rel="noopener">User Drive</a>`
            );
          }
          const driveLinksHtml = links.length ? `<div style="margin-top:6px;display:flex;gap:6px;">${links.join('')}</div>` : '';

          if (m.category === 'image') {
            return `
              <div>
                <img class="post-media-image" src="${escapeHtml(m.url)}" alt="${escapeHtml(m.originalName)}" loading="lazy" decoding="async" />
                ${driveLinksHtml}
              </div>`;
          }
          if (m.category === 'video') {
            return `
              <div>
                <video class="post-media-video" controls preload="none" playsinline onerror="this.outerHTML='<div class=&quot;empty-state&quot; style=&quot;padding:18px;border:1.5px dashed var(--bb-green);border-radius:10px;&quot;>🎬 This video file is syncing to cloud storage. For instant global playback, paste a YouTube link (youtu.be/...).</div>'" src="${escapeHtml(m.url)}"></video>
                ${driveLinksHtml}
              </div>`;
          }
          if (m.category === 'audio') {
            return `
              <div class="post-file-card">
                <div class="post-file-meta" style="flex:1">
                  <span class="post-file-name">${escapeHtml(m.originalName)}</span>
                  <audio class="post-media-audio" controls src="${escapeHtml(m.url)}" style="margin-top:6px;"></audio>
                </div>
                <div class="post-file-actions">${links.join('')}</div>
              </div>`;
          }
          return `
            <div class="post-file-card">
              <div class="post-file-meta">
                <span class="post-file-name">${escapeHtml(m.originalName)}</span>
                <span class="muted small">${escapeHtml(m.mimeType || 'File')} • ${formatBytes(m.size)}</span>
              </div>
              <div class="post-file-actions">
                <a class="btn btn-outline-red small" href="${escapeHtml(m.url)}" download="${escapeHtml(m.originalName)}">Download</a>
                ${links.join('')}
              </div>
            </div>`;
        })
        .join('') +
      '</div>';
  }

  const commentsHtml = showComments
    ? `
    <div class="comments-section" id="comments-${escapeHtml(post.id)}">
      ${
        post.comments.length
          ? post.comments
              .map(
                (c) => `
          <div class="comment-item">
            <div class="comment-header">
              <strong>${escapeHtml(c.authorName)}</strong>
              <span class="muted">${formatTime(c.createdAt)}</span>
            </div>
            <div>${escapeHtml(c.text)}</div>
          </div>`
              )
              .join('')
          : '<p class="muted small">No comments yet. Be the first to comment!</p>'
      }
      <form class="comment-form" onsubmit="submitComment(event, '${escapeHtml(post.id)}')">
        <button type="button" class="comment-bangla-btn ${window.banglaTypingEnabled ? 'active' : ''}" onclick="toggleBanglaTyping()" title="Toggle Bangla / English typing">${window.banglaTypingEnabled ? 'বাংলা' : 'EN'}</button>
        <input type="text" placeholder="${window.banglaTypingEnabled ? 'বাংলায় কমেন্ট লিখুন (Space চাপলে বাংলা হবে)...' : 'Write a comment (or click EN to type Bangla)...'}" onkeydown="window.banglaTyping.handleBanglaPhoneticKeydown(event)" required />
        <button type="submit" class="btn btn-green">Send</button>
      </form>
    </div>`
    : '';

  return `
    <article class="post-card" data-post-id="${escapeHtml(post.id)}">
      <div class="post-header">
        <div class="post-author-info">
          ${renderAvatarHtml(post.authorAvatar, post.authorName, post.authorColor || '#006A4E')}
          <div>
            <div class="post-author-name">${escapeHtml(post.authorName)}${addFriendInline}</div>
            <div class="post-time">${escapeHtml(post.authorUsername || '')} • ${formatTime(post.createdAt)}${post.editedAt ? ' • Edited' : ''}</div>
          </div>
        </div>
        <div class="post-header-right">
          ${post.approvalStatus === 'pending' ? '<span class="status-badge-restricted">Pending Admin Review</span>' : ''}
          ${userPrefs.showDriveBadges ? `<span class="drive-tag">${driveBadgeText}</span>` : ''}
          <button class="post-view-btn" title="View full post details" onclick="openViewPostModal('${escapeHtml(post.id)}')">View</button>
          ${isMine ? `<button class="post-owner-btn" title="Edit my post" onclick="openEditPostModal('${escapeHtml(post.id)}')">Edit</button>` : ''}
          ${isMine ? `<button class="post-delete-btn" title="Delete post" onclick="deletePost('${escapeHtml(post.id)}')">&times;</button>` : ''}
        </div>
      </div>

      ${post.content ? `<div class="post-body-text">${formatRichPostText(post.content)}</div>` : ''}
      ${buildYouTubeEmbedHtml(post.content)}
      ${mediaHtml}

      <div class="post-stats-bar">
        <span>${likeCount} ${likeCount === 1 ? 'Like' : 'Likes'} • ${dislikeCount} ${dislikeCount === 1 ? 'Dislike' : 'Dislikes'}</span>
        <span>${commentCount} ${commentCount === 1 ? 'Comment' : 'Comments'} • ${shareCount} ${shareCount === 1 ? 'Share' : 'Shares'}</span>
      </div>

      <div class="post-actions-bar">
        <button class="action-btn ${post.likedByMe ? 'liked' : ''} ${(post.likedByMe || post.dislikedByMe) ? 'locked-reaction' : ''}" ${(post.likedByMe || post.dislikedByMe) ? 'disabled title="Strict Rule: Already reacted once for lifetime"' : ''} onclick="toggleLike('${escapeHtml(post.id)}')">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="${post.likedByMe ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2">
            <path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"></path>
          </svg>
          <span>${post.likedByMe ? 'Liked ✓' : 'Like'}</span>
        </button>

        <button class="action-btn ${post.dislikedByMe ? 'disliked' : ''} ${(post.likedByMe || post.dislikedByMe) ? 'locked-reaction' : ''}" ${(post.likedByMe || post.dislikedByMe) ? 'disabled title="Strict Rule: Already reacted once for lifetime"' : ''} onclick="toggleDislike('${escapeHtml(post.id)}')">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="${post.dislikedByMe ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2">
            <path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3zm7-13h2.67A2.31 2.31 0 0 1 22 4v7a2.31 2.31 0 0 1-2.33 2H17"></path>
          </svg>
          <span>${post.dislikedByMe ? 'Disliked ✓' : 'Dislike'}</span>
        </button>

        <button class="action-btn" onclick="toggleComments('${escapeHtml(post.id)}')">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
          </svg>
          <span>Comment</span>
        </button>

        <button class="action-btn" onclick="copyPostContentQuick('${escapeHtml(post.id)}')" title="Copy full post text & link to share anywhere">
          <span>📋 Copy</span>
        </button>

        <button class="action-btn" onclick="openShareModal('${escapeHtml(post.id)}')">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="18" cy="5" r="3"></circle>
            <circle cx="6" cy="12" r="3"></circle>
            <circle cx="18" cy="19" r="3"></circle>
            <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line>
            <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
          </svg>
          <span>Share</span>
        </button>
      </div>

      ${commentsHtml}
    </article>`;
}

let feedTimeFrame = 'all';

function setFeedTimeFrame(tf) {
  feedTimeFrame = tf || 'all';
  renderCommonFeed();
}

function renderPowerOfficialPosts() {
  const unlockBtn = document.getElementById('powerAdminUnlockBtn');
  const statusBadge = document.getElementById('powerAdminStatusBadge');
  const isAdmin = Boolean(adminToken);
  if (unlockBtn) unlockBtn.textContent = isAdmin ? '🛡 Admin Unlocked ✓' : '🛡 Admin Panel';
  if (statusBadge) {
    statusBadge.textContent = isAdmin
      ? '✅ Admin Unlocked — Ready to Publish!'
      : '✅ Open for All Users — Share Jobs & Links!';
    statusBadge.style.color = 'var(--bb-green)';
  }

  const listEl = document.getElementById('powerOfficialPostsList');
  if (!listEl) return;
  const items = (appData && appData.powerPosts) || [];
  if (!items.length) {
    listEl.innerHTML = '<div class="empty-state">No official POWER posts yet. Use the Admin Direct Post Form above to publish text, links, photos, videos, audio & files!</div>';
    return;
  }

  const origin = window.location.origin || '';
  listEl.innerHTML = items
    .map((p) => {
      const mediaUrls = (p.media || []).map((m) => (m.url && m.url.startsWith('http') ? m.url : `${origin}${m.url}`));
      const copyTextOnly = encodeURIComponent(p.text || '');
      const copyLinkOnly = encodeURIComponent(p.link || '');
      const copyAllPayload = [p.text || '', p.link || '', ...mediaUrls].filter(Boolean).join('\n');
      const encAll = encodeURIComponent(copyAllPayload);
      const mediaHtml = (p.media || [])
        .map((m) => {
          const absUrl = m.url && m.url.startsWith('http') ? m.url : `${origin}${m.url}`;
          if (m.kind === 'image') {
            return `
              <div style="display:flex;flex-direction:column;gap:4px;">
                <img loading="lazy" decoding="async" src="${escapeHtml(m.url)}" alt="${escapeHtml(m.originalName || 'Photo')}" style="max-width:100%;max-height:420px;border-radius:10px;object-fit:contain;background:#f4f7f5;" />
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <button type="button" class="btn btn-outline-green small" onclick="copyPowerPost('${encodeURIComponent(absUrl)}')">📋 Copy Image Link</button>
                  <a class="btn btn-outline-green small" href="${escapeHtml(m.url)}" download="${escapeHtml(m.originalName || 'photo')}">⬇ Download Photo</a>
                </div>
              </div>`;
          }
          if (m.kind === 'video') {
            return `
              <div style="display:flex;flex-direction:column;gap:4px;">
                <video src="${escapeHtml(m.url)}" controls preload="none" playsinline style="max-width:100%;max-height:420px;border-radius:10px;background:#000;"></video>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <button type="button" class="btn btn-outline-green small" onclick="copyPowerPost('${encodeURIComponent(absUrl)}')">📋 Copy Video Link</button>
                  <a class="btn btn-outline-green small" href="${escapeHtml(m.url)}" download="${escapeHtml(m.originalName || 'video')}">⬇ Download Video</a>
                </div>
              </div>`;
          }
          if (m.kind === 'audio') {
            return `
              <div style="display:flex;flex-direction:column;gap:4px;">
                <audio src="${escapeHtml(m.url)}" controls style="width:100%;"></audio>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <button type="button" class="btn btn-outline-green small" onclick="copyPowerPost('${encodeURIComponent(absUrl)}')">📋 Copy Audio Link</button>
                  <a class="btn btn-outline-green small" href="${escapeHtml(m.url)}" download="${escapeHtml(m.originalName || 'audio')}">⬇ Download Audio</a>
                </div>
              </div>`;
          }
          return `
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
              <a class="btn btn-outline-green small" href="${escapeHtml(m.url)}" download="${escapeHtml(m.originalName || 'file')}" target="_blank" rel="noopener">⬇ ${escapeHtml(m.originalName || 'Download File')}</a>
              <button type="button" class="btn btn-outline-green small" onclick="copyPowerPost('${encodeURIComponent(absUrl)}')">📋 Copy File Link</button>
            </div>`;
        })
        .join('');
      return `
        <div class="card border-green-red" style="display:flex;flex-direction:column;gap:8px;padding:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
            <strong style="color:var(--bb-green);">⚡ ${escapeHtml(p.authorName || 'Admin (POWER)')}</strong>
            <span class="small muted">${new Date(p.createdAt).toLocaleString()}</span>
          </div>
          ${p.text ? `<div style="white-space:pre-wrap;line-height:1.5;">${formatRichPostText(p.text)}</div>` : ''}
          ${p.link ? `<a href="${escapeHtml(p.link)}" target="_blank" rel="noopener" style="color:#1D4ED8;font-weight:700;word-break:break-all;">🔗 ${escapeHtml(p.link)}</a>` : ''}
          ${buildYouTubeEmbedHtml(`${p.text || ''} ${p.link || ''}`)}
          ${mediaHtml ? `<div style="display:flex;flex-direction:column;gap:10px;">${mediaHtml}</div>` : ''}
          <div style="display:flex;gap:8px;flex-wrap:wrap;padding-top:8px;border-top:1px solid var(--line-subtle);">
            ${p.text ? `<button type="button" class="btn btn-outline-green small" onclick="copyPowerPost('${copyTextOnly}')">📋 Copy Text</button>` : ''}
            ${p.link ? `<button type="button" class="btn btn-outline-green small" onclick="copyPowerPost('${copyLinkOnly}')">🔗 Copy Link</button>` : ''}
            <button type="button" class="btn" style="background:#1D4ED8;color:#fff;font-size:0.82rem;padding:6px 12px;" onclick="copyPowerPost('${encAll}')">📋 Copy All</button>
            <button type="button" class="btn social-wa small" onclick="sharePowerPost('${encAll}')">🔗 Share to Any</button>
            ${(isAdmin || (p.authorId && p.authorId === appData.profile.id)) ? `<button type="button" class="admin-mini-btn" style="margin-left:auto;" onclick="editPowerPost('${escapeHtml(p.id)}')">✏ Edit</button><button type="button" class="admin-mini-btn danger" onclick="deletePowerAdminPost('${escapeHtml(p.id)}')">Delete</button>` : ''}
          </div>
        </div>`;
    })
    .join('');
}

async function copyPowerPost(encodedText) {
  const txt = decodeURIComponent(encodedText || '');
  try {
    await navigator.clipboard.writeText(txt);
    showToast('POWER post copied to clipboard! 📋');
  } catch (_) {
    showToast('Could not copy automatically — please copy text manually.');
  }
}

async function sharePowerPost(encodedText) {
  const txt = decodeURIComponent(encodedText || '');
  if (navigator.share) {
    try {
      await navigator.share({ title: 'BANGLA BOOK — POWER', text: txt });
      return;
    } catch (_) {}
  }
  window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, '_blank', 'noopener');
}

let powerVoiceRec = null;
let powerMediaRecorder = null;
let powerAudioChunks = [];
let powerRecordedBlob = null;

function togglePowerVoiceToText() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = document.getElementById('powerVoiceTextBtn');
  const statusEl = document.getElementById('powerVoiceStatus');
  if (!SR) {
    return showToast('Voice-to-Text works best in Google Chrome or Microsoft Edge.');
  }
  if (powerVoiceRec) {
    try { powerVoiceRec.stop(); } catch (_) {}
    powerVoiceRec = null;
    if (btn) btn.textContent = '🎤 Voice to Text (BN/EN)';
    if (statusEl) statusEl.textContent = '';
    return;
  }
  const rec = new SR();
  rec.lang = document.getElementById('powerVoiceLang')?.value || 'bn-BD';
  rec.interimResults = false;
  rec.continuous = true;
  powerVoiceRec = rec;
  if (btn) btn.textContent = '⏹ Stop Voice Input';
  if (statusEl) statusEl.textContent = 'Listening... speak now!';

  rec.onresult = (event) => {
    const ta = document.getElementById('powerPostText');
    if (!ta) return;
    let added = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      if (event.results[i].isFinal) added += event.results[i][0].transcript + ' ';
    }
    if (added.trim()) {
      ta.value = `${ta.value}${ta.value.trim() ? ' ' : ''}${added.trim()}`;
    }
  };
  rec.onerror = (ev) => {
    if (statusEl) statusEl.textContent = `Voice error: ${ev.error}`;
  };
  rec.onend = () => {
    powerVoiceRec = null;
    if (btn) btn.textContent = '🎤 Voice to Text (BN/EN)';
    if (statusEl) statusEl.textContent = '';
  };
  rec.start();
}

async function togglePowerAudioRecord() {
  const btn = document.getElementById('powerRecordAudioBtn');
  const statusEl = document.getElementById('powerVoiceStatus');
  const previewEl = document.getElementById('powerRecordedAudioPreview');

  if (powerMediaRecorder && powerMediaRecorder.state === 'recording') {
    powerMediaRecorder.stop();
    if (btn) btn.textContent = '🎙 Record Voice Note';
    if (statusEl) statusEl.textContent = 'Voice note attached ✓';
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    powerAudioChunks = [];
    const mr = new MediaRecorder(stream);
    powerMediaRecorder = mr;
    mr.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) powerAudioChunks.push(ev.data);
    };
    mr.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      powerRecordedBlob = new Blob(powerAudioChunks, { type: 'audio/webm' });
      const url = URL.createObjectURL(powerRecordedBlob);
      if (previewEl) {
        previewEl.classList.remove('hidden');
        previewEl.innerHTML = `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;"><audio src="${url}" controls style="flex:1;min-width:200px;"></audio><button type="button" class="admin-mini-btn danger" onclick="clearPowerVoiceNote()">Remove</button></div>`;
      }
    };
    mr.start();
    if (btn) btn.textContent = '⏹ Stop Recording';
    if (statusEl) statusEl.textContent = 'Recording voice note...';
  } catch (err) {
    showToast('Microphone permission denied or unavailable.');
  }
}

function clearPowerVoiceNote() {
  powerRecordedBlob = null;
  const previewEl = document.getElementById('powerRecordedAudioPreview');
  const statusEl = document.getElementById('powerVoiceStatus');
  if (previewEl) {
    previewEl.innerHTML = '';
    previewEl.classList.add('hidden');
  }
  if (statusEl) statusEl.textContent = '';
}

async function submitPowerAdminPost(e) {
  if (e) e.preventDefault();
  const text = (document.getElementById('powerPostText')?.value || '').trim();
  const link = (document.getElementById('powerPostLink')?.value || '').trim();
  const files = document.getElementById('powerPostFiles')?.files || [];
  if (!text && !link && files.length === 0 && !powerRecordedBlob) {
    return showToast('Add text, voice note, link/URL, or attach a file first.');
  }
  const fd = new FormData();
  fd.append('text', text);
  fd.append('link', link);
  for (const f of files) fd.append('files', f);
  if (powerRecordedBlob) {
    fd.append('files', powerRecordedBlob, `voice-note-${Date.now()}.webm`);
  }

  const btn = document.getElementById('powerPostSubmitBtn');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Publishing...'; }
  try {
    const hdrs = {};
    if (adminToken) hdrs['x-admin-token'] = adminToken;
    if (activeUserId) hdrs['x-user-id'] = activeUserId;
    if (authToken) hdrs['x-auth-token'] = authToken;
    const res = await apiFetch('/api/admin/power-posts', {
      method: 'POST',
      headers: hdrs,
      body: fd,
    });
    const json = await res.json();
    if (!res.ok) return showToast(json.error || 'Failed to publish POWER post.');
    document.getElementById('powerPostText').value = '';
    document.getElementById('powerPostLink').value = '';
    document.getElementById('powerPostFiles').value = '';
    clearPowerVoiceNote();
    if (json.data) appData = json.data;
    renderPowerOfficialPosts();
    renderCommonFeed();
    showToast('⚡ Published to POWER & FEED (POWER post stays permanently — never removed)!');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '⚡ Publish to POWER & FEED'; }
  }
}

async function editPowerPost(postId) {
  const items = (appData && appData.powerPosts) || [];
  const post = items.find((p) => p.id === postId);
  if (!post) return;
  const newText = prompt('Edit POWER post text:', post.text || '');
  if (newText === null) return;
  const newLink = prompt('Edit Link / URL (optional):', post.link || '');
  if (newLink === null) return;

  const hdrs = { 'Content-Type': 'application/json' };
  if (adminToken) hdrs['x-admin-token'] = adminToken;
  if (activeUserId) hdrs['x-user-id'] = activeUserId;
  if (authToken) hdrs['x-auth-token'] = authToken;
  const res = await fetch(`/api/admin/power-posts/${encodeURIComponent(postId)}`, {
    method: 'PUT',
    headers: hdrs,
    body: JSON.stringify({ text: newText, link: newLink }),
  });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Could not edit post.');
  if (json.data) appData = json.data;
  renderPowerOfficialPosts();
  renderCommonFeed();
  showToast('Post updated on both POWER & FEED! ✏');
}

async function deletePowerAdminPost(postId) {
  if (!adminToken) return;
  const res = await fetch(`/api/admin/power-posts/${encodeURIComponent(postId)}`, {
    method: 'DELETE',
    headers: { 'x-admin-token': adminToken },
  });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Could not delete post.');
  if (json.data) appData = json.data;
  renderPowerOfficialPosts();
  showToast('POWER post deleted.');
}

function renderCommonFeed() {
  const container = document.getElementById('commonFeed');
  const connectedIds = new Set(appData.network.filter((n) => n.connected).map((n) => n.id));
  connectedIds.add(appData.profile.id);

  // Strictly sort newest-first by timestamp (respect time frame & exclude personalOnly posts)
  let posts = appData.posts
    .filter((p) => p.inFeed !== false && !p.personalOnly)
    .slice()
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

  const nowMs = Date.now();
  if (feedTimeFrame === 'today') {
    posts = posts.filter((p) => nowMs - new Date(p.createdAt || 0).getTime() <= 24 * 60 * 60 * 1000);
  } else if (feedTimeFrame === '7d') {
    posts = posts.filter((p) => nowMs - new Date(p.createdAt || 0).getTime() <= 7 * 24 * 60 * 60 * 1000);
  } else if (feedTimeFrame === '30d') {
    posts = posts.filter((p) => nowMs - new Date(p.createdAt || 0).getTime() <= 30 * 24 * 60 * 60 * 1000);
  }
  if (feedFilter === 'media') {
    posts = posts.filter((p) => p.media && p.media.length > 0);
  } else if (feedFilter === 'network') {
    posts = posts.filter((p) => connectedIds.has(p.authorId));
  }

  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    posts = posts.filter(
      (p) =>
        (p.content || '').toLowerCase().includes(q) ||
        (p.authorName || '').toLowerCase().includes(q)
    );
  }

  if (!posts.length) {
    container.innerHTML =
      '<div class="empty-state">No posts match this view yet. Create a new post above!</div>';
    return;
  }
  container.innerHTML = posts.map(buildPostCardHtml).join('');
}

function renderPersonalFeed() {
  const container = document.getElementById('personalFeed');
  let myPosts = appData.posts
    .filter((p) => p.authorId === appData.profile.id)
    .slice()
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
  if (personalTab === 'media') {
    myPosts = myPosts.filter((p) => p.media && p.media.length > 0);
  }
  if (!myPosts.length) {
    container.innerHTML =
      '<div class="empty-state">No personal posts here yet. Share something on FEED!</div>';
    return;
  }
  container.innerHTML = myPosts.map(buildPostCardHtml).join('');
}

function renderNetworkPage() {
  const connectedGrid = document.getElementById('connectedNetworkGrid');
  const suggestedGrid = document.getElementById('suggestedNetworkGrid');

  let people = appData.network.slice();
  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    people = people.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        (m.role || '').toLowerCase().includes(q) ||
        (m.location || '').toLowerCase().includes(q)
    );
  }

  const connected = people.filter((m) => m.connected);
  const suggested = people.filter((m) => !m.connected);

  document.getElementById('connectedCount').textContent = connected.length;
  document.getElementById('suggestedCount').textContent = suggested.length;

  const cardTpl = (m) => `
    <div class="network-card">
      ${renderAvatarHtml('', m.name, m.color, 'avatar-lg')}
      <strong>${escapeHtml(m.name)}</strong>
      <div class="small muted">${escapeHtml(m.role)}</div>
      <div class="small muted">${escapeHtml(m.location)} • ${m.mutual || 1} mutual</div>
      ${m.hasPersonalDrive ? '<span class="badge-green">Own Drive Connected</span>' : ''}
      <button class="btn ${m.connected ? 'btn-outline-red' : 'btn-green'} full-width" onclick="toggleNetwork('${escapeHtml(m.id)}')">
        ${m.connected ? 'Remove Friend' : m.requestReceived ? '✅ Accept Request' : m.requestSent ? '⏳ Request Sent' : '+ Add Friend'}
      </button>
      ${m.requestReceived ? `<button class="btn btn-red small" style="padding:6px 10px;font-size:0.78rem;" onclick="declineFriendRequest('${escapeHtml(m.id)}')">Decline</button>` : ''}
    </div>`;

  connectedGrid.innerHTML = connected.length
    ? connected.map(cardTpl).join('')
    : '<p class="muted small">No connected people found.</p>';

  suggestedGrid.innerHTML = suggested.length
    ? suggested.map(cardTpl).join('')
    : '<p class="muted small">Everyone is already in your network!</p>';
}

// File Attachments
function addPendingFiles(fileList) {
  for (const file of fileList) pendingFiles.push(file);
  renderAttachmentPreview();
}

function removePendingFile(idx) {
  pendingFiles.splice(idx, 1);
  renderAttachmentPreview();
}

function renderAttachmentPreview() {
  const box = document.getElementById('attachmentPreview');
  if (!pendingFiles.length) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  box.classList.remove('hidden');
  box.innerHTML = pendingFiles
    .map((file, idx) => {
      const isImg = file.type.startsWith('image/');
      const thumb = isImg ? `<img src="${URL.createObjectURL(file)}" alt="" />` : '';
      return `
        <div class="attachment-chip">
          ${thumb}
          <span title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</span>
          <button type="button" class="chip-remove" onclick="removePendingFile(${idx})">&times;</button>
        </div>`;
    })
    .join('');
}

// Create Post (saves to Master Drive + User's Own Drive if connected!)
async function publishPost() {
  const contentInput = document.getElementById('postContent');
  let content = contentInput.value.trim();
  if (content && window.banglaTypingEnabled && window.banglaTyping) {
    content = window.banglaTyping.convertFullTextToBangla(content);
  }
  if (!content && pendingFiles.length === 0) {
    showToast('Please write something or attach a photo, video, audio, or file.');
    return;
  }

  const btn = document.getElementById('publishPostBtn');
  btn.disabled = true;
  btn.textContent = 'Saving...';

  try {
    const masterDriveMediaMeta = [];
    const personalDriveMediaMeta = [];
    const masterCloudOn = window.banglaBookDrive.master.isConnected();
    const personalSlot = window.banglaBookDrive.getPersonalSlot(
      appData.profile.id,
      appData.profile.username
    );
    const personalCloudOn = personalSlot.isConnected();

    if (pendingFiles.length > 0) {
      for (const file of pendingFiles) {
        if (masterCloudOn) {
          masterDriveMediaMeta.push((await window.banglaBookDrive.master.uploadMediaFile(file)) || {});
        } else {
          masterDriveMediaMeta.push({});
        }
        if (personalCloudOn) {
          personalDriveMediaMeta.push((await personalSlot.uploadMediaFile(file)) || {});
        } else {
          personalDriveMediaMeta.push({});
        }
      }
    }

    const form = new FormData();
    form.append('content', content);
    form.append('savedToPersonalDrive', personalCloudOn ? 'true' : 'false');
    form.append('masterDriveMediaMeta', JSON.stringify(masterDriveMediaMeta));
    form.append('personalDriveMediaMeta', JSON.stringify(personalDriveMediaMeta));
    for (const file of pendingFiles) form.append('files', file);
    const personalOnlyCb = document.getElementById('postPersonalOnlyCheckbox');
    if (personalOnlyCb && personalOnlyCb.checked) {
      form.append('personalOnly', 'true');
    }

    const res = await apiFetch('/api/posts', { method: 'POST', body: form });
    const json = await res.json();
    if (!res.ok) {
      if (handleAiBlockResponse(json)) return;
      throw new Error(json.error || 'Could not publish post');
    }

    appData = json.data;
    contentInput.value = '';
    pendingFiles = [];
    renderAttachmentPreview();
    renderAll();

    await autoSyncCloudDrives();
    const personalStatus = getPersonalDriveStatus();
    logActivity(
      personalStatus.connected
        ? `Saved post to Master Drive + ${appData.profile.name}'s Drive`
        : 'Saved post to Master All-Users Drive'
    );
    showToast(
      personalStatus.connected
        ? 'Post submitted for Admin Review! Saved to Master Drive & Your Own Google Drive.'
        : 'Post submitted for Admin Review! Once approved by Admin, payment & post will be published.'
    );
  } catch (err) {
    showToast(err.message);
    alert(`Could not publish post:\n\n${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Publish Post';
  }
}

// Like, Dislike (Strict Rule: Once per lifetime per post), Comment, Share
async function toggleLike(postId) {
  const res = await apiFetch(`/api/posts/${encodeURIComponent(postId)}/like`, { method: 'POST' });
  const json = await res.json();
  if (res.ok) {
    appData = json.data;
    renderAll();
    await autoSyncCloudDrives();
    showToast('Liked! (Locked for lifetime on this post)');
  } else {
    showToast(json.error || 'You have already reacted to this post.');
  }
}

async function toggleDislike(postId) {
  const res = await apiFetch(`/api/posts/${encodeURIComponent(postId)}/dislike`, { method: 'POST' });
  const json = await res.json();
  if (res.ok) {
    appData = json.data;
    renderAll();
    await autoSyncCloudDrives();
    showToast('Disliked! (Locked for lifetime on this post)');
  } else {
    showToast(json.error || 'You have already reacted to this post.');
  }
}

function toggleComments(postId) {
  if (openCommentsSet.has(postId)) openCommentsSet.delete(postId);
  else openCommentsSet.add(postId);
  renderAll();
  updateAuthUI();
}

function closeLoginOverlay() {
  const overlay = document.getElementById('loginOverlay');
  if (overlay) overlay.classList.add('hidden');
}

function updateAuthUI() {
  const overlay = document.getElementById('loginOverlay');
  const authBtn = document.getElementById('authActionBtn');
  if (authBtn) {
    authBtn.textContent = isLoggedIn ? 'Logout' : 'Login';
    authBtn.title = isLoggedIn ? 'Logout from BANGLA BOOK' : 'Login to BANGLA BOOK';
  }
  if (overlay) {
    overlay.classList.toggle('hidden', isLoggedIn);
  }
  if (!isLoggedIn && appData && appData.users) {
    const pills = document.getElementById('quickLoginUsers');
    if (pills) {
      pills.innerHTML = appData.users
        .map(
          (u) =>
            `<button type="button" class="pill" onclick="quickLoginUser('${escapeHtml(u.id)}')">${escapeHtml(u.name)}</button>`
        )
        .join('');
    }
  }
}

async function handleAuthButton() {
  if (isLoggedIn) {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch (_) {}
    isLoggedIn = false;
    authToken = '';
    localStorage.setItem('bb_session_logged_in', 'false');
    localStorage.removeItem('bb_auth_token');
    updateAuthUI();
    showToast('Logged out of BANGLA BOOK.');
  } else {
    updateAuthUI();
  }
}

async function quickLoginUser(userId) {
  activeUserId = userId;
  isLoggedIn = true;
  localStorage.setItem('bb_active_user_id', activeUserId);
  localStorage.setItem('bb_session_logged_in', 'true');
  await loadInitial();
  showToast(`Welcome back, ${appData.profile.name}!`);
}

async function submitComment(e, postId) {
  e.preventDefault();
  const input = e.target.querySelector('input');
  let text = input.value.trim();
  if (!text) return;
  if (window.banglaTypingEnabled && window.banglaTyping) {
    text = window.banglaTyping.convertFullTextToBangla(text);
  }

  const res = await apiFetch(`/api/posts/${encodeURIComponent(postId)}/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  const json = await res.json();
  if (res.ok) {
    appData = json.data;
    openCommentsSet.add(postId);
    renderAll();
    await autoSyncCloudDrives();
    logActivity('Comment synced');
  } else if (!handleAiBlockResponse(json)) {
    showToast(json.error || 'Could not post comment.');
  }
}

function openShareModal(postId) {
  shareTargetPostId = postId;
  document.getElementById('shareNoteInput').value = '';
  document.getElementById('shareModal').classList.remove('hidden');
}

function closeShareModal() {
  document.getElementById('shareModal').classList.add('hidden');
  shareTargetPostId = null;
}

function getShareTargetPayload() {
  const post = (appData && appData.posts || []).find((p) => p.id === shareTargetPostId);
  const url = `${window.location.origin}/?post=${encodeURIComponent(shareTargetPostId || '')}`;
  const text = post
    ? `BANGLA BOOK post by ${post.authorName}: "${post.content || 'Check out this post!'}"\n${url}`
    : `Check out BANGLA BOOK: ${url}`;
  return { post, url, text };
}

async function recordExternalShare() {
  if (!shareTargetPostId) return;
  const res = await apiFetch(`/api/posts/${encodeURIComponent(shareTargetPostId)}/share`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ repostToFeed: false }),
  });
  if (res.ok) {
    const json = await res.json();
    appData = json.data;
    renderAll();
    await autoSyncCloudDrives();
  }
}

async function sharePostToWhatsApp() {
  const { text } = getShareTargetPayload();
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  await recordExternalShare();
  closeShareModal();
  showToast('Opened WhatsApp share!');
}

async function sharePostToEmail() {
  const { post, text } = getShareTargetPayload();
  const subject = post ? `BANGLA BOOK Post by ${post.authorName}` : 'Shared from BANGLA BOOK';
  window.location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
  await recordExternalShare();
  closeShareModal();
  showToast('Opened Email share!');
}

async function sharePostToFacebook() {
  const { url } = getShareTargetPayload();
  window.open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`, '_blank', 'noopener');
  await recordExternalShare();
  closeShareModal();
  showToast('Opened Facebook share!');
}

async function sharePostToLinkedIn() {
  const { url } = getShareTargetPayload();
  window.open(`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`, '_blank', 'noopener');
  await recordExternalShare();
  closeShareModal();
  showToast('Opened LinkedIn share!');
}

async function sharePostToInstagram() {
  const { text, url } = getShareTargetPayload();
  try {
    await navigator.clipboard.writeText(text || url);
  } catch (_) {}
  window.open('https://www.instagram.com/', '_blank', 'noopener');
  await recordExternalShare();
  closeShareModal();
  showToast('Post link copied! Opened Instagram — paste to share.');
}

async function sharePostToTelegram() {
  const { text, url } = getShareTargetPayload();
  window.open(`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  await recordExternalShare();
  closeShareModal();
  showToast('Opened Telegram share!');
}

async function sharePostToTikTok() {
  const { text, url } = getShareTargetPayload();
  try {
    await navigator.clipboard.writeText(text || url);
  } catch (_) {}
  window.open('https://www.tiktok.com/', '_blank', 'noopener');
  await recordExternalShare();
  closeShareModal();
  showToast('Post link copied! Opened TikTok — paste to share.');
}

async function sharePostToTwitter() {
  const { text, url } = getShareTargetPayload();
  window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`, '_blank', 'noopener');
  await recordExternalShare();
  closeShareModal();
  showToast('Opened 𝕏 / Twitter share!');
}

async function sharePostToAnyApp() {
  const { text, url } = getShareTargetPayload();
  if (navigator.share) {
    try {
      await navigator.share({ title: 'BANGLA BOOK', text: text || '', url });
      await recordExternalShare();
      closeShareModal();
      showToast('Shared successfully! 📲');
      return;
    } catch (_) {}
  }
  try {
    await navigator.clipboard.writeText(`${text || ''}\n${url}`.trim());
    showToast('Post text & link copied! Paste into any social app.');
  } catch (_) {
    showToast('Copy manually or pick a social button above.');
  }
  await recordExternalShare();
}

async function copyShareFullText() {
  const { text, url } = getShareTargetPayload();
  const full = `${text || ''}\n\n🔗 ${url}`.trim();
  try {
    await navigator.clipboard.writeText(full);
    showToast('Full post text & link copied! Paste anywhere 📋');
  } catch (_) {
    showToast('Could not copy automatically — please select & copy.');
  }
}

async function copyPostContentQuick(postId) {
  const post = (appData && appData.posts || []).find((p) => p.id === postId);
  if (!post) return;
  const url = `${window.location.origin}/?post=${encodeURIComponent(post.id)}`;
  const body = `${post.content || ''}\n\nShared from BANGLA BOOK: ${url}`.trim();
  try {
    await navigator.clipboard.writeText(body);
    showToast('Post content & link copied! Ready to paste anywhere 📋');
  } catch (_) {
    showToast('Could not copy automatically — open Share to copy.');
  }
}

async function copyInviteJoinLink() {
  const url = window.location.origin || 'https://bangla-book.onrender.com';
  const inviteText = `Join BANGLA BOOK — Bangladesh's Social Media! Connect, share, chat in English & বাংলা, and earn daily (1 Reel = 10 TK, 1 Picture = 5 TK, Affiliate = 1,000 TK)!\n👉 Join now: ${url}`;
  if (navigator.share) {
    try {
      await navigator.share({ title: "Join BANGLA BOOK", text: inviteText, url });
      showToast('Invite link shared! 🎉');
      return;
    } catch (_) {}
  }
  try {
    await navigator.clipboard.writeText(inviteText);
    showToast('Invite link copied! Paste in WhatsApp, Facebook or Telegram to invite anyone 🎉');
  } catch (_) {
    showToast(`Share this link: ${url}`);
  }
}

let feedVoiceRec = null;
function toggleFeedVoiceToText() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = document.getElementById('feedVoicePostBtn');
  if (!SR) {
    return showToast('Voice-to-Text works best in Google Chrome or Microsoft Edge.');
  }
  if (feedVoiceRec) {
    try { feedVoiceRec.stop(); } catch (_) {}
    feedVoiceRec = null;
    if (btn) btn.innerHTML = '<span>🎤 Voice</span>';
    return;
  }
  const rec = new SR();
  rec.lang = (typeof banglaTypingEnabled !== 'undefined' && banglaTypingEnabled) ? 'bn-BD' : 'en-US';
  rec.interimResults = false;
  rec.continuous = true;
  feedVoiceRec = rec;
  if (btn) btn.innerHTML = '<span>⏹ Listening...</span>';
  rec.onresult = (event) => {
    const ta = document.getElementById('postContent');
    if (!ta) return;
    let added = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      if (event.results[i].isFinal) added += event.results[i][0].transcript + ' ';
    }
    if (added) {
      ta.value = `${ta.value}${ta.value && !ta.value.endsWith(' ') ? ' ' : ''}${added.trim()}`;
      ta.focus();
    }
  };
  rec.onend = () => {
    feedVoiceRec = null;
    if (btn) btn.innerHTML = '<span>🎤 Voice</span>';
  };
  rec.onerror = () => {
    feedVoiceRec = null;
    if (btn) btn.innerHTML = '<span>🎤 Voice</span>';
    showToast('Microphone permission needed for Voice typing.');
  };
  rec.start();
}

function shareProfileToWhatsApp() {
  const name = appData && appData.profile ? appData.profile.name : 'My Profile';
  const text = `Connect with ${name} on BANGLA BOOK: ${window.location.origin}`;
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  showToast('Opened WhatsApp share!');
}

function shareProfileToEmail() {
  const name = appData && appData.profile ? appData.profile.name : 'My Profile';
  const subject = `Connect with ${name} on BANGLA BOOK`;
  const body = `Hi,\n\nCheck out my profile and posts on BANGLA BOOK:\n${window.location.origin}`;
  window.location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  showToast('Opened Email share!');
}

function openSocialModal() {
  const links = (appData && appData.profile && appData.profile.socialLinks) || {};
  document.getElementById('socialFacebookInput').value = links.facebook || '';
  document.getElementById('socialInstagramInput').value = links.instagram || '';
  document.getElementById('socialLinkedInInput').value = links.linkedin || '';
  document.getElementById('socialConnectModal').classList.remove('hidden');
}

function closeSocialModal() {
  document.getElementById('socialConnectModal').classList.add('hidden');
}

function handleSocialButton(platform) {
  const links = (appData && appData.profile && appData.profile.socialLinks) || {};
  if (links[platform]) {
    window.open(links[platform], '_blank', 'noopener');
  } else {
    openSocialModal();
  }
}

async function copyShareLink() {
  if (!shareTargetPostId) return;
  const link = `${window.location.origin}/?post=${encodeURIComponent(shareTargetPostId || '')}`;
  try {
    await navigator.clipboard.writeText(link);
  } catch (_) {}
  const res = await apiFetch(`/api/posts/${encodeURIComponent(shareTargetPostId)}/share`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ repostToFeed: false }),
  });
  if (res.ok) {
    const json = await res.json();
    appData = json.data;
    renderAll();
    await autoSyncCloudDrives();
  }
  closeShareModal();
  showToast('Post link copied & share recorded!');
}

async function confirmShareRepost() {
  if (!shareTargetPostId) return;
  const note = document.getElementById('shareNoteInput').value.trim();
  const res = await apiFetch(`/api/posts/${encodeURIComponent(shareTargetPostId)}/share`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ repostToFeed: true, note }),
  });
  if (res.ok) {
    const json = await res.json();
    appData = json.data;
    renderAll();
    await autoSyncCloudDrives();
    logActivity('Shared post to FEED');
    showToast('Shared to FEED!');
  }
  closeShareModal();
}

async function deletePost(postId) {
  const res = await apiFetch(`/api/posts/${encodeURIComponent(postId)}`, { method: 'DELETE' });
  const json = await res.json();
  if (res.ok) {
    appData = json.data;
    renderAll();
    await autoSyncCloudDrives();
    showToast('Post deleted & Central Drive updated.');
  } else {
    showToast(json.error || 'Could not delete post.');
  }
}

// Edit Own Post Modal (Strict Owner Control)
function openEditPostModal(postId) {
  const post = (appData && appData.posts || []).find((p) => p.id === postId);
  if (!post) return;
  if (post.authorId !== appData.profile.id) {
    showToast('Strict Rule: You can only edit your own posts.');
    return;
  }
  editTargetPostId = postId;
  editRemovedMediaIds = [];
  document.getElementById('editPostContent').value = post.content || '';
  document.getElementById('editPostNewFiles').value = '';
  renderEditPostExistingMedia(post);
  document.getElementById('editPostModal').classList.remove('hidden');
}

function renderEditPostExistingMedia(post) {
  const box = document.getElementById('editPostExistingMedia');
  const remaining = (post.media || []).filter((m) => !editRemovedMediaIds.includes(m.id));
  if (!remaining.length) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  box.classList.remove('hidden');
  box.innerHTML = remaining
    .map(
      (m) => `
      <div class="attachment-chip">
        <span>${escapeHtml(m.originalName)}</span>
        <button type="button" class="chip-remove" title="Remove attachment" onclick="markMediaRemoved('${escapeHtml(m.id)}')">&times;</button>
      </div>`
    )
    .join('');
}

function markMediaRemoved(mediaId) {
  if (!editRemovedMediaIds.includes(mediaId)) editRemovedMediaIds.push(mediaId);
  const post = (appData && appData.posts || []).find((p) => p.id === editTargetPostId);
  if (post) renderEditPostExistingMedia(post);
}

function closeEditPostModal() {
  document.getElementById('editPostModal').classList.add('hidden');
  editTargetPostId = null;
  editRemovedMediaIds = [];
}

// View Full Post Details Modal
function openViewPostModal(postId) {
  const post = (appData && appData.posts || []).find((p) => p.id === postId);
  if (!post) return;
  const isMine = post.authorId === appData.profile.id;
  const driveUrl =
    (appConfig && appConfig.masterDriveFolderUrl) ||
    'https://drive.google.com/drive/folders/1_uqBvoGh7iSodBQX0x8x7woOicn4HqNi?usp=sharing';

  const mediaHtml = (post.media || [])
    .map((m) => {
      if (m.category === 'image') {
        return `<img class="post-media-image" loading="lazy" decoding="async" src="${escapeHtml(m.url)}" alt="${escapeHtml(m.originalName)}" />`;
      }
      if (m.category === 'video') {
        return `<video class="post-media-video" controls preload="none" playsinline src="${escapeHtml(m.url)}"></video>`;
      }
      if (m.category === 'audio') {
        return `<audio class="post-media-audio" controls src="${escapeHtml(m.url)}"></audio>`;
      }
      return `<div class="post-file-card"><span>${escapeHtml(m.originalName)}</span><a class="btn btn-outline-red small" href="${escapeHtml(m.url)}" download="${escapeHtml(m.originalName)}">Download</a></div>`;
    })
    .join('');

  document.getElementById('viewPostBody').innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
      <div>
        <strong>${escapeHtml(post.authorName)}</strong> <span class="muted small">${escapeHtml(post.authorUsername || '')}</span>
        <div class="muted small">Posted: ${new Date(post.createdAt).toLocaleString()}${post.editedAt ? ` • Edited: ${new Date(post.editedAt).toLocaleString()}` : ''}</div>
      </div>
      <span class="badge-green">${post.savedToPersonalDrive ? 'Central Drive + User Drive' : 'Central Drive (USER DATA)'}</span>
    </div>
    <div class="post-body-text" style="margin-top:8px;">${escapeHtml(post.content || '')}</div>
    ${mediaHtml ? `<div class="post-media-grid">${mediaHtml}</div>` : ''}
    <div class="modal-footer-actions" style="margin-top:10px;">
      <a class="btn btn-outline-green" href="${escapeHtml(driveUrl)}" target="_blank" rel="noopener">View in Central Drive</a>
      ${isMine ? `<button class="btn btn-red" onclick="closeViewPostModal(); openEditPostModal('${escapeHtml(post.id)}')">Edit My Post</button>` : ''}
      <button class="btn btn-green" onclick="closeViewPostModal()">Close</button>
    </div>
  `;
  document.getElementById('viewPostModal').classList.remove('hidden');
}

function closeViewPostModal() {
  document.getElementById('viewPostModal').classList.add('hidden');
}

// Network Actions
async function declineFriendRequest(memberId) {
  const res = await apiFetch(`/api/network/decline/${encodeURIComponent(memberId)}`, { method: 'POST' });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Could not decline request.');
  if (json.data) appData = json.data;
  renderAll();
  if (typeof renderAddFriendsDirectory === 'function') renderAddFriendsDirectory();
  showToast('Friend request declined.');
}

async function toggleNetwork(memberId) {
  const res = await apiFetch(`/api/network/toggle/${encodeURIComponent(memberId)}`, {
    method: 'POST',
  });
  const json = await res.json();
  if (res.ok) {
    appData = json.data;
    renderAll();
    const modal = document.getElementById('addContactModal');
    if (modal && !modal.classList.contains('hidden')) {
      renderAddFriendsDirectory();
    }
    await autoSyncCloudDrives();
    const mName = (json.member && json.member.name) || 'user';
    if (json.status === 'requested') {
      showToast(`Friend request sent! ⏳ Waiting for ${mName} to accept.`);
    } else if (json.status === 'accepted') {
      showToast(`🎉 Accepted! You and ${mName} are now friends!`);
    } else if (json.status === 'cancelled') {
      showToast('Friend request cancelled.');
    } else {
      showToast(
        json.connected || (json.member && json.member.connected)
          ? `Friend connected!`
          : `Removed ${mName} from Friends`
      );
    }
  } else {
    showToast(json.error || 'Could not update friend connection.');
  }
}

function renderAddFriendsDirectory() {
  const listEl = document.getElementById('allUsersFriendList');
  if (!listEl || !appData) return;
  const q = (document.getElementById('addFriendSearchInput')?.value || '').trim().toLowerCase();
  const isAdminSession = Boolean(adminToken);

  const rawPeople = (appData.network || []).slice();
  const notConnected = rawPeople.filter((m) => !m.connected);
  const alreadyConnected = rawPeople.filter((m) => m.connected);

  // Regular users see max 10 NEW users per day; Admin sees all users
  let people = isAdminSession
    ? rawPeople
    : [...getDailyNewUsersSlice(notConnected, 10), ...alreadyConnected];

  if (q) {
    people = people.filter(
      (m) =>
        (m.name || '').toLowerCase().includes(q) ||
        (m.username || '').toLowerCase().includes(q) ||
        (m.role || '').toLowerCase().includes(q) ||
        (m.location || '').toLowerCase().includes(q)
    );
  }

  // Sort: people not yet friends first (just like Facebook/WhatsApp Add Friends), then existing friends
  people.sort((a, b) => Number(a.connected) - Number(b.connected));

  if (!people.length) {
    listEl.innerHTML = '<div class="empty-state">No matching users found. You can add a new person below!</div>';
    return;
  }

  listEl.innerHTML = people
    .map(
      (m) => `
      <div class="friend-dir-row">
        <div class="friend-dir-info">
          ${renderAvatarHtml('', m.name, m.color)}
          <div class="friend-dir-meta">
            <span class="friend-dir-name">${escapeHtml(m.name)} <span class="muted small">${escapeHtml(m.username || '')}</span></span>
            <span class="muted small">${escapeHtml(m.role)} • ${escapeHtml(m.location)}</span>
          </div>
        </div>
        <button class="btn ${m.connected ? 'btn-outline-red' : 'btn-green'}" onclick="toggleNetwork('${escapeHtml(m.id)}')">
        ${m.connected ? 'Friends ✓ (Remove)' : m.requestReceived ? '✅ Accept Request' : m.requestSent ? '⏳ Request Sent (Cancel)' : '+ Add Friend'}
        </button>
        ${m.requestReceived ? `<button class="btn btn-red small" style="padding:6px 10px;font-size:0.78rem;margin-left:4px;" onclick="declineFriendRequest('${escapeHtml(m.id)}')">✕</button>` : ''}
      </div>`
    )
    .join('');
}

function openAddContactModal() {
  const form = document.getElementById('addContactForm');
  if (form) form.reset();
  const searchEl = document.getElementById('addFriendSearchInput');
  if (searchEl) searchEl.value = '';
  renderAddFriendsDirectory();
  document.getElementById('addContactModal').classList.remove('hidden');
}

function closeAddContactModal() {
  document.getElementById('addContactModal').classList.add('hidden');
}

// Settings Modal
function openSettingsModal() {
  document.getElementById('prefShowDriveBadges').checked = Boolean(userPrefs.showDriveBadges);
  document.getElementById('prefAutoSyncDrive').checked = Boolean(userPrefs.autoSyncDrive);
  document.getElementById('prefDefaultFilter').value = userPrefs.defaultFilter || 'all';
  document.getElementById('settingsModal').classList.remove('hidden');
}

function closeSettingsModal() {
  document.getElementById('settingsModal').classList.add('hidden');
}

function updateIncomePolicyStats() {
  if (appData && appData.profile) {
    const p = appData.profile;
    const wallet = p.powerWallet || { bdt: 0, usd: 0 };
    const myPosts = (appData.posts || []).filter((post) => post.authorId === p.id);
    const totalLikes = myPosts.reduce((sum, post) => sum + (post.likes ? post.likes.length : 0), 0);
    const friendsCount = (appData.network || []).filter((m) => m.connected).length;
    const uEl = document.getElementById('policyUserName');
    if (uEl) uEl.textContent = `${p.name} (${p.username})`;
    const bdtEl = document.getElementById('policyBdtBalance');
    if (bdtEl) bdtEl.textContent = `৳${Number(wallet.bdt || 0).toLocaleString()} BDT`;
    const usdEl = document.getElementById('policyUsdBalance');
    if (usdEl) usdEl.textContent = `$${Number(wallet.usd || 0).toFixed(2)} USD`;
    const pEl = document.getElementById('policyPostsCount');
    if (pEl) pEl.textContent = `${myPosts.length} Posts`;
    const lEl = document.getElementById('policyLikesCount');
    if (lEl) lEl.textContent = `${totalLikes} Likes`;
    const fEl = document.getElementById('policyFriendsCount');
    if (fEl) fEl.textContent = `${friendsCount} Friends`;
  }
}

const POWER_JOB_CATEGORIES = [
  'PRODUCT & SERVICE SELLING',
  'MASSBD AFFILIATE JOBS',
  'TRAINING PROGRAM',
  'STUDENT CONSULTANCY',
  'SOFTWARE DEVELOPMENT',
  'LAND & FLAT SELLING',
  'ONLINE BUSINESS',
  'POUND INCOME (Training Mandatory)',
  'CONTENT WRITING',
  'E-BOOK & AUDIO BOOK MAKING',
  'ONLINE TUTORING',
  'FIXED INCOME ONLINE JOBS',
];

function renderPowerJobsGrid() {
  const grid = document.getElementById('powerJobsGrid');
  if (!grid || grid.dataset.rendered === 'true') return;
  grid.innerHTML = POWER_JOB_CATEGORIES.map((job) => {
    const msg = encodeURIComponent(
      `Hello, I want to APPLY NOW for "${job}" from BANGLA BOOK POWER page.`
    );
    return `
      <div class="job-cat-card">
        <span class="job-cat-title">${escapeHtml(job)}</span>
        <a class="job-apply-btn" href="https://wa.me/8801758871568?text=${msg}" target="_blank" rel="noopener">
          Apply Now
        </a>
      </div>`;
  }).join('');
  grid.dataset.rendered = 'true';
}

const POWER_INCOME_OPTIONS = [
  '1. ADD POSTING AND INCOME',
  '2. REEL POSTING',
  '3. EDU CONTENT POSTING',
  '4. REFEREE ADDING AND INCOME',
  '5. TRAINING POSTING AND INCOME',
  '6. FOOD ITEM ADD POSTING AND INCOME',
  '7. VIRTUAL ASSET SELLING AND INCOME',
  '8. OWN SKILLS SELLING AND INCOME',
  '9. LEARNING CONTENT SELLING AND INCOME',
  '10. WATCH VIDEO AND EARN MONEY',
  'AND OTHERS ..................',
];

function renderPowerIncomeOptionsGrid() {
  const grid = document.getElementById('powerIncomeOptionsGrid');
  if (!grid || grid.dataset.rendered === 'true') return;
  const targetUrl = 'https://massbd.org/job-training/';
  grid.innerHTML = POWER_INCOME_OPTIONS.map(
    (opt) => `
      <div class="job-cat-card">
        <a href="${targetUrl}" target="_blank" rel="noopener" class="job-cat-title" style="text-decoration:none;color:var(--text-main);">
          ${escapeHtml(opt)}
        </a>
        <a class="job-apply-btn" href="${targetUrl}" target="_blank" rel="noopener">
          Open
        </a>
      </div>`
  ).join('');
  grid.dataset.rendered = 'true';
}

function openIncomePolicyPage() {
  updateIncomePolicyStats();
  renderPowerJobsGrid();
  renderPowerIncomeOptionsGrid();
  renderPowerOfficialPosts();
  renderPowerReferralAndWithdraw();
  navigate('income');
  showToast('START WORKING AND INCOME DAILY — FOR DETAILS: WHATSAPP +8801758871568');
}

// Capture ?ref=USER_ID from URL so anyone joining via a referral link is auto-credited
(function captureReferralFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const ref = params.get('ref');
    if (ref && ref.trim()) {
      localStorage.setItem('bb_ref_user_id', ref.trim());
    }
  } catch (_) {}
})();

async function renderPowerReferralAndWithdraw() {
  const profile = appData && appData.profile;
  if (!profile) return;
  const origin = window.location.origin || 'https://bangla-book.onrender.com';
  const refUrl = `${origin}/?ref=${encodeURIComponent(profile.id)}`;
  const inp = document.getElementById('powerReferralLinkInput');
  const qrImg = document.getElementById('powerReferralQrImg');
  const qrDl = document.getElementById('powerReferralQrDownload');
  const balBadge = document.getElementById('powerWithdrawBalanceBadge');
  if (inp) inp.value = refUrl;
  const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=260x260&data=${encodeURIComponent(refUrl)}`;
  if (qrImg) qrImg.src = qrUrl;
  if (qrDl) qrDl.href = qrUrl;
  const localBal = Number((profile.powerWallet && profile.powerWallet.bdt) || 0);
  if (balBadge) balBadge.textContent = `Available: ৳${localBal.toFixed(2)} BDT`;

  try {
    const res = await apiFetch('/api/withdraw/my');
    if (!res.ok) return;
    const json = await res.json();
    const countBadge = document.getElementById('powerReferralCountBadge');
    if (countBadge) countBadge.textContent = `👥 ${Number(json.referralCount || 0)} Members Joined`;
    if (balBadge) balBadge.textContent = `Available: ৳${Number(json.balanceBdt || 0).toFixed(2)} BDT`;
    const listEl = document.getElementById('powerWithdrawHistoryList');
    if (listEl) {
      const items = json.requests || [];
      listEl.innerHTML = items.length
        ? items
            .map(
              (w) => `
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;padding:8px 12px;border:1.5px solid var(--line-subtle);border-radius:10px;background:var(--bg-canvas);">
              <div class="small">
                <strong>${escapeHtml(w.method)}</strong> • ${escapeHtml(w.accountNumber)} • <strong style="color:var(--bb-green);">৳${Number(w.amountBdt).toFixed(2)}</strong>
                <div class="muted" style="font-size:0.74rem;">${new Date(w.createdAt).toLocaleString()}</div>
              </div>
              <span class="${w.status === 'paid' ? 'status-badge-active' : w.status === 'rejected' ? 'status-badge-restricted' : 'tag-green'}">
                ${w.status === 'paid' ? '✅ PAID' : w.status === 'rejected' ? '❌ REFUNDED' : '⏳ PENDING'}
              </span>
            </div>`
            )
            .join('')
        : '<div class="small muted">No withdrawal requests yet.</div>';
    }
  } catch (_) {}
}

async function copyReferralLink() {
  const inp = document.getElementById('powerReferralLinkInput');
  const url = inp ? inp.value : window.location.origin;
  const text = `Join BANGLA BOOK — Bangladesh's Social Media! Earn daily (1 Reel = 10 TK, 1 Picture = 5 TK, Affiliate = 1,000 TK)!\n👉 ${url}`;
  try {
    await navigator.clipboard.writeText(text);
    showToast('Referral link copied! Share to earn 5 TK/member & 1,000 TK affiliate! 🎉');
  } catch (_) {
    showToast(`Copy your link: ${url}`);
  }
}

async function shareReferralLink() {
  const inp = document.getElementById('powerReferralLinkInput');
  const url = inp ? inp.value : window.location.origin;
  const text = `Join BANGLA BOOK using my referral link & start earning daily!`;
  if (navigator.share) {
    try {
      await navigator.share({ title: 'Join BANGLA BOOK', text, url });
      return;
    } catch (_) {}
  }
  copyReferralLink();
}

async function submitWithdrawRequest(e) {
  e.preventDefault();
  const method = document.getElementById('wdMethod').value;
  const accountNumber = document.getElementById('wdAccountNumber').value.trim();
  const amountBdt = Number(document.getElementById('wdAmountBdt').value || 0);
  const note = document.getElementById('wdNote').value.trim();
  const res = await apiFetch('/api/withdraw/request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ method, accountNumber, amountBdt, note }),
  });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Could not submit withdrawal request.');
  if (json.data) {
    appData = json.data;
    renderAll();
  }
  document.getElementById('powerWithdrawForm').reset();
  renderPowerReferralAndWithdraw();
  showToast(`✅ ${method} withdraw request for ৳${amountBdt.toFixed(2)} submitted!`);
}

function openSkillsPage() {
  navigate('skills');
  showToast('Redirecting to MASSBD Training Hub...');
  window.open('https://massbd.org/massbd-training-hub/', '_blank', 'noopener');
}

function openPointsModal() {
  if (!appData || !appData.profile) return;
  const p = appData.profile;
  const w = p.powerWallet || { bdt: 0, points: 0 };
  const pts = Math.floor(Number(w.points || 0));
  const bdt = Number(w.bdt || 0);

  document.getElementById('modalPointsTotal').textContent = `⭐ ${pts.toLocaleString()} Points`;
  document.getElementById('modalBdtTotal').textContent = `৳${bdt.toFixed(2)} BDT`;
  const input = document.getElementById('redeemPointsInput');
  if (input) input.value = pts >= 10 ? Math.floor(pts / 10) * 10 : '';

  const withdrawText = encodeURIComponent(
    `BANGLA BOOK Withdrawal Request: Name: ${p.name}, Email/Mobile: ${p.email || p.whatsapp || p.username}, Balance: ${bdt.toFixed(2)} BDT`
  );
  const smsBtn = document.getElementById('withdrawSmsBtn');
  const waBtn = document.getElementById('withdrawWaBtn');
  if (smsBtn) smsBtn.href = `sms:+8801758871568?body=${withdrawText}`;
  if (waBtn) waBtn.href = `https://wa.me/8801758871568?text=${withdrawText}`;

  const list = document.getElementById('myRedemptionsList');
  const items = appData.myRedemptions || [];
  if (list) {
    list.innerHTML = items.length
      ? items
          .map(
            (r) => `
          <div class="friend-dir-row">
            <div class="friend-dir-meta">
              <span class="friend-dir-name">-${r.pointsConverted} Pts → <strong style="color:var(--bb-green);">+৳${Number(r.bdtAdded).toFixed(2)} BDT</strong></span>
              <span class="muted small">${new Date(r.createdAt).toLocaleString()}</span>
            </div>
            <span class="${r.adminStatus === 'approved' ? 'status-badge-active' : r.adminStatus === 'rejected' ? 'status-badge-blocked' : 'status-badge-restricted'}">${escapeHtml(r.adminStatus.toUpperCase())}</span>
          </div>`
          )
          .join('')
      : '<div class="empty-state">No conversions yet. Earn points by Likes, Comments, and Shares, then click Redeem!</div>';
  }
  document.getElementById('pointsModal').classList.remove('hidden');
}

function closePointsModal() {
  document.getElementById('pointsModal').classList.add('hidden');
}

function fillMaxRedeemPoints() {
  const pts = Math.floor(Number((appData && appData.profile && appData.profile.powerWallet && appData.profile.powerWallet.points) || 0));
  const max10 = Math.floor(pts / 10) * 10;
  document.getElementById('redeemPointsInput').value = max10 > 0 ? max10 : 10;
}

function showUserPointsInfo() {
  openPointsModal();
}

function toggleOthersDropdown() {
  const menu = document.getElementById('othersDropdownMenu');
  const arrow = document.getElementById('othersArrow');
  if (!menu) return;
  const isHidden = menu.classList.toggle('hidden');
  if (arrow) arrow.textContent = isHidden ? '▾' : '▴';
}

const EDUCATION_CONTENT_BUTTONS = [
  'HSC',
  'O LEVEL',
  'A LEVEL',
  'ENGLISH VERSION',
  'NU CHEMISTRY',
  'IELTS AND PTE',
  'PHONETICS',
  'OTHERS',
];

const EDUCATION_OPTIONS_BN = [
  '১) টিউটর প্রয়োজন (Tutor)',
  '২) বই কিনতে চান (Buy Books)',
  '৩) বই বিক্রি করতে চান (Sell Books)',
  '৪) অডিও বুক খুঁজছেন (Audio Books)',
  '৫) টিউটরিং জব খুঁজছেন (Tutoring Jobs)',
  '৬) অনলাইন কোর্স খুঁজছেন (Online Course)',
  '৭) অনলাইন ট্রেনিং খুঁজছেন (Online Training)',
  '৮) ট্রেইনার হিসেবে কাজ করতে চান? (Work as Trainer)',
];

function renderEducationOptionsGrid() {
  const coursesGrid = document.getElementById('educationCoursesGrid');
  if (coursesGrid && coursesGrid.dataset.rendered !== 'true') {
    coursesGrid.innerHTML = EDUCATION_CONTENT_BUTTONS.map(
      (course) => `
      <a class="job-cat-card" href="https://www.massbd.org" target="_blank" rel="noopener" style="text-decoration:none;cursor:pointer;">
        <span class="job-cat-title" style="color:var(--bb-green);font-size:0.96rem;">🎓 ${escapeHtml(course)}</span>
        <span class="job-apply-btn">www.massbd.org →</span>
      </a>`
    ).join('');
    coursesGrid.dataset.rendered = 'true';
  }

  const grid = document.getElementById('educationOptionsGrid');
  if (!grid || grid.dataset.rendered === 'true') return;
  grid.innerHTML = EDUCATION_OPTIONS_BN.map((opt) => {
    const waMsg = encodeURIComponent(`Hello, BANGLA BOOK Education: ${opt}`);
    const mailSub = encodeURIComponent(`BANGLA BOOK Education - ${opt}`);
    return `
      <div class="job-cat-card" style="flex-direction:column;align-items:flex-start;gap:8px;">
        <span class="job-cat-title" style="font-size:0.95rem;">${escapeHtml(opt)}</span>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <a class="job-apply-btn" href="https://wa.me/8801758871568?text=${waMsg}" target="_blank" rel="noopener">
            WhatsApp: +8801758871568
          </a>
          <a class="admin-mini-btn" href="mailto:massbd6666@gmail.com?subject=${mailSub}" style="text-decoration:none;">
            Email: massbd6666@gmail.com
          </a>
          <a class="admin-mini-btn" href="https://www.massbd.org" target="_blank" rel="noopener" style="text-decoration:none;">
            www.massbd.org
          </a>
        </div>
      </div>`;
  }).join('');
  grid.dataset.rendered = 'true';
}

const SOFTWARE_SOLUTIONS_LIST = [
  { icon: '🏢', name: 'ERP Software', desc: 'Complete Enterprise Resource Planning — HR, Inventory, Accounts & Billing.' },
  { icon: '✍️', name: 'Content Writing Software', desc: 'AI-powered article, blog, SEO & Bangla/English content generation tool.' },
  { icon: '🩺', name: 'Doctor AI Software', desc: 'Smart AI assistant for symptom check, prescriptions & clinical support.' },
  { icon: '🏥', name: 'e_Doctor Software', desc: 'Online doctor appointment, telemedicine & digital patient management.' },
  { icon: '📝', name: 'e_Proshnobank Software', desc: 'Digital question bank, MCQ exam system & instant result analytics.' },
  { icon: '🏪', name: 'Retail Software', desc: 'POS billing, barcode, stock tracking & daily sales reporting.' },
  { icon: '🤖', name: 'Personal AI Agent', desc: 'Smart personal assistant for chat, scheduling, tasks & daily automation.' },
  { icon: '🏛️', name: 'Company AI Agent', desc: '24/7 customer support, lead handling & internal workflow AI agent.' },
  { icon: '⚙️', name: 'Company Automation', desc: 'End-to-end business process, CRM, SMS/email & report automation.' },
  { icon: '🎓', name: 'AI Tutor Software', desc: 'Personalized 24/7 AI tutoring for HSC, O/A Level, IELTS & skills.' },
  { icon: '🎧', name: 'Audio Book Selling Software', desc: 'Complete platform to upload, stream & sell audiobooks online.' },
  { icon: '🎬', name: 'Video Book Selling Software', desc: 'Secure video course & video book marketplace with payment integration.' },
  { icon: '💼', name: 'Any Business Software', desc: 'Custom-built web, desktop & mobile software tailored for your business.' },
];

function renderSoftwareSolutionsGrid() {
  const grid = document.getElementById('softwareSolutionsGrid');
  if (!grid || grid.dataset.rendered === 'true') return;
  grid.innerHTML = SOFTWARE_SOLUTIONS_LIST.map((sw) => {
    const msg = encodeURIComponent(
      `Hello, I am interested in "${sw.name}" from BANGLA BOOK Software page.`
    );
    return `
      <div class="job-cat-card" style="flex-direction:column;align-items:flex-start;gap:8px;padding:14px;">
        <div style="display:flex;align-items:center;gap:8px;">
          <span style="font-size:1.35rem;">${sw.icon}</span>
          <span class="job-cat-title" style="font-size:0.98rem;">${escapeHtml(sw.name)}</span>
        </div>
        <p class="small muted" style="margin:0;line-height:1.4;">${escapeHtml(sw.desc)}</p>
        <div style="display:flex;gap:6px;flex-wrap:wrap;width:100%;margin-top:auto;">
          <a class="job-apply-btn" href="https://wa.me/8801758871568?text=${msg}" target="_blank" rel="noopener">
            Order / Demo
          </a>
          <a class="btn btn-outline-green small" style="padding:5px 10px;font-size:0.78rem;" href="https://massbd.org/job-training/" target="_blank" rel="noopener">
            Details →
          </a>
        </div>
      </div>`;
  }).join('');
  grid.dataset.rendered = 'true';
}

function openOthersCategory(category) {
  if (category === 'Marketing') {
    renderMarketingList();
    navigate('marketing');
    return;
  }
  if (category === 'Education') {
    renderEducationOptionsGrid();
    navigate('education');
    return;
  }
  if (category === 'Business') {
    navigate('business');
    return;
  }
  if (category === 'Software') {
    renderSoftwareSolutionsGrid();
    navigate('software');
    return;
  }
  const icons = {
    Marketing: '📣',
    Education: '📚',
    Training: '🎯',
    Business: '💼',
    Software: '💻',
  };
  const icon = icons[category] || '📂';
  const titleEl = document.getElementById('othersPageTitle');
  const badgeEl = document.getElementById('othersPageBadge');
  const waBtn = document.getElementById('othersWhatsAppBtn');
  if (titleEl) titleEl.textContent = `${icon} ${category}`;
  if (badgeEl) badgeEl.textContent = `BANGLA BOOK — ${category.toUpperCase()}`;
  if (waBtn) {
    const msg = encodeURIComponent(
      `Hello, I want to contribute to BANGLA BOOK (${category} section)!`
    );
    waBtn.href = `https://wa.me/8801758871568?text=${msg}`;
  }
  navigate('others');
}

// Admin Panel Functions
async function openAdminModal() {
  document.getElementById('adminErrorMsg').textContent = '';
  const am = document.getElementById('adminModal');
  if (am) {
    am.style.display = '';
    am.classList.remove('hidden');
  }
  if (adminToken) {
    const ok = await loadAdminUsers();
    if (ok) {
      document.getElementById('adminLoginForm').classList.add('hidden');
      document.getElementById('adminUsersSection').classList.remove('hidden');
      return;
    }
    adminToken = '';
    localStorage.removeItem('bb_admin_token');
  }
  document.getElementById('adminLoginForm').classList.remove('hidden');
  document.getElementById('adminUsersSection').classList.add('hidden');
}

function closeAdminModal() {
  const m = document.getElementById('adminModal');
  if (m) {
    m.classList.add('hidden');
    m.style.display = 'none';
  }
}

function goToFeedFromAdmin() {
  closeAdminModal();
  if (typeof switchPage === 'function') {
    switchPage('common');
  } else {
    document.querySelectorAll('.page-section').forEach((s) => s.classList.remove('active'));
    const feed = document.getElementById('page-common');
    if (feed) feed.classList.add('active');
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Chat Modal: Direct WhatsApp & Telegram messaging to other users
function normalizePhoneForChat(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 11 && digits.startsWith('0')) return `88${digits}`;
  return digits;
}

function openChatModal(preselectUserId = null) {
  const s = document.getElementById('chatSearchInput');
  if (s) s.value = '';
  renderChatUsersList();
  document.getElementById('chatModal').classList.remove('hidden');

  const targetId = preselectUserId || activeMessengerPeerId || (appData && appData.network && appData.network[0] && appData.network[0].id);
  if (targetId) selectMessengerPeer(targetId);

  clearInterval(messengerPollTimer);
  messengerPollTimer = setInterval(() => {
    if (activeMessengerPeerId && !document.getElementById('chatModal').classList.contains('hidden')) {
      loadMessengerThread(activeMessengerPeerId, false);
    }
  }, 4000);
}

function closeChatModal() {
  document.getElementById('chatModal').classList.add('hidden');
  clearInterval(messengerPollTimer);
  messengerPollTimer = null;
}

async function selectMessengerPeer(peerId) {
  activeMessengerPeerId = peerId;
  renderChatUsersList();
  const isGroup = String(peerId || '').startsWith('grp-');
  const header = document.getElementById('messengerThreadHeader');
  if (isGroup) {
    const grp = (appData && appData.chatGroups || []).find((g) => g.id === peerId);
    if (!grp) return;
    const myId = (appData.profile && appData.profile.id) || '';
    const isAdmin = String((appData.profile && appData.profile.email) || '').toLowerCase() === 'mrahaman27@gmail.com';
    const canDelete = grp.createdBy === myId || isAdmin;
    const memberCount = Array.isArray(grp.memberIds) ? grp.memberIds.length : 1;
    header.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;">
        <div class="avatar" style="background:linear-gradient(135deg,#006A4E,#1D4ED8);color:#fff;font-size:18px;display:flex;align-items:center;justify-content:center;">👥</div>
        <div>
          <strong>${escapeHtml(grp.name)}</strong>
          <div class="small muted">👥 Group Chat • ${memberCount} members</div>
        </div>
      </div>
      <div class="admin-action-bar">
        ${canDelete ? `<button type="button" class="social-btn" style="background:#dc2626;color:#fff;padding:4px 10px;font-size:0.75rem;" onclick="deleteChatGroup('${escapeHtml(grp.id)}')">🗑️ Delete Group</button>` : ''}
      </div>`;
    document.getElementById('messengerSendForm').classList.remove('hidden');
    const bnBtn = document.getElementById('messengerBanglaBtn');
    if (bnBtn) {
      bnBtn.classList.toggle('active', Boolean(window.banglaTypingEnabled));
      bnBtn.textContent = window.banglaTypingEnabled ? 'বাংলা' : 'EN';
    }
    await loadMessengerThread(peerId, true);
    return;
  }
  const peer = (appData && appData.network || []).find((m) => m.id === peerId);
  if (!peer) return;

  const rawUserPeer = (appData && appData.users || []).find((u) => u.id === peerId) || {};
  const peerPhone = String(peer.whatsapp || rawUserPeer.whatsapp || '').trim();
  const safePeerPhone = escapeHtml(peerPhone);
  const peerTg = String(peer.telegram || rawUserPeer.telegram || '').trim();
  const peerFb = String(peer.facebookHandle || rawUserPeer.facebookHandle || '').trim();
  const peerX = String(peer.xHandle || rawUserPeer.xHandle || '').trim();
  const peerIg = String(peer.instagramHandle || rawUserPeer.instagramHandle || '').trim();
  const peerLastSeen = String(peer.lastSeenAt || rawUserPeer.lastSeenAt || rawUserPeer.lastLoginAt || '').trim();
  const peerOnlineNow = peer.isOnline || (peerLastSeen && Date.now() - new Date(peerLastSeen).getTime() < 5 * 60 * 1000);
  const peerPresenceHtml = peerOnlineNow
    ? '<span style="color:#16A34A;font-weight:700;">🟢 Online now</span>'
    : `<span style="color:#6B7280;font-weight:600;">⚪ Last seen: ${escapeHtml(peerLastSeen ? formatLastSeenLabel(peerLastSeen) : 'Offline')}</span>`;
  header.innerHTML = `
    <div style="display:flex;align-items:center;gap:10px;">
      <div class="online-avatar-wrap">
        ${renderAvatarHtml('', peer.name, peer.color)}
        ${peerOnlineNow ? '<span class="online-avatar-dot"></span>' : ''}
      </div>
      <div>
        <strong>${escapeHtml(peer.name)}</strong>
        <div class="small muted">${peerPresenceHtml} • ${escapeHtml(peer.username || '')}</div>
      </div>
    </div>
    <div class="admin-action-bar" style="flex-wrap:wrap;gap:5px;">
      <button type="button" class="social-btn" style="background:#0f766e;color:#fff;padding:4px 9px;font-size:0.74rem;font-weight:800;" onclick="openEditMySocialLinks()" title="Add or edit your own personal WA / TG / FB / X / IG links">🔗 My Links</button>
      <button type="button" class="social-btn" style="background:#006A4E;color:#fff;padding:4px 10px;font-size:0.74rem;font-weight:800;" onclick="callUserMobile('${safePeerPhone}', '${escapeHtml(peer.name)}')" title="Direct Mobile Call">📞 Call</button>
      <button type="button" class="social-btn" style="background:#16A34A;color:#fff;padding:4px 10px;font-size:0.74rem;font-weight:800;" onclick="callUserWhatsApp('${safePeerPhone}', '${escapeHtml(peer.name)}')" title="WhatsApp Call / Chat">🟢 WA Call</button>
      <button type="button" class="social-btn" style="background:#1D4ED8;color:#fff;padding:4px 9px;font-size:0.74rem;" onclick="sendChatInvite('${escapeHtml(peer.id)}', '${escapeHtml(peer.name)}')" title="Send chat invite notification">🔔 Invite</button>
      <button type="button" class="social-btn social-wa" style="padding:4px 9px;font-size:0.74rem;" onclick="messageUserWhatsApp('${safePeerPhone}', '${escapeHtml(peer.name)}')">WA</button>
      <button type="button" class="social-btn social-tg" style="padding:4px 9px;font-size:0.74rem;" onclick="messageUserTelegram('${escapeHtml(peerTg)}', '${safePeerPhone}', '${escapeHtml(peer.name)}')">TG</button>
      <button type="button" class="social-btn social-fb" style="padding:4px 9px;font-size:0.74rem;" onclick="messageUserFacebook('${escapeHtml(peerFb)}', '${escapeHtml(peer.name)}')">FB</button>
      <button type="button" class="social-btn social-x" style="padding:4px 9px;font-size:0.74rem;" onclick="messageUserX('${escapeHtml(peerX)}', '${escapeHtml(peer.name)}')">X</button>
      <button type="button" class="social-btn social-ig" style="padding:4px 9px;font-size:0.74rem;" onclick="messageUserInstagram('${escapeHtml(peerIg)}', '${escapeHtml(peer.name)}')">IG</button>
    </div>`;

  document.getElementById('messengerSendForm').classList.remove('hidden');
  const bnBtn = document.getElementById('messengerBanglaBtn');
  if (bnBtn) {
    bnBtn.classList.toggle('active', Boolean(window.banglaTypingEnabled));
    bnBtn.textContent = window.banglaTypingEnabled ? 'বাংলা' : 'EN';
  }
  await loadMessengerThread(peerId, true);
}

async function loadMessengerThread(peerId, scrollToBottom = true) {
  const res = await apiFetch(`/api/messages/${encodeURIComponent(peerId)}`);
  if (!res.ok) return;
  const json = await res.json();
  updateUnreadBadge(json.unreadMessageCount || 0);
  if (appData && appData.unreadBySender && appData.unreadBySender[peerId]) {
    delete appData.unreadBySender[peerId];
    renderChatUsersList();
  }
  renderMessengerMessages(json.messages || [], scrollToBottom);
}

const MESSENGER_EMOJIS = ['😊','😂','😍','❤️','🔥','👏','🎉','👍','🙏','💯','🥰','😎','🥳','🤝','⭐','💰','🇧🇩','💪','✨','😢','🤗','👋','🎊','🏆'];
let messengerSoundEnabled = localStorage.getItem('bb_chat_sound') !== 'off';
let msgManualReactions = JSON.parse(localStorage.getItem('bb_msg_reactions') || '{}');

function toggleMessengerSound() {
  messengerSoundEnabled = !messengerSoundEnabled;
  localStorage.setItem('bb_chat_sound', messengerSoundEnabled ? 'on' : 'off');
  const btn = document.getElementById('messengerSoundToggleBtn');
  if (btn) btn.textContent = messengerSoundEnabled ? '🔊 Sound ON' : '🔇 Muted';
  if (messengerSoundEnabled) playChatSound('pop');
}

function playChatSound(type = 'send') {
  if (!messengerSoundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    const now = ctx.currentTime;
    if (type === 'celebrate') {
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(freq, now + i * 0.08);
        g.gain.setValueAtTime(0.11, now + i * 0.08);
        g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.08 + 0.28);
        o.connect(g);
        g.connect(ctx.destination);
        o.start(now + i * 0.08);
        o.stop(now + i * 0.08 + 0.3);
      });
      return;
    }
    if (type === 'receive') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.11);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.23);
    } else if (type === 'pop') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(760, now + 0.06);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      osc.start(now);
      osc.stop(now + 0.09);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.exponentialRampToValueAtTime(640, now + 0.09);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.start(now);
      osc.stop(now + 0.15);
    }
  } catch (_) {}
}

function detectChatEmotion(text = '') {
  const s = String(text || '').toLowerCase();
  if (/(congrat|win\b|won\b|success|paid|approved|awesome|amazing|alhamdulillah|mashallah|অভিনন্দন|সফল|খুশি|🎉|🥳|🎊|🏆|💰)/.test(s)) {
    return { emoji: '🎉', label: 'Celebrate', celebrate: true, burst: ['🎉', '🥳', '✨', '🎊', '💰', '🏆'] };
  }
  if (/(love|miss you|thank|thanks|sweet|best\b|ভালোবাসি|ধন্যবাদ|প্রিয়|❤️|😍|🥰|💕)/.test(s)) {
    return { emoji: '❤️', label: 'Love', celebrate: true, burst: ['❤️', '😍', '🥰', '💕', '✨'] };
  }
  if (/(haha|lol|lmao|funny|হাসি|মজা|😂|🤣)/.test(s)) {
    return { emoji: '😂', label: 'Funny', celebrate: false, burst: ['😂', '🤣'] };
  }
  if (/(power|let'?s go|fire|strong|motivat|earn|income|পারবো|হবে|🔥|💪|💯)/.test(s)) {
    return { emoji: '🔥', label: 'Motivated', celebrate: true, burst: ['🔥', '💪', '💯', '⭐', '🚀'] };
  }
  if (/(sad|sorry|cry|problem|dukhito|দুঃখিত|মন খারাপ|😢|😭)/.test(s)) {
    return { emoji: '🤗', label: 'Care', celebrate: false, burst: ['🤗', '❤️'] };
  }
  if (/(\bhi\b|\bhello\b|\bhey\b|salam|assalam|সালাম|হ্যালো|হাই|👋|😊)/.test(s)) {
    return { emoji: '👋', label: 'Friendly', celebrate: false, burst: ['👋', '😊'] };
  }
  return null;
}

function triggerChatCelebration(burstEmojis = ['🎉', '✨', '❤️'], count = 14) {
  const layer = document.getElementById('messengerCelebrationLayer');
  if (!layer) return;
  for (let i = 0; i < count; i++) {
    const span = document.createElement('span');
    span.className = 'chat-float-emoji';
    span.textContent = burstEmojis[i % burstEmojis.length];
    span.style.left = `${8 + Math.random() * 82}%`;
    span.style.animationDelay = `${Math.random() * 0.35}s`;
    span.style.fontSize = `${1.25 + Math.random() * 1.1}rem`;
    layer.appendChild(span);
    setTimeout(() => span.remove(), 2100);
  }
}

function toggleMessengerEmojiTray() {
  const tray = document.getElementById('messengerEmojiTray');
  if (!tray) return;
  if (!tray.dataset.rendered) {
    tray.innerHTML = MESSENGER_EMOJIS.map(
      (em) => `<button type="button" class="emoji-pick-btn" onclick="insertMessengerEmoji('${em}')">${em}</button>`
    ).join('');
    tray.dataset.rendered = 'true';
  }
  tray.classList.toggle('hidden');
  playChatSound('pop');
}

function insertMessengerEmoji(emoji) {
  const input = document.getElementById('messengerTextInput');
  if (!input) return;
  const start = input.selectionStart || input.value.length;
  const end = input.selectionEnd || input.value.length;
  input.value = input.value.slice(0, start) + emoji + input.value.slice(end);
  input.focus();
  playChatSound('pop');
}

function toggleMsgManualReaction(msgId, emoji) {
  if (!msgId) return;
  msgManualReactions[msgId] = msgManualReactions[msgId] === emoji ? '' : emoji;
  try { localStorage.setItem('bb_msg_reactions', JSON.stringify(msgManualReactions)); } catch (_) {}
  playChatSound('pop');
  if (emoji === '🎉' || emoji === '❤️' || emoji === '🔥') {
    triggerChatCelebration([emoji, '✨'], 8);
  }
  if (activeMessengerPeerId && typeof loadMessengerThread === 'function') {
    loadMessengerThread(activeMessengerPeerId, false);
  }
}

let activeReplyTarget = null;

function formatMsgDateLabel(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date();
  const yest = new Date(today.getTime() - 86400000);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yest.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
}

function setMessengerReply(msgId, senderName) {
  const bubble = document.getElementById(`msgBubble_${msgId}`);
  const snippet = bubble ? String(bubble.innerText || bubble.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 90) : '';
  activeReplyTarget = { id: msgId, senderName: senderName || 'User', text: snippet };
  const box = document.getElementById('messengerMessagesBox');
  let banner = document.getElementById('messengerReplyBanner');
  if (!banner && box && box.parentNode) {
    banner = document.createElement('div');
    banner.id = 'messengerReplyBanner';
    banner.className = 'messenger-reply-banner';
    box.parentNode.insertBefore(banner, box.nextSibling);
  }
  if (banner) {
    banner.classList.remove('hidden');
    banner.innerHTML = `<div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">↩️ Replying to <strong>${escapeHtml(activeReplyTarget.senderName)}</strong>: “${escapeHtml(activeReplyTarget.text)}”</div><button type="button" class="msg-action-chip" onclick="clearMessengerReply()">✕ Cancel</button>`;
  }
  const inp = document.getElementById('messengerTextInput');
  if (inp) inp.focus();
}

function clearMessengerReply() {
  activeReplyTarget = null;
  const banner = document.getElementById('messengerReplyBanner');
  if (banner) banner.classList.add('hidden');
}

async function deleteMessengerMessage(msgId) {
  if (!activeMessengerPeerId || !msgId) return;
  if (!confirm('Unsend / delete this message permanently?')) return;
  const res = await apiFetch(
    `/api/messages/${encodeURIComponent(activeMessengerPeerId)}/${encodeURIComponent(msgId)}`,
    { method: 'DELETE' }
  );
  const json = await res.json();
  if (!res.ok) {
    showToast(json.error || 'Could not delete message.');
    return;
  }
  renderMessengerMessages(json.messages || [], false);
  showToast('Message unsent ✓');
}

function renderMessengerMessages(messages, scrollToBottom = true) {
  const box = document.getElementById('messengerMessagesBox');
  if (!box) return;
  if (!messages.length) {
    box.innerHTML = '<div class="empty-state">No messages yet. Say Assalamu Alaikum or Hello below!</div>';
    return;
  }
  const soundBtn = document.getElementById('messengerSoundToggleBtn');
  if (soundBtn) soundBtn.textContent = messengerSoundEnabled ? '🔊 Sound ON' : '🔇 Muted';
  let lastDateLabel = '';
  box.innerHTML = messages
    .map((m) => {
      const mine = m.fromUserId === appData.profile.id;
      const dateLabel = formatMsgDateLabel(m.createdAt);
      const dateDividerHtml = dateLabel && dateLabel !== lastDateLabel
        ? `<div class="msg-date-divider">${escapeHtml(dateLabel)}</div>`
        : '';
      lastDateLabel = dateLabel;
      const replyQuoteHtml = m.replyTo && m.replyTo.text
        ? `<div class="msg-reply-quote">↩️ <strong>${escapeHtml(m.replyTo.senderName || 'Reply')}:</strong> ${escapeHtml(m.replyTo.text)}</div>`
        : '';
      const audioHtml =
        m.audioUrl && String(m.audioUrl).startsWith('data:audio/')
          ? `<audio controls src="${escapeHtml(m.audioUrl)}" style="max-width:240px;height:34px;margin-top:4px;display:block;"></audio>`
          : '';
      const mediaHtml =
        m.mediaUrl && m.mediaKind === 'video'
          ? `<video controls preload="none" playsinline src="${escapeHtml(m.mediaUrl)}" style="max-width:260px;max-height:220px;border-radius:8px;margin-top:4px;display:block;"></video>`
          : m.mediaUrl
          ? `<img loading="lazy" decoding="async" src="${escapeHtml(m.mediaUrl)}" alt="Photo" style="max-width:240px;max-height:240px;border-radius:8px;margin-top:4px;display:block;object-fit:cover;" />`
          : '';
      const safeSenderName =
        !mine && m.fromName && !/admin|anwar[\s_]*ai|\bbot\b/i.test(String(m.fromName))
          ? m.fromName
          : '';
      const senderLabel = safeSenderName
        ? `<div style="font-size:11px;font-weight:700;color:#006A4E;margin-bottom:2px;padding-left:4px;">${escapeHtml(safeSenderName)}</div>`
        : '';
      const emotion = detectChatEmotion(m.text);
      const customEmoji = msgManualReactions[m.id] || '';
      const activeBadge = customEmoji || (emotion ? emotion.emoji : '');
      const autoPill = activeBadge
        ? `<span class="msg-auto-react-pill" title="${emotion ? emotion.label : 'Reaction'}" onclick="triggerChatCelebration(['${activeBadge}','✨'], 9); playChatSound('pop');">${activeBadge}${emotion && !customEmoji ? ` <span style="font-size:0.65rem;color:#9a3412;">${emotion.label}</span>` : ''}</span>`
        : '';
      const canEditMsg = mine || String((appData && appData.profile && appData.profile.email) || '').toLowerCase() === 'mrahaman27@gmail.com';
      const replyBtnHtml = `<button type="button" class="msg-action-chip" onclick="setMessengerReply('${escapeHtml(m.id)}','${escapeHtml(mine ? 'You' : (safeSenderName || m.fromName || 'User'))}')" title="Reply to message">↩️ Reply</button>`;
      const editBtnHtml = canEditMsg
        ? `<button type="button" class="msg-action-chip" onclick="editMessengerMessage('${escapeHtml(m.id)}')" title="Edit message">✏️ Edit</button>`
        : '';
      const delBtnHtml = canEditMsg
        ? `<button type="button" class="msg-action-chip danger" onclick="deleteMessengerMessage('${escapeHtml(m.id)}')" title="Unsend / Delete message">🗑️</button>`
        : '';
      const quickBar = `
        <div class="msg-react-row">
          ${autoPill}
          <button type="button" class="msg-quick-react-btn" onclick="toggleMsgManualReaction('${escapeHtml(m.id)}','❤️')" title="Love">❤️</button>
          <button type="button" class="msg-quick-react-btn" onclick="toggleMsgManualReaction('${escapeHtml(m.id)}','👍')" title="Like">👍</button>
          <button type="button" class="msg-quick-react-btn" onclick="toggleMsgManualReaction('${escapeHtml(m.id)}','😂')" title="Laugh">😂</button>
          <button type="button" class="msg-quick-react-btn" onclick="toggleMsgManualReaction('${escapeHtml(m.id)}','🎉')" title="Celebrate">🎉</button>
          <button type="button" class="msg-quick-react-btn" onclick="toggleMsgManualReaction('${escapeHtml(m.id)}','🔥')" title="Fire">🔥</button>
          ${replyBtnHtml}${editBtnHtml}${delBtnHtml}
        </div>`;
      const editedTag = m.editedAt ? ' <span style="opacity:0.7;font-style:italic;">(edited)</span>' : '';
      const seenTick = mine
        ? `<span class="msg-status-tick ${m.read ? '' : 'sent'}" title="${m.read ? `Seen${m.readAt ? ' at ' + new Date(m.readAt).toLocaleString() : ''}` : 'Sent — Not seen yet'}">${m.read ? `✓✓ Seen${m.readAt ? ' ' + formatTime(m.readAt) : ''}` : '✓ Sent (Unseen)'}</span>`
        : '';
      return `
        ${dateDividerHtml}
        <div class="msg-bubble-row ${mine ? 'mine' : 'theirs'}" data-msg-id="${escapeHtml(m.id)}">
          ${senderLabel}
          <div class="msg-bubble" id="msgBubble_${escapeHtml(m.id)}">${replyQuoteHtml}${escapeHtml(m.text)}${audioHtml}${mediaHtml}</div>
          ${quickBar}
          <div class="msg-time">${formatTime(m.createdAt)}${editedTag}${seenTick}</div>
        </div>`;
    })
    .join('');
  if (scrollToBottom) box.scrollTop = box.scrollHeight;
}

async function editMessengerMessage(msgId) {
  if (!activeMessengerPeerId || !msgId) return;
  const bubble = document.getElementById(`msgBubble_${msgId}`);
  const currentText = bubble ? bubble.childNodes[0]?.nodeValue || bubble.textContent || '' : '';
  const updated = prompt('Edit your message:', String(currentText).trim());
  if (updated === null) return;
  const cleanText = String(updated).trim();
  if (!cleanText) {
    showToast('Message cannot be empty.');
    return;
  }
  const res = await apiFetch(
    `/api/messages/${encodeURIComponent(activeMessengerPeerId)}/${encodeURIComponent(msgId)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: cleanText }),
    }
  );
  const json = await res.json();
  if (!res.ok) {
    showToast(json.error || 'Could not edit message.');
    return;
  }
  renderMessengerMessages(json.messages || [], false);
  showToast('Message updated ✓');
}

let msgVoiceRec = null;
let msgMediaRecorder = null;
let msgAudioChunks = [];

function toggleMessengerVoiceToText() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = document.getElementById('messengerVoiceTextBtn');
  if (!SR) return showToast('Voice-to-Text works best in Chrome or Edge.');
  if (msgVoiceRec) {
    try { msgVoiceRec.stop(); } catch (_) {}
    msgVoiceRec = null;
    if (btn) btn.textContent = '🎤';
    return;
  }
  const rec = new SR();
  rec.lang = window.banglaTypingEnabled ? 'bn-BD' : 'en-US';
  rec.interimResults = false;
  rec.continuous = false;
  msgVoiceRec = rec;
  if (btn) btn.textContent = '⏹';
  showToast(`Listening (${window.banglaTypingEnabled ? 'বাংলা' : 'English'})... speak now!`);

  rec.onresult = (ev) => {
    const inp = document.getElementById('messengerTextInput');
    if (!inp) return;
    const spoken = ev.results && ev.results[0] && ev.results[0][0] ? ev.results[0][0].transcript : '';
    if (spoken.trim()) {
      inp.value = `${inp.value}${inp.value.trim() ? ' ' : ''}${spoken.trim()}`;
      inp.focus();
    }
  };
  rec.onend = () => {
    msgVoiceRec = null;
    if (btn) btn.textContent = '🎤';
  };
  rec.onerror = () => {
    msgVoiceRec = null;
    if (btn) btn.textContent = '🎤';
  };
  rec.start();
}

async function toggleMessengerVoiceNote() {
  const btn = document.getElementById('messengerVoiceNoteBtn');
  if (!activeMessengerPeerId) return showToast('Select a contact first to send a voice message.');

  if (msgMediaRecorder && msgMediaRecorder.state === 'recording') {
    msgMediaRecorder.stop();
    if (btn) btn.textContent = '🎙';
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    msgAudioChunks = [];
    const mr = new MediaRecorder(stream);
    msgMediaRecorder = mr;
    mr.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) msgAudioChunks.push(ev.data);
    };
    mr.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(msgAudioChunks, { type: 'audio/webm' });
      const reader = new FileReader();
      reader.onloadend = async () => {
        const audioUrl = String(reader.result || '');
        const res = await apiFetch(`/api/messages/${encodeURIComponent(activeMessengerPeerId)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: '🎙 Voice message', audioUrl }),
        });
        const json = await res.json();
        if (res.ok && json.messages) {
          renderMessengerMessages(json.messages, true);
          showToast('Voice message sent! 🎙');
        } else {
          showToast(json.error || 'Could not send voice message.');
        }
      };
      reader.readAsDataURL(blob);
    };
    mr.start();
    if (btn) btn.textContent = '⏹';
    showToast('Recording voice message... tap ⏹ to send!');
  } catch (_) {
    showToast('Microphone permission denied or unavailable.');
  }
}

function messageUserWhatsApp(rawPhone, userName) {
  const phone = normalizePhoneForChat(rawPhone);
  if (!phone) {
    showToast(`${userName}'s Mobile / WhatsApp is Private 🔒 (not shared publicly).`);
    return;
  }
  const customMsg = (document.getElementById('chatQuickMessage')?.value || '').trim();
  const text = customMsg || `Hello ${userName}, messaging you from BANGLA BOOK!`;
  window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}

function messageUserTelegram(telegramHandle, rawPhone, userName) {
  const cleanHandle = String(telegramHandle || '').trim().replace(/^@/, '');
  const phone = normalizePhoneForChat(rawPhone);
  if (cleanHandle) {
    window.open(`https://t.me/${encodeURIComponent(cleanHandle)}`, '_blank', 'noopener');
    return;
  }
  if (phone) {
    window.open(`https://t.me/+${phone}`, '_blank', 'noopener');
    return;
  }
  showToast(`${userName} has not added a Telegram username or mobile number yet.`);
}

function messageUserFacebook(fbVal, userName) {
  const raw = String(fbVal || '').trim();
  if (!raw) {
    showToast(`${userName} has not added a Facebook username or URL yet.`);
    return;
  }
  const clean = raw
    .replace(/^https?:\/\/(www\.|m\.)?(facebook\.com|fb\.com|m\.me)\//i, '')
    .replace(/^@/, '')
    .replace(/\/.*$/, '');
  if (clean && !clean.startsWith('profile.php')) {
    window.open(`https://m.me/${encodeURIComponent(clean)}`, '_blank', 'noopener');
  } else if (/^https?:\/\//i.test(raw)) {
    window.open(raw, '_blank', 'noopener');
  } else {
    window.open(`https://facebook.com/${encodeURIComponent(clean)}`, '_blank', 'noopener');
  }
}

function messageUserX(xHandle, userName) {
  const clean = String(xHandle || '')
    .trim()
    .replace(/^https?:\/\/(www\.)?(x\.com|twitter\.com)\//i, '')
    .replace(/^@/, '')
    .replace(/\/.*$/, '');
  if (!clean) {
    showToast(`${userName} has not added an X username yet.`);
    return;
  }
  window.open(`https://x.com/${encodeURIComponent(clean)}`, '_blank', 'noopener');
}

function messageUserInstagram(igVal, userName) {
  const clean = String(igVal || '')
    .trim()
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
    .replace(/^@/, '')
    .replace(/\/.*$/, '');
  if (!clean) {
    showToast(`${userName} has not added an Instagram username yet.`);
    return;
  }
  window.open(`https://ig.me/m/${encodeURIComponent(clean)}`, '_blank', 'noopener');
}

function formatLastSeenLabel(iso) {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Offline';
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function renderChatUsersList() {
  const listEl = document.getElementById('chatUsersList');
  if (!listEl || !appData) return;
  const q = (document.getElementById('chatSearchInput')?.value || '').trim().toLowerCase();
  const meId = (appData.profile && appData.profile.id) || '';
  const mergedMap = new Map();
  for (const m of appData.network || []) {
    if (m && m.id && m.id !== meId) mergedMap.set(m.id, m);
  }
  for (const u of appData.users || []) {
    if (u && u.id && u.id !== meId && !mergedMap.has(u.id)) {
      mergedMap.set(u.id, {
        id: u.id,
        name: u.name,
        username: u.username || '',
        color: u.color || '#006A4E',
        lastSeenAt: u.lastSeenAt || u.lastLoginAt || '',
        isOnline: Boolean(u.lastSeenAt && Date.now() - new Date(u.lastSeenAt).getTime() < 5 * 60 * 1000),
      });
    }
  }
  let people = Array.from(mergedMap.values());
  if (q) {
    people = people.filter(
      (m) =>
        (m.name || '').toLowerCase().includes(q) ||
        (m.username || '').toLowerCase().includes(q)
    );
  }
  const unreadMap = (appData && appData.unreadBySender) || {};
  const joinTs = (m) => {
    const match = String(m.id || '').match(/^user-(\d{10,})/);
    return match ? Number(match[1]) : 0;
  };
  people.sort(
    (a, b) =>
      Number((unreadMap[b.id] || 0) > 0) - Number((unreadMap[a.id] || 0) > 0) ||
      Number(Boolean(b.isOnline)) - Number(Boolean(a.isOnline)) ||
      joinTs(b) - joinTs(a)
  );
  const groups = (Array.isArray(appData.chatGroups) ? appData.chatGroups : []).filter(
    (g) => !q || String(g.name || '').toLowerCase().includes(q)
  );
  const groupHtml = groups
    .map((g) => {
      const isSelected = g.id === activeMessengerPeerId;
      const mc = Array.isArray(g.memberIds) ? g.memberIds.length : 1;
      return `
        <div class="messenger-contact-item ${isSelected ? 'active' : ''}" style="border-left:4px solid #1D4ED8;" onclick="selectMessengerPeer('${escapeHtml(g.id)}')">
          <div style="display:flex;align-items:center;gap:8px;min-width:0;">
            <div class="avatar" style="background:linear-gradient(135deg,#006A4E,#1D4ED8);color:#fff;font-size:16px;display:flex;align-items:center;justify-content:center;flex-shrink:0;">👥</div>
            <div style="min-width:0;">
              <div class="post-author-name small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#1D4ED8;font-weight:800;">${escapeHtml(g.name)}</div>
              <div class="muted" style="font-size:0.72rem;">👥 Group • ${mc} members</div>
            </div>
          </div>
        </div>`;
    })
    .join('');
  if (!people.length && !groups.length) {
    listEl.innerHTML = '<div class="empty-state">No groups or users found.</div>';
    return;
  }
  listEl.innerHTML = groupHtml + people
    .map((m) => {
      const unread = unreadMap[m.id] || 0;
      const isSelected = m.id === activeMessengerPeerId;
      return `
        <div class="messenger-contact-item ${isSelected ? 'active' : ''}" onclick="selectMessengerPeer('${escapeHtml(m.id)}')">
          <div style="display:flex;align-items:center;gap:8px;min-width:0;">
            <div class="online-avatar-wrap">
              ${renderAvatarHtml('', m.name, m.color)}
              ${m.isOnline ? '<span class="online-avatar-dot"></span>' : ''}
            </div>
            <div style="min-width:0;">
              <div class="post-author-name small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(m.name)}</div>
              <div class="muted" style="font-size:0.72rem;">${m.isOnline ? '<span style="color:#16A34A;font-weight:700;">🟢 Live</span>' : `<span style="color:#6B7280;">🕒 ${escapeHtml(m.lastSeenAt ? formatLastSeenLabel(m.lastSeenAt) : 'Offline')}</span>`} • ${escapeHtml(m.username || '')}</div>
            </div>
          </div>
          ${unread > 0 ? `<span class="unread-dot-badge">${unread}</span>` : ''}
        </div>`;
    })
    .join('');
}

function logoutAdmin() {
  adminToken = '';
  localStorage.removeItem('bb_admin_token');
  document.getElementById('adminLoginForm').reset();
  document.getElementById('adminLoginForm').classList.remove('hidden');
  document.getElementById('adminUsersSection').classList.add('hidden');
  showToast('Logged out of Admin Panel.');
}

// ===== FACEBOOK-STYLE MESSENGER GROUP CREATION =====
let selectedGroupMemberIds = new Set();

function openCreateChatGroupModal() {
  selectedGroupMemberIds = new Set();
  const modal = document.getElementById('createChatGroupModal');
  if (!modal) return;
  const nameEl = document.getElementById('newGroupNameInput');
  const searchEl = document.getElementById('newGroupMemberSearch');
  if (nameEl) nameEl.value = '';
  if (searchEl) searchEl.value = '';
  modal.classList.remove('hidden');
  renderCreateGroupMembersList();
  if (nameEl) nameEl.focus();
}

function closeCreateChatGroupModal() {
  const modal = document.getElementById('createChatGroupModal');
  if (modal) modal.classList.add('hidden');
}

function toggleGroupMemberPick(userId) {
  if (selectedGroupMemberIds.has(userId)) selectedGroupMemberIds.delete(userId);
  else selectedGroupMemberIds.add(userId);
}

function renderCreateGroupMembersList() {
  const box = document.getElementById('newGroupMembersChecklist');
  if (!box || !appData) return;
  const q = (document.getElementById('newGroupMemberSearch')?.value || '').trim().toLowerCase();
  const meId = (appData.profile && appData.profile.id) || '';
  const users = (appData.users || []).filter((u) => u && u.id && u.id !== meId && (!q || String(u.name || '').toLowerCase().includes(q) || String(u.username || '').toLowerCase().includes(q)));
  if (!users.length) {
    box.innerHTML = '<div class="small muted" style="padding:10px;text-align:center;">No matching users.</div>';
    return;
  }
  box.innerHTML = users
    .map((u) => {
      const checked = selectedGroupMemberIds.has(u.id) ? 'checked' : '';
      return `<label style="display:flex;align-items:center;gap:10px;padding:7px 8px;border-radius:8px;cursor:pointer;border-bottom:1px solid #eef2f7;">
        <input type="checkbox" ${checked} onchange="toggleGroupMemberPick('${escapeHtml(u.id)}')" />
        <span style="font-weight:700;font-size:13.5px;">${escapeHtml(u.name)}</span>
        <span class="muted small">${escapeHtml(u.username || '')}</span>
      </label>`;
    })
    .join('');
}

async function submitCreateChatGroup() {
  const name = (document.getElementById('newGroupNameInput')?.value || '').trim();
  const memberIds = Array.from(selectedGroupMemberIds);
  if (!name) return showToast('Please enter a Group Name.');
  if (!memberIds.length) return showToast('Select at least 1 member for the group.');
  const res = await apiFetch('/api/chat-groups', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, memberIds }),
  });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Could not create group.');
  if (json.data) appData = json.data;
  closeCreateChatGroupModal();
  renderChatUsersList();
  if (json.group && json.group.id) {
    await selectMessengerPeer(json.group.id);
  }
  showToast(`Group "${name}" created! 👥`);
}

async function deleteChatGroup(groupId) {
  if (!confirm('Delete this group and all its messages permanently?')) return;
  const res = await apiFetch(`/api/chat-groups/${encodeURIComponent(groupId)}`, { method: 'DELETE' });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Could not delete group.');
  if (json.data) appData = json.data;
  activeMessengerPeerId = '';
  renderChatUsersList();
  document.getElementById('messengerThreadHeader').innerHTML = '<span class="muted small">Group deleted. Select a user or create a new group!</span>';
  document.getElementById('messengerMessagesBox').innerHTML = '<div class="empty-state">Select a person or group on the left to chat.</div>';
  document.getElementById('messengerSendForm').classList.add('hidden');
  showToast('Group deleted ✓');
}

function normalizeCallDigits(rawPhone) {
  let digits = String(rawPhone || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('01') && digits.length === 11) digits = `88${digits}`;
  else if (digits.startsWith('1') && digits.length === 10) digits = `880${digits}`;
  return digits;
}

function callUserMobile(rawPhone, name) {
  const digits = normalizeCallDigits(rawPhone);
  if (!digits) {
    showToast(`${name || 'User'}-এর মোবাইল নম্বর এখনো যুক্ত করা হয়নি।`);
    return;
  }
  window.location.href = `tel:+${digits}`;
}

function callUserWhatsApp(rawPhone, name) {
  const digits = normalizeCallDigits(rawPhone);
  if (!digits) {
    showToast(`${name || 'User'}-এর WhatsApp নম্বর এখনো যুক্ত করা হয়নি।`);
    return;
  }
  window.open(`https://wa.me/${digits}`, '_blank', 'noopener,noreferrer');
}

async function openEditMySocialLinks() {
  if (!appData || !appData.profile) return;
  const p = appData.profile;
  const whatsapp = prompt('Your WhatsApp / Mobile Number (e.g. 017XXXXXXXX):', p.whatsapp || '');
  if (whatsapp === null) return;
  const telegram = prompt('Your Telegram username or link (optional):', p.telegram || '');
  if (telegram === null) return;
  const facebookHandle = prompt('Your Facebook profile URL or username (optional):', p.facebookHandle || '');
  if (facebookHandle === null) return;
  const xHandle = prompt('Your X (Twitter) username or link (optional):', p.xHandle || '');
  if (xHandle === null) return;
  const instagramHandle = prompt('Your Instagram username or link (optional):', p.instagramHandle || '');
  if (instagramHandle === null) return;

  const fd = new FormData();
  fd.append('whatsapp', whatsapp.trim());
  fd.append('telegram', telegram.trim());
  fd.append('facebookHandle', facebookHandle.trim());
  fd.append('xHandle', xHandle.trim());
  fd.append('instagramHandle', instagramHandle.trim());
  const res = await apiFetch('/api/profile', { method: 'PUT', body: fd });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Could not save links.');
  if (json.data) appData = json.data;
  if (activeMessengerPeerId) await selectMessengerPeer(activeMessengerPeerId);
  showToast('Your personal links saved to Google Drive! 🔗✓');
}

async function loadAdminUsers() {
  const res = await apiFetch('/api/admin/users', {
    headers: { 'x-admin-token': adminToken },
  });
  if (!res.ok) return false;
  const json = await res.json();
  adminOverview = {
    dailyReport: json.dailyReport || adminOverview.dailyReport || null,
    users: json.users || [],
    posts: json.posts || [],
    reviewQueue: json.reviewQueue || [],
    paymentLedger: json.paymentLedger || [],
    redemptionHistory: json.redemptionHistory || [],
    botQueue: json.botQueue || [],
    botConfig: json.botConfig || { enabled: true, intervalHours: 6 },
    anwarSchedule: json.anwarSchedule || [],
    anwarSchedulerConfig: json.anwarSchedulerConfig || { enabled: true, intervalMinutes: 60, startHour: 0, endHour: 23, loopQueue: true, totalPosted: 0 },
    promoCampaigns: json.promoCampaigns || [],
    botAutoReplyEnabled: json.botAutoReplyEnabled !== false,
  };
  renderAdminDashboard();
  return true;
}

function switchAdminTab(tab) {
  adminActiveTab = tab;
  document.getElementById('adminTabUsers').classList.toggle('active', tab === 'users');
  const newUsersTabBtn = document.getElementById('adminTabNewUsers');
  if (newUsersTabBtn) newUsersTabBtn.classList.toggle('active', tab === 'newusers');
  const regDataTabBtn = document.getElementById('adminTabRegData');
  if (regDataTabBtn) regDataTabBtn.classList.toggle('active', tab === 'regdata');
  document.getElementById('adminTabPosts').classList.toggle('active', tab === 'posts');
  document.getElementById('adminTabPayment').classList.toggle('active', tab === 'payment');
  document.getElementById('adminTabAi').classList.toggle('active', tab === 'ai');
  const botTabBtn = document.getElementById('adminTabBot');
  if (botTabBtn) botTabBtn.classList.toggle('active', tab === 'bot');
  const schTabBtn = document.getElementById('adminTabSchedule');
  if (schTabBtn) schTabBtn.classList.toggle('active', tab === 'schedule');
  const promoTabBtn = document.getElementById('adminTabPromo');
  if (promoTabBtn) promoTabBtn.classList.toggle('active', tab === 'promo');
  const notifyTabBtn = document.getElementById('adminTabNotify');
  if (notifyTabBtn) notifyTabBtn.classList.toggle('active', tab === 'notify');
  const aiTrainTabBtn = document.getElementById('adminTabAiTrain');
  if (aiTrainTabBtn) aiTrainTabBtn.classList.toggle('active', tab === 'aitrain');
  const withdrawTabBtn = document.getElementById('adminTabWithdraw');
  if (withdrawTabBtn) withdrawTabBtn.classList.toggle('active', tab === 'withdraw');
  const bulkEmailTabBtn = document.getElementById('adminTabBulkEmail');
  if (bulkEmailTabBtn) bulkEmailTabBtn.classList.toggle('active', tab === 'bulkemail');
  document.getElementById('adminUsersList').classList.toggle('hidden', tab !== 'users');
  const newUsersListEl = document.getElementById('adminNewUsersList');
  if (newUsersListEl) newUsersListEl.classList.toggle('hidden', tab !== 'newusers');
  const regDataSectionEl = document.getElementById('adminRegDataSection');
  if (regDataSectionEl) regDataSectionEl.classList.toggle('hidden', tab !== 'regdata');
  document.getElementById('adminPostsList').classList.toggle('hidden', tab !== 'posts');
  document.getElementById('adminPaymentSection').classList.toggle('hidden', tab !== 'payment');
  document.getElementById('adminAiList').classList.toggle('hidden', tab !== 'ai');
  const botSection = document.getElementById('adminBotSection');
  if (botSection) botSection.classList.toggle('hidden', tab !== 'bot');
  const schSection = document.getElementById('adminScheduleSection');
  if (schSection) schSection.classList.toggle('hidden', tab !== 'schedule');
  const promoSection = document.getElementById('adminPromoSection');
  if (promoSection) promoSection.classList.toggle('hidden', tab !== 'promo');
  const notifySection = document.getElementById('adminNotifySection');
  if (notifySection) notifySection.classList.toggle('hidden', tab !== 'notify');
  const aiTrainSection = document.getElementById('adminAiTrainSection');
  if (aiTrainSection) aiTrainSection.classList.toggle('hidden', tab !== 'aitrain');
  const withdrawSection = document.getElementById('adminWithdrawSection');
  if (withdrawSection) withdrawSection.classList.toggle('hidden', tab !== 'withdraw');
  const bulkEmailSection = document.getElementById('adminBulkEmailSection');
  if (bulkEmailSection) bulkEmailSection.classList.toggle('hidden', tab !== 'bulkemail');
  if (tab === 'notify') populateAdminNotifyUsers();
  if (tab === 'aitrain') loadAdminAiTraining();
  if (tab === 'withdraw') loadAdminWithdrawals();
  if (tab === 'regdata') renderAdminRegistrationData();
  if (tab === 'bulkemail') renderAdminBulkEmailTools();
  renderAdminDashboard();
}

function renderAdminBulkEmailTools() {
  const users = getAdminRegisteredUsersList();
  const emails = users.map((u) => String(u.email || '').trim().toLowerCase()).filter((e) => e.includes('@'));
  const uniqueEmails = Array.from(new Set(emails));
  const box = document.getElementById('adminAllEmailsBox');
  const countEl = document.getElementById('adminBulkEmailsCount');
  if (box) box.value = uniqueEmails.join(', ');
  if (countEl) countEl.textContent = `${uniqueEmails.length} unique email(s) ready`;
}

async function copyAllRegisteredEmails(sep = ', ') {
  const users = getAdminRegisteredUsersList();
  const uniqueEmails = Array.from(
    new Set(users.map((u) => String(u.email || '').trim().toLowerCase()).filter((e) => e.includes('@')))
  );
  if (!uniqueEmails.length) return showToast('No emails found to copy.');
  const text = uniqueEmails.join(sep);
  const box = document.getElementById('adminAllEmailsBox');
  if (box) box.value = text;
  try {
    await navigator.clipboard.writeText(text);
  } catch (_) {
    if (box) { box.select(); document.execCommand('copy'); }
  }
  showToast(`📋 Copied ${uniqueEmails.length} user email(s)! Ready to paste in Bulk Email tool.`);
}

async function copyAllRegisteredMobiles() {
  const users = getAdminRegisteredUsersList();
  const uniqueMobs = Array.from(
    new Set(users.map((u) => String(u.whatsapp || '').trim()).filter((m) => /\d{10,}/.test(m)))
  );
  if (!uniqueMobs.length) return showToast('No mobile numbers found to copy.');
  const text = uniqueMobs.join('\n');
  try {
    await navigator.clipboard.writeText(text);
  } catch (_) {}
  showToast(`📱 Copied ${uniqueMobs.length} mobile number(s)!`);
}

async function runAdminBulkAutoRegister() {
  if (!adminToken) return showToast('Unlock Admin Panel first.');
  const rawInput = (document.getElementById('adminBulkRegisterInput')?.value || '').trim();
  const roleLevel = document.getElementById('adminBulkRegisterLevel')?.value || 'User';
  const resEl = document.getElementById('adminBulkRegisterResult');
  if (!rawInput) return showToast('Paste at least 1 email or mobile number.');

  const lines = rawInput.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const entries = [];
  for (const line of lines) {
    const parts = line.split(/[,;\t|]+/).map((p) => p.trim()).filter(Boolean);
    let email = '';
    let whatsapp = '';
    let name = '';
    for (const p of parts) {
      if (!email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p)) email = p.toLowerCase();
      else if (!whatsapp && /^\+?\d[\d\s-]{8,15}$/.test(p)) whatsapp = p.replace(/[\s-]+/g, '');
      else if (!name) name = p;
    }
    if (!email && !whatsapp) continue;
    if (!name) name = email ? email.split('@')[0] : `Member ${whatsapp.slice(-4)}`;
    entries.push({ name, email, whatsapp, roleLevel });
  }
  if (!entries.length) {
    return showToast('No valid email or mobile number found.');
  }
  const res = await apiFetch('/api/admin/users/bulk-register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ entries }),
  });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Bulk registration failed.');
  if (json.users) adminOverview.users = json.users;
  if (json.data) {
    appData = json.data;
    renderAll();
  }
  renderAdminDashboard();
  renderAdminBulkEmailTools();
  const msg = `✅ Added ${json.addedCount} new user(s) | Skipped ${json.skippedCount} duplicate(s)!`;
  if (resEl) resEl.textContent = msg;
  showToast(msg);
  if (json.addedCount > 0) document.getElementById('adminBulkRegisterInput').value = '';
}

function getAdminRegisteredUsersList() {
  if (typeof adminOverview !== 'undefined' && adminOverview && Array.isArray(adminOverview.users) && adminOverview.users.length) {
    return adminOverview.users;
  }
  if (typeof state !== 'undefined' && state && Array.isArray(state.users)) {
    return state.users;
  }
  return [];
}

function renderAdminRegistrationData() {
  const tbody = document.getElementById('adminRegDataTbody');
  const countBadge = document.getElementById('adminRegDataCount');
  const statsEl = document.getElementById('adminRegDataStats');
  // Render Failed Login Tracer panel inside Registration Data section
  const regSec = document.getElementById('adminRegDataSection');
  if (regSec) {
    let tracerBox = document.getElementById('adminFailedLoginTracerBox');
    if (!tracerBox) {
      tracerBox = document.createElement('div');
      tracerBox.id = 'adminFailedLoginTracerBox';
      tracerBox.style.marginBottom = '14px';
      regSec.prepend(tracerBox);
    }
    const fails = (appData && Array.isArray(appData.failedLogins) ? appData.failedLogins : []).slice(0, 20);
    tracerBox.innerHTML = `
      <div class="card" style="border:2px solid #DC2626;background:#FEF2F2;padding:12px 14px;border-radius:12px;">
        <div style="font-weight:800;color:#B91C1C;font-size:14px;margin-bottom:6px;">⚠️ Failed Login Tracer (${fails.length}) — Users Who Tried to Login</div>
        ${fails.length
          ? fails.map((f) => {
              const waNum = f.mobile ? (String(f.mobile).startsWith('01') ? `88${f.mobile}` : f.mobile) : '';
              const contactBtn = f.isEmail
                ? `<a href="mailto:${escapeHtml(f.identifier)}?subject=BANGLA%20BOOK%20Login%20Help" class="btn btn-outline-green small" style="padding:3px 9px;font-size:11.5px;text-decoration:none;">📧 Email</a>`
                : waNum
                ? `<a href="https://wa.me/${escapeHtml(waNum)}?text=${encodeURIComponent('Hello! We noticed you tried to login to BANGLA BOOK. Do you need help?')}" target="_blank" rel="noopener" class="btn social-wa small" style="padding:3px 9px;font-size:11.5px;text-decoration:none;">💬 WhatsApp</a>`
                : '';
              return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 8px;border-top:1px solid #FECACA;flex-wrap:wrap;font-size:12.5px;">
                <div><strong>${escapeHtml(f.identifier)}</strong> • <span style="color:#991B1B;font-weight:700;">${escapeHtml(f.reason || 'Failed')}</span> • <span class="muted">${new Date(f.createdAt || Date.now()).toLocaleString()}</span></div>
                <div>${contactBtn}</div>
              </div>`;
            }).join('')
          : '<div class="small muted">No failed login attempts recorded yet.</div>'}
      </div>`;
  }
  const allUsers = getAdminRegisteredUsersList();
  if (countBadge) countBadge.textContent = String(allUsers.length);
  if (!tbody) return;

  const q = String((document.getElementById('adminRegDataSearch') && document.getElementById('adminRegDataSearch').value) || '')
    .trim()
    .toLowerCase();

  const filtered = allUsers.filter((u) => {
    if (!q) return true;
    const hay = [
      u.id,
      u.name,
      u.username,
      u.email,
      u.whatsapp,
      u.level,
      u.roleLevel,
      u.location,
      u.headline,
      u.status,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });

  if (statsEl) {
    statsEl.textContent = `Showing ${filtered.length} of ${allUsers.length} registered user(s)`;
  }

  tbody.innerHTML = filtered.length
    ? filtered
        .map((u, idx) => {
          const w = u.powerWallet || {};
          const friendsCount = Array.isArray(u.connections) ? u.connections.length : 0;
          const hasPass = u.password || u.hasPassword ? 'Yes' : 'No';
          const bg = idx % 2 === 0 ? '#ffffff' : '#F8FAFC';
          return `
            <tr style="background:${bg};border-bottom:1px solid #E2E8F0;">
              <td style="padding:7px 10px;font-weight:700;">${idx + 1}</td>
              <td style="padding:7px 10px;font-family:monospace;">${escapeHtml(u.id || '')}</td>
              <td style="padding:7px 10px;font-weight:700;color:var(--bb-green);">${escapeHtml(u.name || '')}</td>
              <td style="padding:7px 10px;">${escapeHtml(u.username || '')}</td>
              <td style="padding:7px 10px;">${escapeHtml(u.level || u.roleLevel || 'User')}</td>
              <td style="padding:7px 10px;">${escapeHtml(u.whatsapp || '')}</td>
              <td style="padding:7px 10px;">${escapeHtml(u.email || '')}</td>
              <td style="padding:7px 10px;">${escapeHtml(u.location || '')}</td>
              <td style="padding:7px 10px;">${escapeHtml(u.headline || '')}</td>
              <td style="padding:7px 10px;font-weight:600;color:${u.status === 'banned' || u.status === 'blocked' ? '#DC2626' : '#059669'};">${escapeHtml(u.status || 'active')}</td>
              <td style="padding:7px 10px;">${escapeHtml(u.joined || '')}</td>
              <td style="padding:7px 10px;">${escapeHtml(u.lastLoginAt ? String(u.lastLoginAt).slice(0, 19).replace('T', ' ') : '')}</td>
              <td style="padding:7px 10px;font-weight:700;">৳${Number(w.bdt || 0).toFixed(2)}</td>
              <td style="padding:7px 10px;">${Number(w.points || 0)}</td>
              <td style="padding:7px 10px;">${friendsCount}</td>
              <td style="padding:7px 10px;">${hasPass}</td>
              <td style="padding:7px 10px;white-space:nowrap;">
                ${u.welcomeEmailSent
                  ? `<span style="color:#059669;font-weight:700;">✅ Sent</span>${u.welcomeEmailSentAt ? `<div class="muted" style="font-size:0.7rem;">${escapeHtml(String(u.welcomeEmailSentAt).slice(0, 10))}</div>` : ''}`
                  : `<span style="color:#DC2626;font-weight:700;margin-right:6px;">⏳ Not Sent</span>${u.email ? `<button type="button" class="admin-mini-btn" style="background:#DCFCE7;color:#166534;border-color:#86EFAC;font-weight:700;" onclick="adminSendWelcomeEmail('${escapeHtml(u.id)}', '${escapeHtml(u.name || '').replace(/'/g, '&#39;')}', '${escapeHtml(u.email || '')}')">📧 Approve &amp; Send</button>` : ''}`}
              </td>
            </tr>`;
        })
        .join('')
    : '<tr><td colspan="17" style="padding:18px;text-align:center;color:#64748B;">No matching registered users found.</td></tr>';
}

async function adminSendWelcomeEmail(userId, userName, userEmail) {
  if (!adminToken) return showToast('Unlock Admin Panel first.');
  if (!userEmail || !String(userEmail).includes('@')) {
    return showToast('This user has no valid email address.');
  }
  const ok = confirm(`Approve & send Welcome Email to:\n${userName} (${userEmail})?`);
  if (!ok) return;
  try {
    const res = await fetch('https://script.google.com/macros/s/AKfycbwYnAPvVfjDWjZ6iBxR7LlfWxsRh8PR-PNty487_X483n6SiEyM9lwBXuOSGAN3cpDLhQ/exec', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'notify_new_user_email',
        to: userEmail,
        user: {
          name: `${userName} — Welcome to BANGLA BOOK! Registration Completed`,
          roleLevel: 'Your registration is APPROVED & COMPLETED! You can now start training and earning at BANGLA BOOK: https://bangla-book-bd.web.app',
          whatsapp: '+8801758871568',
          email: userEmail,
          addedAt: new Date().toISOString(),
        },
      }),
    });
    const json = await res.json();
    if (!json || !json.ok) {
      return showToast('Could not send Welcome Email.');
    }
    const updRes = await apiFetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
      body: JSON.stringify({ welcomeEmailSent: true, welcomeEmailSentAt: new Date().toISOString() }),
    });
    if (updRes && updRes.ok) {
      const updJson = await updRes.json();
      if (updJson.users) adminOverview.users = updJson.users;
      if (updJson.data) appData = updJson.data;
    }
    renderAdminRegistrationData();
    showToast(`✅ Welcome Email sent & confirmed for ${userName}!`);
  } catch (err) {
    showToast('Email error: ' + err.message);
  }
}

function downloadRegisteredUsersCsv() {
  const users = getAdminRegisteredUsersList();
  if (!users.length) {
    showToast('No registered users found to export.');
    return;
  }
  const csvCell = (val) => {
    const s = String(val === undefined || val === null ? '' : val).replace(/"/g, '""');
    return `"${s}"`;
  };
  const headers = [
    'SL',
    'User ID',
    'Full Name',
    'Username',
    'Level',
    'WhatsApp / Mobile',
    'Email',
    'Location',
    'Headline',
    'Bio',
    'Status',
    'Joined',
    'Last Login',
    'Wallet BDT',
    'Wallet USD',
    'Points',
    'Friends Count',
    'Facebook',
    'Instagram',
    'Telegram',
    'X Handle',
    'Password Set',
    'Welcome Email Sent',
  ];
  const rows = [headers.map(csvCell).join(',')];
  users.forEach((u, idx) => {
    const w = u.powerWallet || {};
    rows.push(
      [
        idx + 1,
        u.id || '',
        u.name || '',
        u.username || '',
        u.level || u.roleLevel || 'User',
        u.whatsapp || '',
        u.email || '',
        u.location || '',
        u.headline || '',
        u.bio || '',
        u.status || 'active',
        u.joined || '',
        u.lastLoginAt || '',
        Number(w.bdt || 0).toFixed(2),
        Number(w.usd || 0).toFixed(2),
        Number(w.points || 0),
        Array.isArray(u.connections) ? u.connections.length : 0,
        u.facebookHandle || '',
        u.instagramHandle || '',
        u.telegram || '',
        u.xHandle || '',
        u.password || u.hasPassword ? 'Yes' : 'No',
        u.welcomeEmailSent ? `Yes (${String(u.welcomeEmailSentAt || '').slice(0, 10)})` : 'No',
      ]
        .map(csvCell)
        .join(',')
    );
  });
  // Add UTF-8 BOM so Bangla text renders properly in Microsoft Excel
  const csvContent = '\uFEFF' + rows.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `BANGLA-BOOK-registered-users-${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast(`⬇️ Exported ${users.length} registered users to CSV!`);
}

async function loadAdminAiTraining() {
  const listEl = document.getElementById('adminAiLearnedList');
  if (!listEl || !adminToken) return;
  const res = await apiFetch('/api/admin/bot/learned-qa', { headers: { 'x-admin-token': adminToken } });
  const json = await res.json();
  if (!res.ok) return;
  const items = json.learnedQa || [];
  listEl.innerHTML = items.length
    ? items
        .map(
          (qa) => `
        <div class="friend-row" style="flex-wrap:wrap;gap:8px;">
          <div style="flex:1;min-width:220px;">
            <div style="font-weight:700;color:var(--bb-green);">❓ ${escapeHtml(qa.question)}</div>
            <div class="small" style="margin-top:2px;">${qa.answer ? `✅ ${escapeHtml(qa.answer)}` : '<span style="color:var(--bb-red);font-weight:600;">⏳ Needs Answer — click Teach</span>'}</div>
            <div class="muted" style="font-size:0.74rem;">Asked ${Number(qa.askedCount || 1)}× • Source: ${escapeHtml(qa.source || 'user')}</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn btn-outline-green small" onclick="prefillAdminAiTrain('${escapeHtml(qa.question).replace(/'/g, '&#39;')}', '${escapeHtml(qa.answer || '').replace(/'/g, '&#39;')}')">✏ Teach / Edit</button>
            <button type="button" class="admin-mini-btn danger" onclick="deleteAdminAiQa('${escapeHtml(qa.id)}')">Delete</button>
          </div>
        </div>`
        )
        .join('')
    : '<div class="empty-state">No learned Q&As yet. Add your first Q&A above!</div>';
}

function prefillAdminAiTrain(q, a) {
  const qEl = document.getElementById('adminAiTrainQuestion');
  const aEl = document.getElementById('adminAiTrainAnswer');
  if (qEl) qEl.value = q || '';
  if (aEl) {
    aEl.value = a || '';
    aEl.focus();
  }
}

async function submitAdminAiTrain(e) {
  e.preventDefault();
  if (!adminToken) return showToast('Unlock Admin Panel first.');
  const question = document.getElementById('adminAiTrainQuestion').value.trim();
  const answer = document.getElementById('adminAiTrainAnswer').value.trim();
  const res = await apiFetch('/api/admin/bot/learn', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ question, answer }),
  });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Could not save Q&A.');
  document.getElementById('adminAiTrainQuestion').value = '';
  document.getElementById('adminAiTrainAnswer').value = '';
  loadAdminAiTraining();
  showToast('🧠 AI learned the new answer permanently!');
}

async function deleteAdminAiQa(id) {
  if (!adminToken) return;
  const res = await apiFetch(`/api/admin/bot/learned-qa/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { 'x-admin-token': adminToken },
  });
  if (res.ok) {
    loadAdminAiTraining();
    showToast('Deleted Q&A entry.');
  }
}

async function loadAdminWithdrawals() {
  const listEl = document.getElementById('adminWithdrawalsList');
  if (!listEl || !adminToken) return;
  const res = await apiFetch('/api/admin/withdrawals', { headers: { 'x-admin-token': adminToken } });
  const json = await res.json();
  if (!res.ok) return;
  const items = json.withdrawals || [];
  listEl.innerHTML = items.length
    ? items
        .map(
          (w) => `
        <div class="friend-row" style="flex-wrap:wrap;gap:8px;">
          <div style="flex:1;min-width:220px;">
            <div style="font-weight:700;">${escapeHtml(w.userName)} — <span style="color:var(--bb-green);">৳${Number(w.amountBdt).toFixed(2)}</span> via <strong>${escapeHtml(w.method)}</strong></div>
            <div class="small">Account: <strong>${escapeHtml(w.accountNumber)}</strong>${w.note ? ` • ${escapeHtml(w.note)}` : ''}</div>
            <div class="muted" style="font-size:0.74rem;">${new Date(w.createdAt).toLocaleString()}</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            ${
              w.status === 'pending'
                ? `<button type="button" class="btn btn-green small" onclick="decideAdminWithdrawal('${escapeHtml(w.id)}', 'paid')">✅ Mark Paid</button>
                   <button type="button" class="admin-mini-btn danger" onclick="decideAdminWithdrawal('${escapeHtml(w.id)}', 'rejected')">❌ Reject & Refund</button>`
                : `<span class="${w.status === 'paid' ? 'status-badge-active' : 'status-badge-restricted'}">${w.status === 'paid' ? '✅ PAID' : '❌ REFUNDED'}</span>`
            }
          </div>
        </div>`
        )
        .join('')
    : '<div class="empty-state">No withdrawal requests yet.</div>';
}

async function decideAdminWithdrawal(id, decision) {
  if (!adminToken) return;
  const res = await apiFetch(`/api/admin/withdrawals/${encodeURIComponent(id)}/decision`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ decision }),
  });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Could not update withdrawal.');
  loadAdminWithdrawals();
  showToast(decision === 'paid' ? '✅ Marked as PAID & notified user!' : '❌ Rejected & refunded to user POWER wallet!');
}

function prefillPaymentCalculatorForUser() {
  const uid = document.getElementById('payUserSelect')?.value;
  const u = (adminOverview.users || []).find((x) => x.id === uid);
  const m = (u && u.autoMetrics) || {};
  document.getElementById('payLikes').value = m.validLikes || 0;
  document.getElementById('payComments').value = m.totalComments || 0;
  const shEl = document.getElementById('payShares');
  if (shEl) shEl.value = m.totalShares || 0;
  document.getElementById('payMembers').value = m.membersAdded || 0;
  document.getElementById('payReels').value = m.reels || 0;
  document.getElementById('payContent').value = m.contentPosts || 0;
  document.getElementById('payPictures').value = m.pictures || 0;
  document.getElementById('payCourse').value = 0;
  document.getElementById('payTraining').value = 0;
  document.getElementById('payTeaching').value = 0;
  document.getElementById('payEngMed').value = 0;
  document.getElementById('payUsdBonus').value = 0;
  recalcPaymentTotal();
}

function recalcPaymentTotal() {
  const likes = Number(document.getElementById('payLikes')?.value || 0);
  const comments = Number(document.getElementById('payComments')?.value || 0);
  const shares = Number(document.getElementById('payShares')?.value || 0);
  const pts = (likes + comments + shares) * 10;
  const bdt =
    likes * 0.01 +
    comments * 0.01 +
    shares * 0.01 +
    Number(document.getElementById('payMembers')?.value || 0) * 5 +
    Number(document.getElementById('payReels')?.value || 0) * 10 +
    Number(document.getElementById('payContent')?.value || 0) * 10 +
    Number(document.getElementById('payBanglaContent')?.value || 0) * 3 +
    Number(document.getElementById('payPictures')?.value || 0) * 5 +
    Number(document.getElementById('payAffiliate')?.value || 0) * 1000 +
    Number(document.getElementById('payGroupMaking')?.value || 0) * 250 +
    Number(document.getElementById('payCourse')?.value || 0) * 1000 +
    Number(document.getElementById('payTraining')?.value || 0) * 1000 +
    Number(document.getElementById('payTeaching')?.value || 0) * 350 +
    Number(document.getElementById('payEngMed')?.value || 0) * 500;
  const usd = Number(document.getElementById('payUsdBonus')?.value || 0);
  const el = document.getElementById('payLiveTotal');
  if (el) el.textContent = `Total to Approve: ⭐ ${pts.toLocaleString()} Pts | ৳${bdt.toFixed(2)} BDT${usd ? ` | $${usd.toFixed(2)} USD` : ''}`;
}

async function adminApprovePostWithPayment(postId, authorId, typeKey) {
  const payload = { userId: authorId, postId, note: `Post approved (${typeKey})` };
  if (typeKey === 'reel') payload.reels = 1;
  else if (typeKey === 'picture') payload.pictures = 1;
  else if (typeKey === 'bangla') payload.banglaContent = 1;
  else if (typeKey === 'affiliate') payload.affiliateCommission = 1;
  else if (typeKey === 'group') payload.groupMaking = 1;
  else if (typeKey === 'teaching') payload.teachingContent = 1;
  else if (typeKey === 'engmed') payload.engMedContent = 1;
  else payload.contentPosts = 1;

  const res = await apiFetch('/api/admin/payment-urls/approve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (res.ok) {
    appData = json.data;
    adminOverview = {
      dailyReport: json.dailyReport || adminOverview.dailyReport || null,
    users: json.users || [],
      posts: json.posts || [],
      reviewQueue: json.reviewQueue || [],
      paymentLedger: json.paymentLedger || [],
    };
    renderAdminDashboard();
    renderAll();
    updateIncomePolicyStats();
    await autoSyncCloudDrives();
    showToast(`Post published & +৳${json.totalBdt} BDT added to user's Top Bar!`);
  } else {
    showToast(json.error || 'Could not approve post.');
  }
}

async function adminDecideRedemption(redId, decision) {
  const res = await apiFetch(`/api/admin/redemptions/${encodeURIComponent(redId)}/decision`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ decision }),
  });
  const json = await res.json();
  if (res.ok) {
    appData = json.data;
    adminOverview = {
      dailyReport: json.dailyReport || adminOverview.dailyReport || null,
    users: json.users || [],
      posts: json.posts || [],
      reviewQueue: json.reviewQueue || [],
      paymentLedger: json.paymentLedger || [],
      redemptionHistory: json.redemptionHistory || [],
    };
    renderAdminDashboard();
    renderAll();
    showToast(`Conversion ${decision.toUpperCase()}!`);
  } else {
    showToast(json.error || 'Could not update conversion.');
  }
}

function renderAdminPromoSection() {
  const autoToggle = document.getElementById('botAutoReplyToggle');
  if (autoToggle) autoToggle.checked = adminOverview.botAutoReplyEnabled !== false;

  const promos = adminOverview.promoCampaigns || [];
  const pending = promos.filter((p) => p.status === 'pending');
  const history = promos.filter((p) => p.status !== 'pending');

  const pendingEl = document.getElementById('adminPromoPendingList');
  if (pendingEl) {
    pendingEl.innerHTML = pending.length
      ? pending
          .map(
            (p) => `
          <div class="storage-option-box border-red-green" style="display:flex;flex-direction:column;gap:8px;">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
              <strong style="color:var(--bb-green);">${escapeHtml(p.title || 'Promotional Offer')}</strong>
              <span class="status-badge-restricted">PENDING APPROVAL (${escapeHtml(p.createdBy || 'Bot')})</span>
            </div>
            <textarea id="promoDraftText_${escapeHtml(p.id)}" rows="3" class="text-input" style="width:100%;">${escapeHtml(p.text || '')}</textarea>
            <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
              <button type="button" class="admin-mini-btn danger" onclick="rejectPromoCampaign('${escapeHtml(p.id)}')">✖ Reject</button>
              <button type="button" class="btn btn-green small" onclick="approvePromoCampaign('${escapeHtml(p.id)}')">✅ Approve & Send to All Users</button>
            </div>
          </div>`
          )
          .join('')
      : '<div class="empty-state">No pending promotional messages. Click "✨ Auto-Draft Promo (Bot)" or write one above.</div>';
  }

  const historyEl = document.getElementById('adminPromoHistoryList');
  if (historyEl) {
    historyEl.innerHTML = history.length
      ? history
          .slice(0, 20)
          .map(
            (p) => `
          <div class="friend-dir-row" style="flex-wrap:wrap;">
            <div class="friend-dir-meta" style="flex:1;min-width:220px;">
              <span class="friend-dir-name">
                ${escapeHtml(p.title || 'Promo')}
                <span class="${p.status === 'approved' ? 'status-badge-active' : 'status-badge-blocked'}">${escapeHtml(String(p.status || '').toUpperCase())}</span>
              </span>
              <span class="small muted">${escapeHtml((p.text || '').slice(0, 120))} • Sent to ${p.sentCount || 0} user(s)</span>
            </div>
          </div>`
          )
          .join('')
      : '<div class="empty-state">No sent or rejected promo campaigns yet.</div>';
  }
}

async function saveBotAutoReplyConfig() {
  if (!adminToken) return;
  const enabled = Boolean(document.getElementById('botAutoReplyToggle')?.checked);
  const res = await apiFetch('/api/admin/bot/auto-reply-config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ enabled }),
  });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Failed to update auto-reply setting');
  adminOverview.botAutoReplyEnabled = json.botAutoReplyEnabled !== false;
  showToast(`Bot Auto-Reply ${adminOverview.botAutoReplyEnabled ? 'ENABLED' : 'PAUSED'}!`);
}

async function runBotSlangScan() {
  if (!adminToken) return;
  const btn = document.getElementById('adminScanSlangBtn');
  const resEl = document.getElementById('adminScanSlangResult');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Scanning all posts, comments & messages...';
  }
  try {
    const res = await apiFetch('/api/admin/bot/scan-slang', {
      method: 'POST',
      headers: { 'x-admin-token': adminToken },
    });
    const json = await res.json();
    if (!res.ok) {
      showToast(json.error || 'Scan failed');
    } else {
      const msg = `Removed ${json.totalRemoved} item(s): ${json.removedPosts} post(s), ${json.removedComments} comment(s), ${json.removedMessages} message(s).`;
      if (resEl) resEl.textContent = msg;
      showToast(`🧹 ${msg}`);
      adminOverview.posts = json.posts || adminOverview.posts;
      adminOverview.reviewQueue = json.reviewQueue || adminOverview.reviewQueue;
      if (json.data) appData = json.data;
      renderAll();
      renderAdminDashboard();
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '🧹 Scan & Remove Bad Words Now';
    }
  }
}

async function generateBotPromoDraft() {
  if (!adminToken) return;
  const res = await apiFetch('/api/admin/promo/draft-bot', {
    method: 'POST',
    headers: { 'x-admin-token': adminToken },
  });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Failed to generate promo draft');
  adminOverview.promoCampaigns = json.promoCampaigns || adminOverview.promoCampaigns;
  renderAdminDashboard();
  showToast('Bot drafted a promotional message for your approval!');
}

async function createPromoDraft(e) {
  if (e) e.preventDefault();
  if (!adminToken) return;
  const title = (document.getElementById('promoTitleInput')?.value || '').trim();
  const text = (document.getElementById('promoTextInput')?.value || '').trim();
  if (!text) return showToast('Enter promotional text first.');
  const res = await apiFetch('/api/admin/promo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ title, text }),
  });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Failed to save promo draft');
  document.getElementById('promoTextInput').value = '';
  adminOverview.promoCampaigns = json.promoCampaigns || adminOverview.promoCampaigns;
  renderAdminDashboard();
  showToast('Promotional draft saved — waiting for Admin approval.');
}

async function approvePromoCampaign(id) {
  if (!adminToken) return;
  const text = (document.getElementById(`promoDraftText_${id}`)?.value || '').trim();
  const res = await apiFetch(`/api/admin/promo/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ text }),
  });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Failed to approve promo');
  adminOverview.promoCampaigns = json.promoCampaigns || adminOverview.promoCampaigns;
  adminOverview.posts = json.posts || adminOverview.posts;
  if (json.data) appData = json.data;
  renderAll();
  renderAdminDashboard();
  showToast(`📣 Approved & sent promotional message to ${json.sentCount} user(s)!`);
}

async function rejectPromoCampaign(id) {
  if (!adminToken) return;
  const res = await fetch(`/api/admin/promo/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    headers: { 'x-admin-token': adminToken },
  });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Failed to reject promo');
  adminOverview.promoCampaigns = json.promoCampaigns || adminOverview.promoCampaigns;
  renderAdminDashboard();
  showToast('Promotional campaign rejected.');
}

function renderAnwarScheduleSection() {
  const cfg = adminOverview.anwarSchedulerConfig || { enabled: true, intervalMinutes: 60, startHour: 0, endHour: 23, loopQueue: true, totalPosted: 0 };
  const list = adminOverview.anwarSchedule || [];
  const enEl = document.getElementById('anwarSchEnabled');
  const intEl = document.getElementById('anwarSchInterval');
  const stEl = document.getElementById('anwarSchStartHour');
  const endEl = document.getElementById('anwarSchEndHour');
  const loopEl = document.getElementById('anwarSchLoop');
  const statusEl = document.getElementById('anwarSchStatusText');

  if (enEl) enEl.checked = cfg.enabled !== false;
  if (intEl) intEl.value = String(cfg.intervalMinutes || 60);
  if (stEl) stEl.value = String(cfg.startHour ?? 0);
  if (endEl) endEl.value = String(cfg.endHour ?? 23);
  if (loopEl) loopEl.checked = cfg.loopQueue !== false;
  if (statusEl) {
    const lastTxt = cfg.lastPostedAt ? new Date(cfg.lastPostedAt).toLocaleString() : 'Never yet';
    statusEl.textContent = `${cfg.enabled !== false ? '🟢 ACTIVE' : '⏸ PAUSED'} • Every ${cfg.intervalMinutes || 60} min • Hours ${cfg.startHour ?? 0}:00–${cfg.endHour ?? 23}:59 • Total auto-posted: ${cfg.totalPosted || 0} • Last: ${lastTxt}`;
  }

  const listEl = document.getElementById('adminScheduleList');
  if (!listEl) return;
  listEl.innerHTML = list.length
    ? list
        .map(
          (item) => `
        <div class="storage-option-box ${item.status === 'pending' ? 'border-red-green' : 'border-green-red'}" style="display:flex;flex-direction:column;gap:6px;">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
            <strong style="font-size:0.9rem;">
              ${item.type === 'post' ? '🤖 FEED Post' : '📩 SMS Announcement'}
              <span class="${item.status === 'posted' ? 'status-badge-active' : 'status-badge-restricted'}" style="margin-left:6px;">${escapeHtml(String(item.status || 'pending').toUpperCase())}</span>
            </strong>
            <span class="small muted">
              ${item.scheduledAt ? `Scheduled: ${new Date(item.scheduledAt).toLocaleString()}` : 'Hourly Queue'}
              ${item.postedAt ? ` • Posted: ${new Date(item.postedAt).toLocaleString()}` : ''}
            </span>
          </div>
          <div style="white-space:pre-wrap;font-size:0.92rem;background:var(--bg-canvas);padding:8px 10px;border-radius:8px;border:1px solid var(--line-subtle);">${escapeHtml(item.text || '')}</div>
          <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
            ${item.status === 'pending' ? `<button type="button" class="btn btn-green small" onclick="postAnwarScheduleNow('${escapeHtml(item.id)}')">⚡ Post Now</button>` : ''}
            <button type="button" class="admin-mini-btn danger" onclick="deleteAnwarScheduleItem('${escapeHtml(item.id)}')">Delete</button>
          </div>
        </div>`
        )
        .join('')
    : '<div class="empty-state">No custom scheduled messages yet. Add one above — or ANWAR AI will rotate built-in helpful Bangla/English tips 1 per hour while enabled!</div>';
}

async function saveAnwarSchedulerConfig() {
  if (!adminToken) return;
  const payload = {
    enabled: Boolean(document.getElementById('anwarSchEnabled')?.checked),
    intervalMinutes: Number(document.getElementById('anwarSchInterval')?.value || 60),
    startHour: Number(document.getElementById('anwarSchStartHour')?.value || 0),
    endHour: Number(document.getElementById('anwarSchEndHour')?.value ?? 23),
    loopQueue: Boolean(document.getElementById('anwarSchLoop')?.checked),
  };
  const res = await apiFetch('/api/admin/anwar-schedule/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Failed to save schedule settings');
  adminOverview.anwarSchedulerConfig = json.anwarSchedulerConfig || adminOverview.anwarSchedulerConfig;
  renderAnwarScheduleSection();
  showToast('ANWAR AI schedule settings saved!');
}

async function addAnwarScheduleItem(e) {
  if (e) e.preventDefault();
  if (!adminToken) return;
  const text = (document.getElementById('anwarSchText')?.value || '').trim();
  const type = document.getElementById('anwarSchType')?.value || 'sms';
  const scheduledAt = document.getElementById('anwarSchAt')?.value || '';
  if (!text) return showToast('Please write a message first.');
  const res = await apiFetch('/api/admin/anwar-schedule', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ text, type, scheduledAt }),
  });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Failed to add scheduled message');
  document.getElementById('anwarSchText').value = '';
  document.getElementById('anwarSchAt').value = '';
  adminOverview.anwarSchedule = json.anwarSchedule || adminOverview.anwarSchedule;
  adminOverview.anwarSchedulerConfig = json.anwarSchedulerConfig || adminOverview.anwarSchedulerConfig;
  renderAdminDashboard();
  showToast('Scheduled SMS/Post added to ANWAR AI queue!');
}

async function postAnwarScheduleNow(id) {
  if (!adminToken) return;
  const res = await fetch(`/api/admin/anwar-schedule/${encodeURIComponent(id)}/post-now`, {
    method: 'POST',
    headers: { 'x-admin-token': adminToken },
  });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Failed to publish scheduled item');
  adminOverview.anwarSchedule = json.anwarSchedule || adminOverview.anwarSchedule;
  adminOverview.anwarSchedulerConfig = json.anwarSchedulerConfig || adminOverview.anwarSchedulerConfig;
  adminOverview.posts = json.posts || adminOverview.posts;
  if (json.data) appData = json.data;
  renderAll();
  renderAdminDashboard();
  showToast('ANWAR AI published the message to FEED!');
}

async function deleteAnwarScheduleItem(id) {
  if (!adminToken) return;
  const res = await fetch(`/api/admin/anwar-schedule/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { 'x-admin-token': adminToken },
  });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Failed to delete item');
  adminOverview.anwarSchedule = json.anwarSchedule || adminOverview.anwarSchedule;
  renderAdminDashboard();
  showToast('Removed from schedule queue.');
}

function renderAdminBotSection() {
  const cfg = adminOverview.botConfig || { enabled: true, intervalHours: 6, lastRunAt: '', lastStatus: '', lastError: '' };
  const botQueue = adminOverview.botQueue || [];
  const enabledEl = document.getElementById('adminBotEnabled');
  const intervalEl = document.getElementById('adminBotInterval');
  const statusEl = document.getElementById('adminBotStatusText');
  if (enabledEl) enabledEl.checked = cfg.enabled !== false;
  if (intervalEl) intervalEl.value = String(cfg.intervalHours || 6);
  if (statusEl) {
    if (cfg.lastError) {
      statusEl.innerHTML = `<span style="color:var(--bb-red);font-weight:600;">Error: ${escapeHtml(cfg.lastError)}</span>`;
    } else if (cfg.lastRunAt) {
      statusEl.textContent = `${cfg.lastStatus || 'Completed'} • Last run: ${new Date(cfg.lastRunAt).toLocaleString()}`;
    } else {
      statusEl.textContent = 'Ready — click "Run Bot Now" to fetch from massbd.org';
    }
  }

  const pendingEl = document.getElementById('adminBotPendingList');
  const historyEl = document.getElementById('adminBotHistoryList');
  const pending = botQueue.filter((b) => b.status === 'pending');
  const history = botQueue.filter((b) => b.status !== 'pending');

  if (pendingEl) {
    pendingEl.innerHTML = pending.length
      ? pending
          .map(
            (b) => `
          <div class="storage-option-box border-green-red" style="display:flex;flex-direction:column;gap:8px;">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:6px;">
              <div>
                <strong style="color:var(--bb-green);">${escapeHtml(b.sourceTitle || 'MASSBD Update')}</strong>
                <div class="small muted">
                  Source: <a href="${escapeHtml(b.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(b.sourceUrl)}</a>
                  • Drafted by <strong>${escapeHtml(b.authorName || 'MASSBD Bot (Admin)')}</strong> (${escapeHtml(b.trigger || 'manual')})
                </div>
              </div>
              <span class="status-badge-restricted">PENDING APPROVAL</span>
            </div>
            <textarea id="botDraftText_${escapeHtml(b.id)}" rows="6" class="text-input" style="width:100%;font-family:inherit;resize:vertical;">${escapeHtml(b.generatedText || '')}</textarea>
            <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
              <button type="button" class="admin-mini-btn danger" onclick="rejectBotDraft('${escapeHtml(b.id)}')">✖ Reject</button>
              <button type="button" class="btn btn-outline-green small" onclick="queueBotDraftToSchedule('${escapeHtml(b.id)}')">⏰ Add to AI Schedule</button>
              <button type="button" class="btn btn-green small" onclick="approveBotDraft('${escapeHtml(b.id)}')">✅ Approve & Publish to FEED</button>
            </div>
          </div>`
          )
          .join('')
      : '<div class="empty-state">No pending bot drafts right now. Click "⚡ Run Bot Now" to fetch fresh content from massbd.org.</div>';
  }

  if (historyEl) {
    historyEl.innerHTML = history.length
      ? history
          .slice(0, 20)
          .map(
            (b) => `
          <div class="friend-dir-row" style="flex-wrap:wrap;">
            <div class="friend-dir-meta" style="flex:1;min-width:220px;">
              <span class="friend-dir-name">
                ${escapeHtml(b.sourceTitle || 'MASSBD Update')}
                <span class="${b.status === 'approved' ? 'status-badge-active' : 'status-badge-blocked'}">${escapeHtml(String(b.status || '').toUpperCase())}</span>
              </span>
              <span class="small muted">
                <a href="${escapeHtml(b.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(b.sourceUrl)}</a>
                • ${new Date(b.approvedAt || b.rejectedAt || b.createdAt).toLocaleString()}
              </span>
            </div>
          </div>`
          )
          .join('')
      : '<div class="empty-state">No approved or rejected bot posts yet.</div>';
  }
}

function populateAdminNotifyUsers() {
  const sel = document.getElementById('adminNotifyUserSelect');
  if (!sel) return;
  const users = adminOverview.users || [];
  const prev = sel.value;
  sel.innerHTML =
    `<option value="ALL">📢 ALL USERS (${users.length} users)</option>` +
    users
      .map(
        (u) =>
          `<option value="${escapeHtml(u.id)}">${escapeHtml(u.name)} (${escapeHtml(u.email || u.username || u.id)})</option>`
      )
      .join('');
  if (prev) sel.value = prev;
}

async function sendAdminUserNotification(e) {
  if (e) e.preventDefault();
  if (!adminToken) return;
  const userId = document.getElementById('adminNotifyUserSelect')?.value || '';
  const message = (document.getElementById('adminNotifyMessageInput')?.value || '').trim();
  const resEl = document.getElementById('adminNotifyResultMsg');
  if (!userId || !message) return showToast('Select a user and enter a message.');

  const res = await apiFetch('/api/admin/notify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ userId, message }),
  });
  const json = await res.json();
  if (!res.ok) {
    if (resEl) resEl.textContent = json.error || 'Failed to send notification.';
    return showToast(json.error || 'Failed to send notification.');
  }
  document.getElementById('adminNotifyMessageInput').value = '';
  const msg = `🔔 Notification sent to ${json.sentCount} user(s)!`;
  if (resEl) resEl.textContent = msg;
  if (json.data) {
    appData = json.data;
    renderNotifications();
  }
  showToast(msg);
}

async function generateInstantBotPost(addToSchedule = false) {
  if (!adminToken) return;
  const topic = (document.getElementById('adminBotTopicInput')?.value || '').trim();
  const res = await apiFetch('/api/admin/bot/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ topic, addToSchedule }),
  });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Failed to generate post.');
  if (topic) document.getElementById('adminBotTopicInput').value = '';
  adminOverview.botQueue = json.botQueue || adminOverview.botQueue;
  adminOverview.anwarSchedule = json.anwarSchedule || adminOverview.anwarSchedule;
  renderAdminDashboard();
  showToast(addToSchedule ? 'Fresh post generated & added to ANWAR AI Schedule! ⏰' : 'Fresh post draft generated for approval! ✨');
}

async function queueBotDraftToSchedule(draftId) {
  if (!adminToken) return;
  const textarea = document.getElementById(`botDraftText_${draftId}`);
  const content = textarea ? textarea.value.trim() : '';
  const res = await fetch(`/api/admin/bot/${encodeURIComponent(draftId)}/queue-schedule`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ content }),
  });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Failed to queue draft.');
  adminOverview.botQueue = json.botQueue || adminOverview.botQueue;
  adminOverview.anwarSchedule = json.anwarSchedule || adminOverview.anwarSchedule;
  renderAdminDashboard();
  showToast('Draft moved to ANWAR AI Hourly Schedule! ⏰');
}

async function runMassbdBotNow() {
  if (!adminToken) return;
  const btn = document.getElementById('adminBotRunBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Fetching from massbd.org...';
  }
  try {
    const res = await apiFetch('/api/admin/bot/run', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-token': adminToken,
      },
      body: JSON.stringify({ limit: 5 }),
    });
    const json = await res.json();
    if (!res.ok) {
      showToast(json.error || 'Bot failed to fetch from massbd.org');
    } else {
      showToast(`MASSBD Bot fetched ${json.totalFetched} item(s), added ${json.added} new draft(s) for approval!`);
    }
    adminOverview = {
      users: json.users || adminOverview.users,
      posts: json.posts || adminOverview.posts,
      reviewQueue: json.reviewQueue || adminOverview.reviewQueue,
      paymentLedger: json.paymentLedger || adminOverview.paymentLedger,
      redemptionHistory: json.redemptionHistory || adminOverview.redemptionHistory,
      botQueue: json.botQueue || adminOverview.botQueue,
      botConfig: json.botConfig || adminOverview.botConfig,
    };
    if (json.data) appData = json.data;
    renderAdminDashboard();
  } catch (err) {
    showToast('Error running MASSBD Bot: ' + err.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '⚡ Run Bot Now';
    }
  }
}

async function saveMassbdBotConfig() {
  if (!adminToken) return;
  const enabled = Boolean(document.getElementById('adminBotEnabled')?.checked);
  const intervalHours = Number(document.getElementById('adminBotInterval')?.value || 6);
  const res = await apiFetch('/api/admin/bot/config', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-admin-token': adminToken,
    },
    body: JSON.stringify({ enabled, intervalHours }),
  });
  const json = await res.json();
  if (!res.ok) {
    showToast(json.error || 'Failed to save bot settings');
    return;
  }
  adminOverview.botConfig = json.botConfig || adminOverview.botConfig;
  renderAdminBotSection();
  showToast('MASSBD Bot schedule saved!');
}

async function approveBotDraft(draftId) {
  if (!adminToken) return;
  const textarea = document.getElementById(`botDraftText_${draftId}`);
  const content = textarea ? textarea.value.trim() : '';
  const res = await fetch(`/api/admin/bot/${encodeURIComponent(draftId)}/approve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-admin-token': adminToken,
    },
    body: JSON.stringify({ content }),
  });
  const json = await res.json();
  if (!res.ok) {
    showToast(json.error || 'Failed to approve bot draft');
    return;
  }
  adminOverview = {
    users: json.users || adminOverview.users,
    posts: json.posts || adminOverview.posts,
    reviewQueue: json.reviewQueue || adminOverview.reviewQueue,
    paymentLedger: json.paymentLedger || adminOverview.paymentLedger,
    redemptionHistory: json.redemptionHistory || adminOverview.redemptionHistory,
    botQueue: json.botQueue || adminOverview.botQueue,
    botConfig: json.botConfig || adminOverview.botConfig,
  };
  if (json.data) appData = json.data;
  renderAll();
  renderAdminDashboard();
  showToast('Bot post approved & published to FEED!');
}

async function rejectBotDraft(draftId) {
  if (!adminToken) return;
  const res = await fetch(`/api/admin/bot/${encodeURIComponent(draftId)}/reject`, {
    method: 'POST',
    headers: { 'x-admin-token': adminToken },
  });
  const json = await res.json();
  if (!res.ok) {
    showToast(json.error || 'Failed to reject bot draft');
    return;
  }
  adminOverview.botQueue = json.botQueue || adminOverview.botQueue;
  renderAdminDashboard();
  showToast('Bot draft rejected.');
}

function renderAdminDashboard() {
  const q = (document.getElementById('adminSearchInput')?.value || '').trim().toLowerCase();
  const users = adminOverview.users || [];
  const posts = adminOverview.posts || [];
  const reviewQueue = adminOverview.reviewQueue || [];
  const paymentLedger = adminOverview.paymentLedger || [];
  const redemptionHistory = adminOverview.redemptionHistory || [];
  const pendingPosts = posts.filter((p) => p.approvalStatus === 'pending');

  const redListEl = document.getElementById('adminRedemptionHistoryList');
  if (redListEl) {
    redListEl.innerHTML = redemptionHistory.length
      ? redemptionHistory
          .map(
            (r) => `
          <div class="friend-dir-row" style="flex-wrap:wrap;">
            <div class="friend-dir-meta" style="flex:1;min-width:220px;">
              <span class="friend-dir-name">
                ${escapeHtml(r.userName)} (${escapeHtml(r.userEmail)})
                <span class="${r.adminStatus === 'approved' ? 'status-badge-active' : r.adminStatus === 'rejected' ? 'status-badge-blocked' : 'status-badge-restricted'}">${escapeHtml(r.adminStatus.toUpperCase())}</span>
              </span>
              <span class="small">Converted <strong>-${r.pointsConverted} Pts</strong> → <strong style="color:var(--bb-green);">+৳${Number(r.bdtAdded).toFixed(2)} BDT</strong> • ${new Date(r.createdAt).toLocaleString()}</span>
            </div>
            <div class="admin-action-bar">
              ${r.adminStatus !== 'approved' ? `<button class="admin-mini-btn" onclick="adminDecideRedemption('${escapeHtml(r.id)}','approved')">Approve</button>` : ''}
              ${r.adminStatus !== 'rejected' ? `<button class="admin-mini-btn danger" onclick="adminDecideRedemption('${escapeHtml(r.id)}','rejected')">Reject & Refund</button>` : ''}
            </div>
          </div>`
          )
          .join('')
      : '<div class="empty-state">No Points → TK conversions submitted yet.</div>';
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  const rpt = adminOverview.dailyReport || {
    date: todayStr,
    totalUsersToday: users.filter((u) => String(u.lastLoginAt || '').slice(0, 10) === todayStr || String(u.addedAt || u.createdAt || '').slice(0, 10) === todayStr).length,
    totalUsersAsOnToday: users.length,
    newUsersToday: users.filter((u) => String(u.addedAt || u.createdAt || '').slice(0, 10) === todayStr).length,
    newlyPostedToday: posts.filter((p) => String(p.createdAt || '').slice(0, 10) === todayStr).length,
  };
  const r1 = document.getElementById('rptTotalUsersToday');
  const r2 = document.getElementById('rptTotalUsersAsOnToday');
  const r3 = document.getElementById('rptNewUsersToday');
  const r4 = document.getElementById('rptNewlyPostedToday');
  const rDate = document.getElementById('rptDateLabel');
  if (r1) r1.textContent = Number(rpt.totalUsersToday || 0).toLocaleString();
  if (r2) r2.textContent = Number(rpt.totalUsersAsOnToday || 0).toLocaleString();
  if (r3) r3.textContent = Number(rpt.newUsersToday || 0).toLocaleString();
  if (r4) r4.textContent = Number(rpt.newlyPostedToday || 0).toLocaleString();
  if (rDate) rDate.textContent = `🔒 Admin-Only Daily Report • As on ${rpt.date || todayStr}`;

  document.getElementById('adminUsersCount').textContent = users.length;
  const todayIso = new Date().toISOString().slice(0, 10);
  const getJoinTs = (u) => {
    if (u.addedAt) return new Date(u.addedAt).getTime() || 0;
    if (u.createdAt) return new Date(u.createdAt).getTime() || 0;
    const m = String(u.id || '').match(/^user-(\d{10,})/);
    return m ? Number(m[1]) : 0;
  };
  const newUsersSorted = users
    .filter((u) => !String(u.id || '').startsWith('demo50-'))
    .slice()
    .sort((a, b) => getJoinTs(b) - getJoinTs(a));
  const newUsersCountEl = document.getElementById('adminNewUsersCount');
  if (newUsersCountEl) newUsersCountEl.textContent = newUsersSorted.length;
  const regDataCountEl = document.getElementById('adminRegDataCount');
  if (regDataCountEl) regDataCountEl.textContent = users.length;
  if (adminActiveTab === 'regdata') renderAdminRegistrationData();
  document.getElementById('adminPostsCount').textContent = posts.length;
  const pendingPostsCountEl = document.getElementById('adminPendingPostsCount');
  if (pendingPostsCountEl) pendingPostsCountEl.textContent = pendingPosts.length;
  const pendingAi = reviewQueue.filter((r) => r.reviewStatus === 'pending').length;
  const aiCountEl = document.getElementById('adminAiCount');
  if (aiCountEl) aiCountEl.textContent = pendingAi;

  const botQueue = adminOverview.botQueue || [];
  const botPendingCount = botQueue.filter((b) => b.status === 'pending').length;
  const botCountEl = document.getElementById('adminBotPendingCount');
  if (botCountEl) botCountEl.textContent = botPendingCount;
  renderAdminBotSection();

  const anwarSchedule = adminOverview.anwarSchedule || [];
  const schPendingCount = anwarSchedule.filter((s) => s.status === 'pending').length;
  const schCountEl = document.getElementById('adminSchedulePendingCount');
  if (schCountEl) schCountEl.textContent = schPendingCount;
  renderAnwarScheduleSection();

  const promos = adminOverview.promoCampaigns || [];
  const promoPendingCount = promos.filter((p) => p.status === 'pending').length;
  const promoCountEl = document.getElementById('adminPromoPendingCount');
  if (promoCountEl) promoCountEl.textContent = promoPendingCount;
  renderAdminPromoSection();

  // Populate PAYMENT URLS user selector & pending posts
  const paySelect = document.getElementById('payUserSelect');
  if (paySelect) {
    const prevVal = paySelect.value;
    paySelect.innerHTML = users
      .map(
        (u) =>
          `<option value="${escapeHtml(u.id)}">${escapeHtml(u.name)} (${escapeHtml(u.email || u.username)}) — Auto Est: ৳${(u.autoMetrics && u.autoMetrics.estimatedBdt) || 0} BDT</option>`
      )
      .join('');
    if (prevVal && users.some((u) => u.id === prevVal)) paySelect.value = prevVal;
    if (adminActiveTab === 'payment' && paySelect.value) prefillPaymentCalculatorForUser();
  }

  const pendingListEl = document.getElementById('adminPendingPostsList');
  if (pendingListEl) {
    pendingListEl.innerHTML = pendingPosts.length
      ? pendingPosts
          .map(
            (p) => `
          <div class="friend-dir-row" style="flex-wrap:wrap;">
            <div class="friend-dir-meta" style="flex:1;min-width:220px;">
              <span class="friend-dir-name">${escapeHtml(p.authorName)} <span class="status-badge-restricted">PENDING</span></span>
              <span class="small">${escapeHtml((p.content || '[Media Post]').slice(0, 140))}</span>
            </div>
            <div class="admin-action-bar">
              <button class="admin-mini-btn" onclick="adminApprovePostWithPayment('${escapeHtml(p.id)}','${escapeHtml(p.authorId)}','content')">Publish +10 TK</button>
              <button class="admin-mini-btn" onclick="adminApprovePostWithPayment('${escapeHtml(p.id)}','${escapeHtml(p.authorId)}','reel')">Reel +10 TK</button>
              <button class="admin-mini-btn" onclick="adminApprovePostWithPayment('${escapeHtml(p.id)}','${escapeHtml(p.authorId)}','picture')">Pic +1 TK</button>
              <button class="admin-mini-btn" onclick="adminApprovePostWithPayment('${escapeHtml(p.id)}','${escapeHtml(p.authorId)}','teaching')">Teach +350 TK</button>
              <button class="admin-mini-btn warn" onclick="adminApprovePostWithPayment('${escapeHtml(p.id)}','${escapeHtml(p.authorId)}','engmed')">Eng/Med +500 TK</button>
              <button class="admin-mini-btn danger" onclick="adminDeletePost('${escapeHtml(p.id)}')">Delete</button>
            </div>
          </div>`
          )
          .join('')
      : '<div class="empty-state">No pending posts waiting for approval.</div>';
  }

  const ledgerEl = document.getElementById('adminPaymentLedgerList');
  if (ledgerEl) {
    ledgerEl.innerHTML = paymentLedger.length
      ? paymentLedger
          .slice(0, 10)
          .map(
            (item) => `
          <div class="friend-dir-row">
            <div class="friend-dir-meta">
              <span class="friend-dir-name">${escapeHtml(item.userName)} — <strong style="color:var(--bb-green);">+৳${item.totalBdt} BDT</strong>${item.totalUsd ? ` / +$${item.totalUsd} USD` : ''}</span>
              <span class="muted small">${escapeHtml(item.note || '')} • ${new Date(item.approvedAt).toLocaleString()}</span>
            </div>
          </div>`
          )
          .join('')
      : '<div class="empty-state">No approved payments yet.</div>';
  }

  // Render AI Review Queue
  const aiListEl = document.getElementById('adminAiList');
  if (aiListEl) {
    aiListEl.innerHTML = reviewQueue.length
      ? reviewQueue
          .map(
            (r) => `
          <div class="friend-dir-row" style="flex-wrap:wrap;border-left:5px solid var(--bb-red);">
            <div class="friend-dir-meta" style="flex:1;min-width:240px;">
              <span class="friend-dir-name">
                🤖 ${escapeHtml(r.userName)} (${escapeHtml(r.userEmail)})
                <span class="${r.reviewStatus === 'pending' ? 'status-badge-blocked' : 'status-badge-active'}">${escapeHtml(r.reviewStatus.toUpperCase())}</span>
              </span>
              <span class="small" style="color:var(--bb-red);font-weight:700;">Blocked ${escapeHtml(r.type)}: "${escapeHtml(r.flaggedText)}"</span>
              <span class="muted small">ANWAR AI Reasons: ${escapeHtml((r.reasons || []).join(', '))} • ${new Date(r.detectedAt).toLocaleString()}</span>
            </div>
            <div class="admin-action-bar">
              <button class="admin-mini-btn" onclick="adminSetUserStatus('${escapeHtml(r.userId)}', 'active'); adminResolveReview('${escapeHtml(r.id)}')">Unblock User</button>
              <button class="admin-mini-btn danger" onclick="adminSetUserStatus('${escapeHtml(r.userId)}', 'banned'); adminResolveReview('${escapeHtml(r.id)}')">Ban Permanently</button>
              ${r.reviewStatus === 'pending' ? `<button class="admin-mini-btn warn" onclick="adminResolveReview('${escapeHtml(r.id)}')">Keep Blocked</button>` : ''}
              <button class="admin-mini-btn danger" onclick="adminRemoveUser('${escapeHtml(r.userId)}', '${escapeHtml(r.userName)}')">Delete User</button>
            </div>
          </div>`
          )
          .join('')
      : '<div class="empty-state">🤖 ANWAR AI is active — no slang or abusive comments detected yet!</div>';
  }

  // Render Users List
  const filteredUsers = q
    ? users.filter(
        (u) =>
          (u.name || '').toLowerCase().includes(q) ||
          (u.email || '').toLowerCase().includes(q) ||
          (u.whatsapp || '').toLowerCase().includes(q) ||
          (u.status || '').toLowerCase().includes(q)
      )
    : users;

  document.getElementById('adminUsersList').innerHTML = filteredUsers.length
    ? filteredUsers
        .map((u) => {
          const st = u.status || 'active';
          return `
          <div class="friend-dir-row" style="flex-wrap:wrap;">
            <div class="friend-dir-info">
              ${renderAvatarHtml(u.avatar, u.name, u.color)}
              <div class="friend-dir-meta">
                <span class="friend-dir-name">
                  ${escapeHtml(u.name)}
                  <span class="status-badge-${escapeHtml(st)}">${escapeHtml(st.toUpperCase())}</span>
                </span>
                <span class="muted small">
                  ${escapeHtml(u.email || u.username)} • ${u.postsCount || 0} Posts${u.whatsapp ? ` • WA: ${escapeHtml(u.whatsapp)}` : ''} •
                  <strong style="color:var(--bb-green);">৳${Number((u.powerWallet && u.powerWallet.bdt) || 0).toLocaleString()} BDT</strong> /
                  <strong style="color:#B45309;">⭐ ${Number((u.powerWallet && u.powerWallet.points) || 0).toLocaleString()} Pts</strong>
                </span>
              </div>
            </div>
            <div class="admin-action-bar">
              <button class="admin-mini-btn" style="background:#E0F2FE;color:#0369A1;border-color:#7DD3FC;font-weight:700;" onclick="openAdminUserProfile('${escapeHtml(u.id)}')">👁 View Profile</button>
              <select class="admin-mini-btn" title="Set User Level" onchange="adminSetUserLevel('${escapeHtml(u.id)}', this.value)">
                ${['User', 'MEMBER', 'LEVEL 01', 'LEVEL 02', 'LEVEL 03', 'LEVEL 04', 'LEVEL 05', 'LEVEL 06', 'Director', 'Investor']
                  .map((lvl) => `<option value="${lvl}" ${(u.roleLevel || u.level || 'User') === lvl ? 'selected' : ''}>${lvl}</option>`)
                  .join('')}
              </select>
              <button class="admin-mini-btn" onclick="openAdminWalletBox('${escapeHtml(u.id)}')">⚡ BDT / ⭐ Pts</button>
              <button class="admin-mini-btn" style="background:#DCFCE7;color:#166534;border-color:#86EFAC;font-weight:700;" onclick="adminQuickAdjustMoney('${escapeHtml(u.id)}', '${escapeHtml(u.name || '').replace(/'/g, '&#39;')}', 'add')">+ Add TK</button>
              <button class="admin-mini-btn danger" style="font-weight:700;" onclick="adminQuickAdjustMoney('${escapeHtml(u.id)}', '${escapeHtml(u.name || '').replace(/'/g, '&#39;')}', 'deduct')">− Delete TK</button>
              <button class="admin-mini-btn" onclick="adminReviewUser('${escapeHtml(u.id)}')">Review</button>
              <button class="admin-mini-btn" onclick="openAdminEditUser('${escapeHtml(u.id)}')">Edit</button>
              ${st !== 'active' ? `<button class="admin-mini-btn" onclick="adminSetUserStatus('${escapeHtml(u.id)}', 'active')">Activate</button>` : ''}
              ${st !== 'restricted' ? `<button class="admin-mini-btn warn" onclick="adminSetUserStatus('${escapeHtml(u.id)}', 'restricted')">Restrict</button>` : ''}
              ${st !== 'blocked' ? `<button class="admin-mini-btn danger" onclick="adminSetUserStatus('${escapeHtml(u.id)}', 'blocked')">Block</button>` : ''}
              ${st !== 'banned' ? `<button class="admin-mini-btn danger" onclick="adminSetUserStatus('${escapeHtml(u.id)}', 'banned')">Ban</button>` : ''}
              <button class="admin-mini-btn danger" onclick="adminRemoveUser('${escapeHtml(u.id)}', '${escapeHtml(u.name)}')">Delete</button>
            </div>
          </div>`;
        })
        .join('')
    : '<div class="empty-state">No matching users found.</div>';

  // Render New Users List (newest first, real users excluding demo50-*)
  const adminNewUsersEl = document.getElementById('adminNewUsersList');
  if (adminNewUsersEl) {
    const filteredNewUsers = q
      ? newUsersSorted.filter(
          (u) =>
            (u.name || '').toLowerCase().includes(q) ||
            (u.email || '').toLowerCase().includes(q) ||
            (u.whatsapp || '').toLowerCase().includes(q)
        )
      : newUsersSorted;
    adminNewUsersEl.innerHTML = filteredNewUsers.length
      ? filteredNewUsers
          .map((u) => {
            const st = u.status || 'active';
            const ts = getJoinTs(u);
            const joinedDateStr = ts ? new Date(ts).toISOString().slice(0, 10) : '';
            const isToday = joinedDateStr === todayIso;
            const joinedLabel = ts ? new Date(ts).toLocaleString() : (u.joined || 'Registered Member');
            const referrer = u.addedByUserId ? users.find((x) => x.id === u.addedByUserId) : null;
            return `
            <div class="friend-dir-row" style="flex-wrap:wrap;${isToday ? 'border:2px solid #D97706;background:#FFFBEB;' : ''}">
              <div class="friend-dir-info">
                ${renderAvatarHtml(u.avatar, u.name, u.color)}
                <div class="friend-dir-meta">
                  <span class="friend-dir-name">
                    ${escapeHtml(u.name)}
                    ${isToday ? '<span style="background:#D97706;color:#fff;font-size:0.68rem;padding:2px 7px;border-radius:999px;font-weight:800;margin-left:4px;">🆕 TODAY</span>' : ''}
                    <span class="status-badge-${escapeHtml(st)}">${escapeHtml(st.toUpperCase())}</span>
                  </span>
                  <span class="muted small">
                    ${escapeHtml(u.email || u.username)}${u.whatsapp ? ` • 📱 ${escapeHtml(u.whatsapp)}` : ''} • ${escapeHtml(u.roleLevel || u.level || 'User')}
                  </span>
                  <span class="muted" style="font-size:0.74rem;">
                    🕒 Joined: <strong>${escapeHtml(joinedLabel)}</strong> • <span style="color:#1D4ED8;font-weight:700;">👁 Last Seen: ${escapeHtml(u.lastSeenAt || u.lastLoginAt ? formatLastSeenLabel(u.lastSeenAt || u.lastLoginAt) : 'Not seen yet')}</span>${referrer ? ` • Referred by: <strong>${escapeHtml(referrer.name)}</strong>` : ''} •
                    <strong style="color:var(--bb-green);">৳${Number((u.powerWallet && u.powerWallet.bdt) || 0).toLocaleString()}</strong> /
                    <strong style="color:#B45309;">⭐ ${Number((u.powerWallet && u.powerWallet.points) || 0).toLocaleString()} Pts</strong>
                  </span>
                </div>
              </div>
              <div class="admin-action-bar">
                <button class="admin-mini-btn" style="background:#E0F2FE;color:#0369A1;border-color:#7DD3FC;font-weight:700;" onclick="openAdminUserProfile('${escapeHtml(u.id)}')">👁 View Profile</button>
                <button class="admin-mini-btn" onclick="openAdminWalletBox('${escapeHtml(u.id)}')">⚡ BDT / ⭐ Pts</button>
                <button class="admin-mini-btn" style="background:#DCFCE7;color:#166534;border-color:#86EFAC;font-weight:700;" onclick="adminQuickAdjustMoney('${escapeHtml(u.id)}', '${escapeHtml(u.name || '').replace(/'/g, '&#39;')}', 'add')">+ Add TK</button>
                <button class="admin-mini-btn danger" style="font-weight:700;" onclick="adminQuickAdjustMoney('${escapeHtml(u.id)}', '${escapeHtml(u.name || '').replace(/'/g, '&#39;')}', 'deduct')">− Delete TK</button>
                <button class="admin-mini-btn" onclick="openAdminEditUser('${escapeHtml(u.id)}')">Edit</button>
                ${st !== 'active' ? `<button class="admin-mini-btn" onclick="adminSetUserStatus('${escapeHtml(u.id)}', 'active')">Activate</button>` : ''}
                ${st !== 'blocked' ? `<button class="admin-mini-btn danger" onclick="adminSetUserStatus('${escapeHtml(u.id)}', 'blocked')">Block</button>` : ''}
                <button class="admin-mini-btn danger" onclick="adminRemoveUser('${escapeHtml(u.id)}', '${escapeHtml(u.name)}')">Delete</button>
              </div>
            </div>`;
          })
          .join('')
      : '<div class="empty-state">No new users found.</div>';
  }

  // Render All Posts List (STRICTLY newest post at the very top!)
  const filteredPosts = (q
    ? posts.filter(
        (p) =>
          (p.content || '').toLowerCase().includes(q) ||
          (p.authorName || '').toLowerCase().includes(q)
      )
    : posts.slice()
  ).sort((a, b) => {
    const ta = a && a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const tb = b && b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });

  const getPostTypeBadge = (p) => {
    const media = Array.isArray(p.media) ? p.media : [];
    const txt = String(p.content || '');
    const tags = [];
    if (media.some((m) => m.category === 'video')) tags.push('🎬 REEL/VIDEO');
    if (/(youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|facebook\.com\/.*(video|watch|reel)|fb\.watch|instagram\.com\/reel|\.(mp4|webm|mov|mkv)(\?|$))/i.test(txt)) tags.push('▶️ VIDEO LINK');
    if (media.some((m) => m.category === 'image')) tags.push('🖼️ PICTURE');
    if (/https?:\/\/\S+/i.test(txt) && !tags.includes('▶️ VIDEO LINK')) tags.push('🔗 LINK/URL');
    if (!tags.length || (txt.replace(/https?:\/\/\S+/g, '').trim().length > 0 && tags.length <= 1 && !tags.includes('🎬 REEL/VIDEO'))) {
      if (!tags.includes('📝 TEXT')) tags.push('📝 TEXT');
    }
    return tags.map((t) => `<span style="display:inline-block;margin-left:5px;padding:1px 7px;border-radius:999px;background:#EFF6FF;border:1px solid #93C5FD;color:#1D4ED8;font-size:0.70rem;font-weight:800;">${t}</span>`).join('');
  };

  document.getElementById('adminPostsList').innerHTML = filteredPosts.length
    ? filteredPosts
        .map(
          (p) => `
          <div class="friend-dir-row" style="flex-wrap:wrap;gap:8px;">
            <div class="friend-dir-meta" style="flex:1;min-width:220px;">
              <span class="friend-dir-name">
                ${escapeHtml(p.authorName)}
                <span class="muted small">• ${formatTime(p.createdAt)}</span>
                ${getPostTypeBadge(p)}
                <span class="${p.approvalStatus === 'pending' ? 'status-badge-restricted' : 'status-badge-active'}" style="margin-left:6px;">
                  ${p.approvalStatus === 'pending' ? 'PENDING' : 'APPROVED ✓'}
                </span>
                ${Number(p.paidBdt || p.paidAmountBdt || 0) > 0 ? `<span class="badge-green" style="margin-left:4px;">Paid ৳${Number(p.paidBdt || p.paidAmountBdt).toFixed(2)}</span>` : ''}
              </span>
              <span class="small">${escapeHtml((p.content || '[Media Post]').slice(0, 140))}</span>
              <span class="muted small">${(p.likes || []).length} Likes • ${(p.dislikes || []).length} Dislikes • ${(p.comments || []).length} Comments • ${(p.media || []).length} Files</span>
            </div>
            <div class="admin-action-bar" style="flex-wrap:wrap;gap:6px;align-items:center;">
              ${
                Number(p.paidBdt || p.paidAmountBdt || 0) > 0
                  ? `<button type="button" class="btn btn-outline-green small" style="padding:5px 12px;font-size:0.78rem;font-weight:800;cursor:default;opacity:0.9;" disabled>✅ Paid &amp; Approved (৳${Number(p.paidBdt || p.paidAmountBdt).toFixed(2)})</button>`
                  : `<select id="adminPostPaySelect_${escapeHtml(p.id)}" class="text-input" style="width:auto;padding:4px 8px;font-size:0.78rem;" onchange="onAdminPostPaySelectChange('${escapeHtml(p.id)}')" title="Select TK payment amount">
                      <option value="10">10 TK</option>
                      <option value="1">1 TK</option>
                      <option value="3">3 TK</option>
                      <option value="5">5 TK</option>
                      <option value="6">6 TK</option>
                      <option value="15">15 TK</option>
                      <option value="18">18 TK</option>
                      <option value="20">20 TK</option>
                      <option value="30">30 TK</option>
                      <option value="50">50 TK</option>
                      <option value="manual">Manual...</option>
                    </select>
                    <input type="number" id="adminPostPayManual_${escapeHtml(p.id)}" class="text-input hidden" step="0.01" min="0" placeholder="TK" style="width:74px;padding:4px 6px;font-size:0.78rem;" />
                    <button class="btn btn-green small" style="padding:5px 10px;font-size:0.78rem;" onclick="adminPaySelectedPost('${escapeHtml(p.id)}')" title="Approve post & pay selected TK amount">💰 Pay & Approve</button>`
              }
              <button class="btn" style="background:#1D4ED8;color:#fff;padding:5px 10px;font-size:0.78rem;" onclick="openAdminWalletBox('${escapeHtml(p.authorId)}')" title="Open full BDT / Points / USD box">Manual Box</button>
              <button class="admin-mini-btn" onclick="adminEditPost('${escapeHtml(p.id)}')">Edit Post</button>
              <button class="admin-mini-btn danger" onclick="adminDeletePost('${escapeHtml(p.id)}')">Delete Post</button>
            </div>
          </div>`
        )
        .join('')
    : '<div class="empty-state">No matching posts found.</div>';
}

function onAdminPostPaySelectChange(postId) {
  const sel = document.getElementById(`adminPostPaySelect_${postId}`);
  const inp = document.getElementById(`adminPostPayManual_${postId}`);
  if (!sel || !inp) return;
  inp.classList.toggle('hidden', sel.value !== 'manual');
  if (sel.value === 'manual') inp.focus();
}

async function adminPaySelectedPost(postId) {
  if (!adminToken) return showToast('Unlock Admin Panel first.');
  const sel = document.getElementById(`adminPostPaySelect_${postId}`);
  const inp = document.getElementById(`adminPostPayManual_${postId}`);
  let amountBdt = 0;
  if (sel && sel.value === 'manual') {
    amountBdt = Number(inp ? inp.value : 0);
  } else {
    amountBdt = Number(sel ? sel.value : 10);
  }
  if (!Number.isFinite(amountBdt) || amountBdt < 0) {
    return showToast('Enter a valid TK amount.');
  }
  const res = await apiFetch(`/api/admin/posts/${encodeURIComponent(postId)}/pay`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ amountBdt }),
  });
  const json = await res.json();
  if (!res.ok) return showToast(json.error || 'Could not approve payment.');
  adminOverview = {
    ...adminOverview,
    users: json.users || adminOverview.users,
    posts: json.posts || adminOverview.posts,
    paymentLedger: json.paymentLedger || adminOverview.paymentLedger,
  };
  if (json.data) appData = json.data;
  renderAll();
  renderAdminDashboard();
  showToast(`Approved post & added +৳${Number(amountBdt).toFixed(2)} BDT to author's Top Bar! 💰`);
}

function adminReviewUser(userId) {
  const u = (adminOverview.users || []).find((x) => x.id === userId);
  if (!u) return;
  const userPosts = (adminOverview.posts || []).filter((p) => p.authorId === userId);
  document.getElementById('adminReviewTitle').textContent = `Reviewing: ${u.name} (${(u.status || 'active').toUpperCase()})`;
  document.getElementById('adminReviewContent').innerHTML = `
    <div><strong>Email:</strong> ${escapeHtml(u.email || '—')} | <strong>WhatsApp:</strong> ${escapeHtml(u.whatsapp || '—')}</div>
    <div><strong>Location:</strong> ${escapeHtml(u.location || '—')} | <strong>Joined:</strong> ${escapeHtml(u.joined || '—')}</div>
    <div><strong>Headline:</strong> ${escapeHtml(u.headline || '—')}</div>
    <div><strong>Bio:</strong> ${escapeHtml(u.bio || '—')}</div>
    <div><strong>Status:</strong> ${(u.status || 'active').toUpperCase()}${u.statusReason ? ` (${escapeHtml(u.statusReason)})` : ''}</div>
    <div style="margin-top:6px;"><strong>User Posts (${userPosts.length}):</strong> ${
      userPosts.length
        ? userPosts.map((p) => `<div style="margin-top:4px;padding:6px;background:var(--bg-canvas);border-radius:6px;">"${escapeHtml((p.content || '[Media]').slice(0, 120))}"</div>`).join('')
        : 'None'
    }</div>`;
  document.getElementById('adminReviewBox').classList.remove('hidden');
}

async function adminQuickAdjustMoney(userId, userName, action) {
  const isAdd = action === 'add';
  const raw = prompt(
    `${isAdd ? 'ADD Money (+TK)' : 'DELETE / DEDUCT Money (−TK)'} for ${userName}:\nEnter amount in BDT (e.g. 5, 10, 50):`,
    '5'
  );
  if (raw === null) return;
  const amount = Math.abs(Number(raw));
  if (!Number.isFinite(amount) || amount <= 0) {
    showToast('Please enter a valid positive TK amount.');
    return;
  }
  const delta = isAdd ? amount : -amount;
  const res = await apiFetch(`/api/admin/users/${encodeURIComponent(userId)}/wallet`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({
      mode: 'add',
      bdt: delta,
      usd: 0,
      points: 0,
      note: isAdd ? `Admin added +৳${amount} TK` : `Admin deducted −৳${amount} TK`,
    }),
  });
  const json = await res.json();
  if (!res.ok) {
    showToast(json.error || 'Could not update wallet.');
    return;
  }
  if (json.users) adminOverview.users = json.users;
  if (json.data) {
    appData = json.data;
    renderAll();
  }
  renderAdminDashboard();
  showToast(isAdd ? `✅ Added +৳${amount} TK to ${userName}` : `✅ Deducted −৳${amount} TK from ${userName}`);
}

function openAdminWalletBox(userId) {
  const u = (adminOverview.users || []).find((x) => x.id === userId);
  if (!u) return;
  const w = u.powerWallet || { bdt: 0, usd: 0, points: 0 };
  document.getElementById('adminWalletUserId').value = u.id;
  document.getElementById('adminWalletTitle').textContent = `Approve Balance & Points for ${u.name} (Current: ৳${w.bdt || 0} BDT | ⭐ ${w.points || 0} Pts)`;
  document.getElementById('adminWalletMode').value = 'add';
  document.getElementById('adminWalletBdt').value = '0';
  document.getElementById('adminWalletPoints').value = '0';
  document.getElementById('adminWalletUsd').value = '0';
  document.getElementById('adminWalletNote').value = '';
  document.getElementById('adminWalletBox').classList.remove('hidden');
}

function closeAdminWalletBox() {
  document.getElementById('adminWalletBox').classList.add('hidden');
}

function openAdminUserProfile(userId) {
  const users = (adminOverview && adminOverview.users) || [];
  const posts = (adminOverview && adminOverview.posts) || [];
  const u = users.find((x) => x.id === userId);
  const modal = document.getElementById('adminUserProfileModal');
  const body = document.getElementById('adminUserProfileBody');
  if (!u || !modal || !body) return;

  const st = u.status || 'active';
  const referrer = u.addedByUserId ? users.find((x) => x.id === u.addedByUserId) : null;
  const userPosts = posts.filter((p) => p.authorId === u.id);
  const joinedStr = u.addedAt
    ? new Date(u.addedAt).toLocaleString()
    : u.createdAt
    ? new Date(u.createdAt).toLocaleString()
    : u.joined || 'Registered Member';
  const bdt = Number((u.powerWallet && u.powerWallet.bdt) || 0);
  const pts = Number((u.powerWallet && u.powerWallet.points) || 0);
  const friendsCount = Array.isArray(u.connections) ? u.connections.length : 0;

  body.innerHTML = `
    <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding-bottom:12px;border-bottom:1.5px solid var(--line-subtle);">
      <div style="width:72px;height:72px;border-radius:50%;overflow:hidden;border:3px solid var(--bb-green);display:flex;align-items:center;justify-content:center;flex-shrink:0;">
        ${renderAvatarHtml(u.avatar, u.name, u.color)}
      </div>
      <div style="flex:1;min-width:200px;">
        <div style="font-size:1.25rem;font-weight:800;color:var(--bb-green);">
          ${escapeHtml(u.name)}
          <span class="status-badge-${escapeHtml(st)}" style="margin-left:6px;">${escapeHtml(st.toUpperCase())}</span>
        </div>
        <div class="small muted">${escapeHtml(u.username || '')} • ${escapeHtml(u.roleLevel || u.level || 'User')}</div>
        <div class="small" style="margin-top:2px;">${escapeHtml(u.headline || '')}</div>
      </div>
    </div>

    <div class="admin-responsive-grid-2" style="gap:10px;margin-top:12px;">
      <div class="policy-card border-green-red" style="gap:4px;">
        <div class="small"><strong>📧 Email:</strong> ${escapeHtml(u.email || 'Not provided')}</div>
        <div class="small"><strong>📱 Mobile / WA:</strong> ${escapeHtml(u.whatsapp || 'Not provided')}</div>
        <div class="small"><strong>📍 Location:</strong> ${escapeHtml(u.location || 'Bangladesh')}</div>
        <div class="small"><strong>🕒 Joined:</strong> ${escapeHtml(joinedStr)}</div>
        ${referrer ? `<div class="small"><strong>🔗 Referred By:</strong> ${escapeHtml(referrer.name)}</div>` : ''}
      </div>
      <div class="policy-card border-red-green" style="gap:4px;">
        <div class="small"><strong>💰 POWER Balance:</strong> <span style="color:var(--bb-green);font-weight:800;">৳${bdt.toLocaleString()} BDT</span></div>
        <div class="small"><strong>⭐ Total Points:</strong> <span style="color:#B45309;font-weight:800;">${pts.toLocaleString()} Pts</span></div>
        <div class="small"><strong>📝 Total Posts:</strong> ${userPosts.length}</div>
        <div class="small"><strong>👥 Connections:</strong> ${friendsCount}</div>
      </div>
    </div>

    ${u.bio ? `<div class="policy-card" style="margin-top:10px;background:var(--bg-canvas);"><strong class="small">Bio:</strong><div class="small">${escapeHtml(u.bio)}</div></div>` : ''}

    <div style="margin-top:12px;">
      <h4 style="color:var(--bb-green);margin-bottom:6px;">Recent Posts (${userPosts.length})</h4>
      <div style="display:flex;flex-direction:column;gap:8px;max-height:220px;overflow-y:auto;">
        ${
          userPosts.length
            ? userPosts
                .slice(0, 10)
                .map(
                  (p) => `
                <div style="padding:8px 10px;border:1px solid var(--line-subtle);border-radius:8px;background:#fff;">
                  <div class="small">${escapeHtml((p.content || '[Media Post]').slice(0, 220))}</div>
                  <div class="muted" style="font-size:0.72rem;margin-top:3px;">${new Date(p.createdAt).toLocaleString()} • ${(p.likes || []).length} Likes • ${(p.comments || []).length} Comments</div>
                </div>`
                )
                .join('')
            : '<div class="small muted">No posts published by this user yet.</div>'
        }
      </div>
    </div>

    <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;margin-top:14px;padding-top:10px;border-top:1px solid var(--line-subtle);">
      <button type="button" class="btn btn-green small" onclick="closeAdminUserProfileModal(); openAdminWalletBox('${escapeHtml(u.id)}');">⚡ BDT / ⭐ Pts</button>
      <button type="button" class="btn btn-outline-green small" onclick="closeAdminUserProfileModal(); openAdminEditUser('${escapeHtml(u.id)}');">✏ Edit User</button>
      <button type="button" class="btn btn-outline-red small" onclick="closeAdminUserProfileModal();">Close</button>
    </div>
  `;
  modal.classList.remove('hidden');
}

function closeAdminUserProfileModal() {
  const modal = document.getElementById('adminUserProfileModal');
  if (modal) modal.classList.add('hidden');
}

function openAdminEditUser(userId) {
  const u = (adminOverview.users || []).find((x) => x.id === userId);
  if (!u) return;
  document.getElementById('adminEditUserId').value = u.id;
  document.getElementById('adminEditName').value = u.name || '';
  document.getElementById('adminEditEmail').value = u.email || '';
  document.getElementById('adminEditWhatsapp').value = u.whatsapp || '';
  document.getElementById('adminEditLocation').value = u.location || '';
  document.getElementById('adminEditHeadline').value = u.headline || '';
  document.getElementById('adminEditBio').value = u.bio || '';
  document.getElementById('adminEditUserBox').classList.remove('hidden');
}

function closeAdminEditUser() {
  document.getElementById('adminEditUserBox').classList.add('hidden');
}

async function adminResolveReview(reviewId) {
  const res = await apiFetch(`/api/admin/review/${encodeURIComponent(reviewId)}/resolve`, {
    method: 'POST',
    headers: { 'x-admin-token': adminToken },
  });
  if (res.ok) {
    const json = await res.json();
    adminOverview = {
      dailyReport: json.dailyReport || adminOverview.dailyReport || null,
    users: json.users || [],
      posts: json.posts || [],
      reviewQueue: json.reviewQueue || [],
    };
    renderAdminDashboard();
    showToast('ANWAR AI review incident marked as reviewed.');
  }
}

async function adminSetUserLevel(userId, roleLevel) {
  const res = await apiFetch(`/api/admin/users/${encodeURIComponent(userId)}/level`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ roleLevel }),
  });
  const json = await res.json();
  if (res.ok) {
    appData = json.data;
    adminOverview = {
      dailyReport: json.dailyReport || adminOverview.dailyReport || null,
    users: json.users || [],
      posts: json.posts || [],
      reviewQueue: json.reviewQueue || [],
      paymentLedger: json.paymentLedger || [],
    };
    renderAdminDashboard();
    renderAll();
    await autoSyncCloudDrives();
    showToast(`User level updated to ${roleLevel}!`);
  } else {
    showToast(json.error || 'Could not update user level.');
  }
}

async function adminSetUserStatus(userId, status) {
  const res = await apiFetch(`/api/admin/users/${encodeURIComponent(userId)}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ status }),
  });
  const json = await res.json();
  if (!res.ok) {
    showToast(json.error || 'Could not update user status.');
    return;
  }
  appData = json.data;
  adminOverview = { users: json.users || [], posts: json.posts || [] };
  renderAdminDashboard();
  renderAll();
  await autoSyncCloudDrives();
  showToast(`User status updated to ${status.toUpperCase()}!`);
}

async function adminEditPost(postId) {
  const post = (adminOverview.posts || []).find((p) => p.id === postId);
  if (!post) return;
  const updated = prompt('Edit post text (Admin):', post.content || '');
  if (updated === null) return;
  const res = await apiFetch(`/api/admin/posts/${encodeURIComponent(postId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
    body: JSON.stringify({ content: updated }),
  });
  const json = await res.json();
  if (res.ok) {
    appData = json.data;
    adminOverview = { users: json.users || [], posts: json.posts || [] };
    renderAdminDashboard();
    renderAll();
    await autoSyncCloudDrives();
    showToast('Post edited by Admin & saved to Central Drive!');
  }
}

async function adminDeletePost(postId) {
  if (!confirm('Delete this post permanently from the entire system (FEED, OWN, Admin Panel & Google Drive)?')) return;
  const res = await apiFetch(`/api/admin/posts/${encodeURIComponent(postId)}`, {
    method: 'DELETE',
    headers: { 'x-admin-token': adminToken },
  });
  const json = await res.json();
  if (res.ok) {
    appData = json.data;
    adminOverview = {
      ...adminOverview,
      users: json.users || adminOverview.users || [],
      posts: json.posts || [],
    };
    renderAdminDashboard();
    renderAll();
    showToast('Post permanently deleted from the entire system! 🗑️');
  } else {
    showToast(json.error || 'Could not delete post.');
  }
}

async function adminRemoveUser(userId, userName) {
  const res = await apiFetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
    headers: { 'x-admin-token': adminToken },
  });
  const json = await res.json();
  if (!res.ok) {
    showToast(json.error || 'Could not remove user.');
    return;
  }
  appData = json.data;
  if (activeUserId === userId && appData.profile) {
    activeUserId = appData.profile.id;
    localStorage.setItem('bb_active_user_id', activeUserId);
  }
  adminOverview = { users: json.users || [], posts: json.posts || [] };
  renderAdminDashboard();
  renderAll();
  await autoSyncCloudDrives();
  logActivity(`Admin removed user ${userName}`);
  showToast(`Removed user "${userName}" from BANGLA BOOK!`);
}

async function copyWhatsAppNumber() {
  try {
    await navigator.clipboard.writeText('+8801758871568');
  } catch (_) {}
  showToast('WhatsApp number +8801758871568 copied!');
}

function openIncomePolicyModal() {
  openIncomePolicyPage();
}

function closeIncomePolicyModal() {
  const m = document.getElementById('incomePolicyModal');
  if (m) m.classList.add('hidden');
}

function saveSettingsPrefs() {
  userPrefs = {
    showDriveBadges: document.getElementById('prefShowDriveBadges').checked,
    autoSyncDrive: document.getElementById('prefAutoSyncDrive').checked,
    defaultFilter: document.getElementById('prefDefaultFilter').value,
  };
  localStorage.setItem('bb_prefs', JSON.stringify(userPrefs));
  setFeedFilter(userPrefs.defaultFilter);
  renderAll();
  showToast('Settings saved!');
}

// Account Switcher Modal
function openAccountModal() {
  const list = document.getElementById('accountUsersList');
  list.innerHTML = (appData.users || [])
    .map((u) => {
      const isCurrent = u.id === activeUserId;
      const hasDrive =
        (u.personalDrive && (u.personalDrive.connectedFolder || u.personalDrive.cloudConnected)) ||
        window.banglaBookDrive.getPersonalSlot(u.id, u.username).isConnected();
      return `
        <div class="account-user-row ${isCurrent ? 'active-user' : ''}">
          <div style="display:flex;align-items:center;gap:10px;">
            ${renderAvatarHtml(u.avatar, u.name, u.color)}
            <div>
              <strong>${escapeHtml(u.name)}</strong> <span class="muted small">${escapeHtml(u.username)}</span>
              <div class="small muted">${hasDrive ? 'Own Google Drive Connected' : 'Master Drive only'}</div>
            </div>
          </div>
          ${
            isCurrent
              ? '<span class="badge-green">Signed In</span>'
              : `<button class="btn btn-outline-green" onclick="switchUser('${escapeHtml(u.id)}')">Switch</button>`
          }
        </div>`;
    })
    .join('');
  document.getElementById('accountModal').classList.remove('hidden');
}

function closeAccountModal() {
  document.getElementById('accountModal').classList.add('hidden');
}

async function switchUser(userId) {
  activeUserId = userId;
  localStorage.setItem('bb_active_user_id', activeUserId);
  await loadInitial();
  closeAccountModal();
  showToast(`Signed in as ${appData.profile.name}`);
  logActivity(`Switched account to ${appData.profile.name}`);
}

// Profile Edit Modal
function openEditProfileModal() {
  const p = appData.profile;
  document.getElementById('editName').value = p.name || '';
  document.getElementById('editUsername').value = p.username || '';
  document.getElementById('editHeadline').value = p.headline || '';
  document.getElementById('editBio').value = p.bio || '';
  document.getElementById('editLocation').value = p.location || '';
  const wEl = document.getElementById('editWhatsapp');
  const tEl = document.getElementById('editTelegram');
  const xEl = document.getElementById('editXHandle');
  const igEl = document.getElementById('editInstagramHandle');
  const fbEl = document.getElementById('editFacebookHandle');
  const showEmailEl = document.getElementById('editShowEmail');
  const showMobileEl = document.getElementById('editShowMobile');
  const priv = p.privacy || { showEmail: false, showMobile: false };
  if (wEl) wEl.value = p.whatsapp || '';
  if (tEl) tEl.value = p.telegram || '';
  if (xEl) xEl.value = p.xHandle || '';
  if (igEl) igEl.value = p.instagramHandle || (p.socialLinks && p.socialLinks.instagram) || '';
  if (fbEl) fbEl.value = p.facebookHandle || (p.socialLinks && p.socialLinks.facebook) || '';
  if (showEmailEl) showEmailEl.checked = Boolean(priv.showEmail);
  if (showMobileEl) showMobileEl.checked = Boolean(priv.showMobile);
  document.getElementById('editAvatarFile').value = '';
  document.getElementById('editCoverFile').value = '';
  document.getElementById('editProfileModal').classList.remove('hidden');
}

function closeEditProfileModal() {
  document.getElementById('editProfileModal').classList.add('hidden');
}

// Dual Google Drive Storage Modal
function openDriveModal() {
  document.getElementById('googleClientIdInput').value = window.banglaBookDrive.clientId || '';
  document.getElementById('storageDirInput').value = appConfig ? appConfig.masterStorageDir : '';

  const p = appData.profile;
  const pd = p.personalDrive || {};
  document.getElementById('modalPersonalUserTitle').textContent = `${p.name}'s`;
  document.getElementById('modalPersonalUserName').textContent = p.name;
  document.getElementById('personalDirInput').value = pd.connectedFolder || '';

  const personalStatus = getPersonalDriveStatus();
  const modalPBadge = document.getElementById('modalPersonalStatus');
  modalPBadge.textContent = personalStatus.label;
  modalPBadge.className = personalStatus.connected ? 'badge-green' : 'badge-red';

  const det = document.getElementById('detectedDriveContainer');
  if (appConfig && appConfig.detectedDrivePaths && appConfig.detectedDrivePaths.length > 0) {
    det.innerHTML = appConfig.detectedDrivePaths
      .map(
        (pathStr) =>
          `<button type="button" class="pill" onclick="document.getElementById('storageDirInput').value='${pathStr.replace(/\\/g, '\\\\')}'">Use Detected: ${escapeHtml(pathStr)}</button>`
      )
      .join('');
  } else {
    det.innerHTML =
      '<span class="small muted">Tip: If Google Drive for Desktop is installed, enter its path (e.g. G:\\My Drive\\BANGLA BOOK\\All-Users).</span>';
  }

  document.getElementById('driveModal').classList.remove('hidden');
}

function closeDriveModal() {
  document.getElementById('driveModal').classList.add('hidden');
}

// Master Storage Actions
async function saveStorageDirectory() {
  const dir = document.getElementById('storageDirInput').value.trim();
  const statusEl = document.getElementById('storageDirStatus');
  if (!dir) {
    statusEl.textContent = 'Please enter a valid folder path.';
    return;
  }
  const res = await apiFetch('/api/config/storage-dir', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ storageDir: dir, migrateExisting: true }),
  });
  const json = await res.json();
  if (!res.ok) {
    statusEl.textContent = json.error || 'Failed to update Master storage folder.';
    return;
  }
  appConfig.masterStorageDir = json.masterStorageDir;
  appData = json.data;
  statusEl.textContent = `Master All-Users storage updated to: ${json.masterStorageDir}`;
  renderAll();
  logActivity('Master Drive folder updated');
  showToast('Master All-Users Drive folder saved!');
}

async function connectMasterGoogleDriveApi() {
  const clientId = document.getElementById('googleClientIdInput').value.trim();
  const statusEl = document.getElementById('masterDriveApiStatus');
  window.banglaBookDrive.setClientId(clientId);
  try {
    statusEl.textContent = 'Connecting Master Google Drive...';
    const info = await window.banglaBookDrive.connectMaster();
    document.getElementById('openMasterDriveLink').href = info.folderUrl;
    statusEl.textContent = 'Connected! Saving all users data as USER DATA.json inside your linked Google Drive folder.';
    renderStorageInfo();
    await syncMasterToDrive();
  } catch (err) {
    statusEl.textContent = err.message;
    showToast(err.message);
  }
}

async function syncMasterToDrive() {
  const statusEl = document.getElementById('masterDriveApiStatus');
  try {
    if (!window.banglaBookDrive.master.isConnected()) {
      throw new Error('Connect Master Google Drive (Cloud) first.');
    }
    const rawAll = await (await apiFetch('/api/raw-all-users')).json();
    await window.banglaBookDrive.master.syncJson(rawAll);
    statusEl.textContent = `All users data synced to Master Google Drive at ${new Date().toLocaleTimeString()}`;
    logActivity('Pushed ALL users to Master Google Drive');
    showToast('All users data saved to Master Google Drive!');
  } catch (err) {
    statusEl.textContent = err.message;
    showToast(err.message);
  }
}

async function pullMasterFromDrive() {
  const statusEl = document.getElementById('masterDriveApiStatus');
  try {
    if (!window.banglaBookDrive.master.isConnected()) {
      throw new Error('Connect Master Google Drive (Cloud) first.');
    }
    const driveData = await window.banglaBookDrive.master.loadJson();
    if (!driveData) {
      statusEl.textContent = 'No banglabook-all-users.json found in Master Drive yet.';
      showToast('No Master Drive data found yet — push first!');
      return;
    }
    const res = await apiFetch('/api/data', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(driveData),
    });
    if (res.ok) {
      appData = await res.json();
      renderAll();
      statusEl.textContent = `Loaded all users data from Master Google Drive at ${new Date().toLocaleTimeString()}`;
      logActivity('Loaded ALL users from Master Google Drive');
      showToast('Loaded all users data from Master Google Drive!');
    }
  } catch (err) {
    statusEl.textContent = err.message;
    showToast(err.message);
  }
}

// Per-User Own Personal Google Drive Actions
async function savePersonalDirectory() {
  const folder = document.getElementById('personalDirInput').value.trim();
  const statusEl = document.getElementById('personalDirStatus');
  if (!folder) {
    statusEl.textContent = 'Please enter a valid personal Google Drive folder path.';
    return;
  }
  const res = await apiFetch(`/api/users/${encodeURIComponent(activeUserId)}/personal-drive-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ folder }),
  });
  const json = await res.json();
  if (!res.ok) {
    statusEl.textContent = json.error || 'Could not connect personal Drive folder.';
    return;
  }
  appData = json.data;
  statusEl.textContent = `Connected ${appData.profile.name}'s own folder: ${json.connectedFolder}`;
  renderAll();
  openDriveModal();
  logActivity(`Connected ${appData.profile.name}'s Personal Drive folder`);
  showToast(`${appData.profile.name}'s Personal Drive folder connected & synced!`);
}

async function disconnectPersonalDirectory() {
  const res = await apiFetch(`/api/users/${encodeURIComponent(activeUserId)}/personal-drive-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ folder: '' }),
  });
  const json = await res.json();
  if (res.ok) {
    appData = json.data;
    document.getElementById('personalDirInput').value = '';
    document.getElementById('personalDirStatus').textContent = 'Personal Drive folder disconnected.';
    renderAll();
    openDriveModal();
    showToast('Personal Drive folder disconnected.');
  }
}

async function connectPersonalGoogleDriveApi() {
  const clientId = document.getElementById('googleClientIdInput').value.trim();
  const statusEl = document.getElementById('personalDriveApiStatus');
  window.banglaBookDrive.setClientId(clientId);
  try {
    statusEl.textContent = `Connecting ${appData.profile.name}'s own Google Drive...`;
    const info = await window.banglaBookDrive.connectPersonal(
      appData.profile.id,
      appData.profile.username
    );
    document.getElementById('openPersonalDriveLink').href = info.folderUrl;

    await apiFetch(`/api/users/${encodeURIComponent(activeUserId)}/personal-drive-cloud`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cloudConnected: true, cloudFolderUrl: info.folderUrl }),
    });

    statusEl.textContent = `Connected! ${appData.profile.name}'s own Google Drive folder is ready.`;
    renderStorageInfo();
    await syncPersonalToDrive();
  } catch (err) {
    statusEl.textContent = err.message;
    showToast(err.message);
  }
}

async function syncPersonalToDrive() {
  const statusEl = document.getElementById('personalDriveApiStatus');
  try {
    const slot = window.banglaBookDrive.getPersonalSlot(appData.profile.id, appData.profile.username);
    if (!slot.isConnected()) {
      throw new Error(`Connect ${appData.profile.name}'s own Google Drive (Cloud) first.`);
    }
    const rawPersonal = await (await apiFetch('/api/raw-personal')).json();
    await slot.syncJson(rawPersonal);
    statusEl.textContent = `Synced ${appData.profile.name}'s own data to Google Drive at ${new Date().toLocaleTimeString()}`;
    logActivity(`Pushed ${appData.profile.name}'s data to their own Google Drive`);
    showToast(`Saved ${appData.profile.name}'s data to their own Google Drive!`);
  } catch (err) {
    statusEl.textContent = err.message;
    showToast(err.message);
  }
}

function toggleBanglaTyping() {
  window.banglaTypingEnabled = !window.banglaTypingEnabled;
  localStorage.setItem('bb_bangla_typing', window.banglaTypingEnabled ? 'true' : 'false');
  updateBanglaTypingUI();
  renderAll();
  showToast(
    window.banglaTypingEnabled
      ? 'বাংলা Typing ON — type Banglish & press Space!'
      : 'English Typing ON'
  );
}

function insertBanglaPhrase(phrase) {
  const ta = document.getElementById('postContent');
  if (!ta) return;
  ta.value = ta.value ? `${ta.value} ${phrase}` : phrase;
  ta.focus();
}

function updateBanglaTypingUI() {
  const btn = document.getElementById('composerBanglaToggle');
  const bar = document.getElementById('composerBanglaBar');
  const chips = document.getElementById('composerBanglaChips');
  const postTa = document.getElementById('postContent');
  if (btn) {
    btn.classList.toggle('active', Boolean(window.banglaTypingEnabled));
    btn.textContent = window.banglaTypingEnabled ? 'বাংলা ON' : 'EN / বাংলা';
  }
  if (bar) {
    bar.classList.toggle('hidden', !window.banglaTypingEnabled);
  }
  if (chips && window.banglaTyping && !chips.innerHTML) {
    chips.innerHTML = window.banglaTyping.quickPhrases
      .map(
        (p) =>
          `<button type="button" class="bangla-chip" onclick="insertBanglaPhrase('${escapeHtml(p)}')">${escapeHtml(p)}</button>`
      )
      .join('');
  }
  if (postTa) {
    postTa.placeholder = window.banglaTypingEnabled
      ? 'বাংলায় লিখুন (যেমন: ami bangla likhte pari + Space)...'
      : "What's on your mind? Type in English or toggle বাংলা to type in Bangla...";
  }
}

// Event Listeners
document.addEventListener('DOMContentLoaded', () => {
  loadInitial();
  updateBanglaTypingUI();
  setInterval(pingPresence, 15000);

  // Real-time auto-live sync (safe interval: 5 min on Firebase Direct Drive so 30 MB JSON never freezes browser!)
  let __rtSyncBusy = false;
  let __rtLastSig = '';
  const runRealTimeAutoSync = async (forceDrive = false) => {
    if (__rtSyncBusy || document.hidden) return;
    const ae = document.activeElement;
    if (ae && (ae.tagName === 'TEXTAREA' || (ae.tagName === 'INPUT' && ae.type !== 'checkbox' && ae.type !== 'radio'))) {
      return;
    }
    __rtSyncBusy = true;
    try {
      if (IS_FIREBASE_HOST && forceDrive) {
        await loadDirectFromGoogleDrive(true);
      }
      const res = await apiFetch('/api/data');
      if (!res || !res.ok) return;
      const json = await res.json();
      const d = json && (json.data || json);
      if (!d || !Array.isArray(d.posts)) return;
      const sig = [
        d.posts.length,
        (d.posts[0] && d.posts[0].id) || '',
        Array.isArray(d.powerPosts) ? d.powerPosts.length : 0,
        Array.isArray(d.users) ? d.users.length : 0,
        Array.isArray(d.notifications) ? d.notifications.length : 0,
        d.profile && d.profile.powerWallet ? `${d.profile.powerWallet.bdt}:${d.profile.powerWallet.points}` : '',
      ].join('|');
      if (__rtLastSig && sig === __rtLastSig) return;
      __rtLastSig = sig;
      if (typeof applyData === 'function') {
        applyData(d);
      } else if (typeof state !== 'undefined') {
        state = d;
        if (typeof renderAll === 'function') renderAll();
      }
    } catch (_) {
    } finally {
      __rtSyncBusy = false;
    }
  };
  // Use lightweight 25s local check on Firebase; full Drive re-download only every 5 minutes (prevents hanging!)
  setInterval(() => runRealTimeAutoSync(false), IS_FIREBASE_HOST ? 60000 : 25000);
  if (IS_FIREBASE_HOST) {
    setInterval(() => runRealTimeAutoSync(true), 300000);
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) runRealTimeAutoSync(false);
  });

  const postTa = document.getElementById('postContent');
  if (postTa) {
    postTa.addEventListener('keydown', (e) => window.banglaTyping.handleBanglaPhoneticKeydown(e));
  }
  const editPostTa = document.getElementById('editPostContent');
  if (editPostTa) {
    editPostTa.addEventListener('keydown', (e) => window.banglaTyping.handleBanglaPhoneticKeydown(e));
  }

  const loginForm = document.getElementById('loginForm');
  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('loginErrorMsg');
      errEl.textContent = '';
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: document.getElementById('loginEmail').value,
          password: document.getElementById('loginPassword').value,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        errEl.textContent = json.error || 'Login failed.';
        return;
      }
      activeUserId = json.user.id;
      authToken = json.authToken || '';
      if (json.adminToken) {
        adminToken = json.adminToken;
        localStorage.setItem('bb_admin_token', adminToken);
      }
      isLoggedIn = true;
      localStorage.setItem('bb_active_user_id', activeUserId);
      if (authToken) localStorage.setItem('bb_auth_token', authToken);
      localStorage.setItem('bb_session_logged_in', 'true');
      appData = json.data;
      loginForm.reset();
      renderAll();
      renderPowerOfficialPosts();
      updateAuthUI();
      if (json.adminToken) {
        showToast(`Logged in as Admin (${json.user.email})! Admin Panel & POWER Form unlocked ✓`);
      } else if (json.lateLoginWarning) {
        showToast(json.lateLoginWarning);
      } else {
        showToast(`Logged in as ${json.user.name} (${json.user.email || json.user.whatsapp})!`);
      }
    });
  }

  const signupForm = document.getElementById('signupFromLoginForm');
  if (signupForm) {
    signupForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('signupErrorMsg');
      if (errEl) errEl.textContent = '';
      const res = await apiFetch('/api/users/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: document.getElementById('signupName').value,
          roleLevel: document.getElementById('signupLevel')?.value || 'User',
          whatsapp: document.getElementById('signupWhatsapp').value,
          email: document.getElementById('signupEmail').value,
          password: document.getElementById('signupPassword').value,
          refUserId: localStorage.getItem('bb_ref_user_id') || '',
        }),
      });
      const json = await res.json();
      if (res.ok) {
        activeUserId = json.user.id;
        authToken = json.authToken || '';
        isLoggedIn = true;
        localStorage.setItem('bb_active_user_id', activeUserId);
        if (authToken) localStorage.setItem('bb_auth_token', authToken);
        localStorage.setItem('bb_session_logged_in', 'true');
        appData = json.data;
        signupForm.reset();
        renderAll();
        updateAuthUI();
        await autoSyncCloudDrives();
        showToast(`Account created! Logged in as ${json.user.name}`);
      } else {
        if (errEl) errEl.textContent = json.error || 'Could not create account.';
        showToast(json.error || 'Could not create account.');
      }
    });
  }

  const redeemForm = document.getElementById('redeemPointsForm');
  if (redeemForm) {
    redeemForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pts = Number(document.getElementById('redeemPointsInput').value || 0);
      const res = await apiFetch('/api/wallet/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ points: pts }),
      });
      const json = await res.json();
      if (res.ok) {
        appData = json.data;
        renderAll();
        openPointsModal();
        await autoSyncCloudDrives();
        showToast(`Redeemed ${json.pointsConverted} Pts → +৳${json.bdtAdded.toFixed(2)} BDT added to your Top Bar!`);
      } else {
        showToast(json.error || 'Could not redeem points.');
      }
    });
  }

  const marketingForm = document.getElementById('marketingSubmitForm');
  if (marketingForm) {
    marketingForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      let note = document.getElementById('marketingNoteInput').value.trim();
      if (note && window.banglaTypingEnabled && window.banglaTyping) {
        note = window.banglaTyping.convertFullTextToBangla(note);
      }
      const res = await apiFetch('/api/marketing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: document.getElementById('marketingPlatform').value,
          link: document.getElementById('marketingLinkInput').value.trim(),
          note,
        }),
      });
      const json = await res.json();
      if (res.ok) {
        appData = json.data;
        marketingForm.reset();
        renderMarketingList();
        await autoSyncCloudDrives();
        logActivity('Submitted marketing link & note');
        showToast('Marketing link & note saved!');
      } else if (!handleAiBlockResponse(json)) {
        showToast(json.error || 'Could not submit marketing link.');
      }
    });
  }

  const messengerForm = document.getElementById('messengerSendForm');
  if (messengerForm) {
    messengerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!activeMessengerPeerId) return;
      const input = document.getElementById('messengerTextInput');
      let text = input.value.trim();
      if (!text) return;
      if (window.banglaTypingEnabled && window.banglaTyping) {
        text = window.banglaTyping.convertFullTextToBangla(text);
      }
      const res = await apiFetch(`/api/messages/${encodeURIComponent(activeMessengerPeerId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, ...(activeReplyTarget ? { replyTo: activeReplyTarget } : {}) }),
      });
      const json = await res.json();
      if (res.ok) {
        const sentEmotion = detectChatEmotion(text);
        const replyEmotion = json.botReply ? detectChatEmotion(json.botReply.text) : null;
        if ((sentEmotion && sentEmotion.celebrate) || (replyEmotion && replyEmotion.celebrate)) {
          playChatSound('celebrate');
          triggerChatCelebration((sentEmotion && sentEmotion.celebrate ? sentEmotion : replyEmotion).burst, 16);
        } else {
          playChatSound('send');
          if (json.botReply) setTimeout(() => playChatSound('receive'), 260);
        }
        input.value = '';
        const tray = document.getElementById('messengerEmojiTray');
        if (tray) tray.classList.add('hidden');
        renderMessengerMessages(json.messages || [], true);
        await autoSyncCloudDrives();
      } else if (!handleAiBlockResponse(json)) {
        showToast(json.error || 'Could not send message.');
      }
    });
  }

  const adminPaymentUrlsForm = document.getElementById('adminPaymentUrlsForm');
  if (adminPaymentUrlsForm) {
    adminPaymentUrlsForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const userId = document.getElementById('payUserSelect').value;
      const res = await apiFetch('/api/admin/payment-urls/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
        body: JSON.stringify({
          userId,
          postId: 'all',
          likes: Number(document.getElementById('payLikes').value || 0),
          comments: Number(document.getElementById('payComments').value || 0),
          shares: Number(document.getElementById('payShares')?.value || 0),
          members: Number(document.getElementById('payMembers').value || 0),
          reels: Number(document.getElementById('payReels').value || 0),
          contentPosts: Number(document.getElementById('payContent').value || 0),
          banglaContent: Number(document.getElementById('payBanglaContent')?.value || 0),
          pictures: Number(document.getElementById('payPictures').value || 0),
          affiliateCommission: Number(document.getElementById('payAffiliate')?.value || 0),
          groupMaking: Number(document.getElementById('payGroupMaking')?.value || 0),
          courseComplete: Number(document.getElementById('payCourse').value || 0),
          trainingComplete: Number(document.getElementById('payTraining').value || 0),
          teachingContent: Number(document.getElementById('payTeaching').value || 0),
          engMedContent: Number(document.getElementById('payEngMed').value || 0),
          usdBonus: Number(document.getElementById('payUsdBonus').value || 0),
          note: document.getElementById('payNote').value,
        }),
      });
      const json = await res.json();
      if (res.ok) {
        appData = json.data;
        adminOverview = {
          dailyReport: json.dailyReport || adminOverview.dailyReport || null,
    users: json.users || [],
          posts: json.posts || [],
          reviewQueue: json.reviewQueue || [],
          paymentLedger: json.paymentLedger || [],
        };
        renderAdminDashboard();
        renderAll();
        updateIncomePolicyStats();
        await autoSyncCloudDrives();
        showToast(`Approved +৳${json.totalBdt} BDT & published pending posts to user's Top Bar!`);
      } else {
        showToast(json.error || 'Could not approve payment.');
      }
    });
  }

  const adminWalletForm = document.getElementById('adminWalletForm');
  if (adminWalletForm) {
    adminWalletForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const userId = document.getElementById('adminWalletUserId').value;
      const res = await apiFetch(`/api/admin/users/${encodeURIComponent(userId)}/wallet`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
        body: JSON.stringify({
          mode: document.getElementById('adminWalletMode').value,
          bdt: Number(document.getElementById('adminWalletBdt').value || 0),
          points: Number(document.getElementById('adminWalletPoints').value || 0),
          usd: Number(document.getElementById('adminWalletUsd').value || 0),
          note: document.getElementById('adminWalletNote').value,
        }),
      });
      const json = await res.json();
      if (res.ok) {
        appData = json.data;
        adminOverview = {
          dailyReport: json.dailyReport || adminOverview.dailyReport || null,
    users: json.users || [],
          posts: json.posts || [],
          reviewQueue: json.reviewQueue || [],
        };
        closeAdminWalletBox();
        renderAdminDashboard();
        renderAll();
        updateIncomePolicyStats();
        await autoSyncCloudDrives();
        showToast('POWER BDT & USD balance approved by Admin!');
      } else {
        showToast(json.error || 'Could not approve balance.');
      }
    });
  }

  const adminLoginForm = document.getElementById('adminLoginForm');
  if (adminLoginForm) {
    adminLoginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('adminErrorMsg');
      errEl.textContent = '';
      const res = await apiFetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: document.getElementById('adminEmailInput').value,
          password: document.getElementById('adminPasswordInput').value,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        errEl.textContent = json.error || 'Invalid admin credentials.';
        return;
      }
      adminToken = json.token || json.adminToken;
      localStorage.setItem('bb_admin_token', adminToken);
      adminOverview = {
        dailyReport: json.dailyReport || adminOverview.dailyReport || null,
    users: json.users || [],
        posts: json.posts || [],
        reviewQueue: json.reviewQueue || [],
        paymentLedger: json.paymentLedger || [],
        redemptionHistory: json.redemptionHistory || [],
        botQueue: json.botQueue || [],
        botConfig: json.botConfig || { enabled: true, intervalHours: 6 },
        anwarSchedule: json.anwarSchedule || [],
        anwarSchedulerConfig: json.anwarSchedulerConfig || { enabled: true, intervalMinutes: 60, startHour: 0, endHour: 23, loopQueue: true, totalPosted: 0 },
        promoCampaigns: json.promoCampaigns || [],
        botAutoReplyEnabled: json.botAutoReplyEnabled !== false,
      };
      renderAdminDashboard();
      adminLoginForm.classList.add('hidden');
      document.getElementById('adminUsersSection').classList.remove('hidden');
      showToast('Admin Panel unlocked!');
    });
  }

  const adminEditForm = document.getElementById('adminEditUserForm');
  if (adminEditForm) {
    adminEditForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const userId = document.getElementById('adminEditUserId').value;
      const res = await apiFetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-admin-token': adminToken },
        body: JSON.stringify({
          name: document.getElementById('adminEditName').value,
          email: document.getElementById('adminEditEmail').value,
          whatsapp: document.getElementById('adminEditWhatsapp').value,
          location: document.getElementById('adminEditLocation').value,
          headline: document.getElementById('adminEditHeadline').value,
          bio: document.getElementById('adminEditBio').value,
        }),
      });
      const json = await res.json();
      if (res.ok) {
        appData = json.data;
        adminOverview = { users: json.users || [], posts: json.posts || [] };
        closeAdminEditUser();
        renderAdminDashboard();
        renderAll();
        await autoSyncCloudDrives();
        showToast('User data updated by Admin!');
      } else {
        showToast(json.error || 'Could not update user.');
      }
    });
  }

  ['uploadPhoto', 'uploadVideo', 'uploadAudio', 'uploadFile'].forEach((id) => {
    document.getElementById(id).addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length) {
        addPendingFiles(e.target.files);
        e.target.value = '';
      }
    });
  });

  document.getElementById('globalSearch').addEventListener('input', (e) => {
    searchQuery = e.target.value.trim();
    renderCommonFeed();
    renderNetworkPage();
  });

  document.getElementById('registerUserForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await apiFetch('/api/users/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: document.getElementById('regName').value,
        roleLevel: document.getElementById('regLevel')?.value || 'User',
        whatsapp: document.getElementById('regWhatsapp').value,
        email: document.getElementById('regEmail').value,
      }),
    });
    const json = await res.json();
    if (res.ok) {
      activeUserId = json.user.id;
      localStorage.setItem('bb_active_user_id', activeUserId);
      appData = json.data;
      e.target.reset();
      renderAll();
      closeAccountModal();
      await autoSyncCloudDrives();
      showToast(`Welcome to BANGLA BOOK, ${json.user.name}!`);
      logActivity(`Registered new user ${json.user.name}`);
    } else {
      showToast(json.error || 'Could not create user');
    }
  });

  // Automatically resize ANY profile picture to crisp Stamp Size (200x240 px) before upload
  async function resizeImageToStampSize(file, width = 200, height = 240) {
    return await new Promise((resolve) => {
      const img = new Image();
      const objUrl = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(objUrl);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        const scale = Math.max(width / img.width, height / img.height);
        const drawW = img.width * scale;
        const drawH = img.height * scale;
        const dx = (width - drawW) / 2;
        const dy = (height - drawH) / 2;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, dx, dy, drawW, drawH);
        canvas.toBlob(
          (blob) => {
            if (!blob) return resolve(file);
            resolve(new File([blob], `stamp-${Date.now()}.jpg`, { type: 'image/jpeg' }));
          },
          'image/jpeg',
          0.88
        );
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        resolve(file);
      };
      img.src = objUrl;
    });
  }

  document.getElementById('editProfileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData();
    form.append('name', document.getElementById('editName').value);
    form.append('username', document.getElementById('editUsername').value);
    form.append('headline', document.getElementById('editHeadline').value);
    form.append('bio', document.getElementById('editBio').value);
    form.append('location', document.getElementById('editLocation').value);
    form.append('whatsapp', document.getElementById('editWhatsapp')?.value || '');
    form.append('telegram', document.getElementById('editTelegram')?.value || '');
    form.append('xHandle', document.getElementById('editXHandle')?.value || '');
    form.append('instagramHandle', document.getElementById('editInstagramHandle')?.value || '');
    form.append('facebookHandle', document.getElementById('editFacebookHandle')?.value || '');
    form.append('showEmail', document.getElementById('editShowEmail')?.checked ? 'true' : 'false');
    form.append('showMobile', document.getElementById('editShowMobile')?.checked ? 'true' : 'false');
    const av = document.getElementById('editAvatarFile').files[0];
    const cv = document.getElementById('editCoverFile').files[0];
    if (av) form.append('avatar', await resizeImageToStampSize(av, 200, 240));
    if (cv) form.append('cover', cv);

    const res = await apiFetch('/api/profile', { method: 'PUT', body: form });
    const json = await res.json();
    if (res.ok) {
      appData = json.data;
      renderAll();
      closeEditProfileModal();
      await autoSyncCloudDrives();
      logActivity('Profile updated');
      showToast('OWN profile updated!');
    } else {
      showToast(json.error || 'Could not update profile.');
    }
  });

  // Direct quick upload for Profile Picture (auto stamp-sized) & Cover Photo on OWN Page
  async function quickUploadProfileMedia(fieldName, file) {
    if (!file) return;
    const form = new FormData();
    const finalFile = fieldName === 'avatar' ? await resizeImageToStampSize(file, 200, 240) : file;
    form.append(fieldName, finalFile);
    showToast(`Uploading ${fieldName === 'avatar' ? 'stamp-size profile picture' : 'cover photo'}...`);
    try {
      const res = await apiFetch('/api/profile', { method: 'PUT', body: form });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Upload failed');
      appData = json.data;
      renderAll();
      await autoSyncCloudDrives();
      logActivity(`Updated ${fieldName === 'avatar' ? 'profile picture' : 'cover photo'}`);
      showToast(`${fieldName === 'avatar' ? 'Stamp-size profile picture' : 'Cover photo'} saved!`);
    } catch (err) {
      showToast(err.message);
    }
  }

  const quickAvatarInput = document.getElementById('quickAvatarUpload');
  if (quickAvatarInput) {
    quickAvatarInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        quickUploadProfileMedia('avatar', e.target.files[0]);
        e.target.value = '';
      }
    });
  }

  const quickCoverInput = document.getElementById('quickCoverUpload');
  if (quickCoverInput) {
    quickCoverInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        quickUploadProfileMedia('cover', e.target.files[0]);
        e.target.value = '';
      }
    });
  }

  const editPostForm = document.getElementById('editPostForm');
  if (editPostForm) {
    editPostForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!editTargetPostId) return;
      const form = new FormData();
      form.append('content', document.getElementById('editPostContent').value);
      form.append('removedMediaIds', JSON.stringify(editRemovedMediaIds));
      const newFiles = document.getElementById('editPostNewFiles').files;
      for (const file of newFiles) form.append('files', file);

      const res = await apiFetch(`/api/posts/${encodeURIComponent(editTargetPostId)}`, {
        method: 'PUT',
        body: form,
      });
      const json = await res.json();
      if (res.ok) {
        appData = json.data;
        renderAll();
        closeEditPostModal();
        await autoSyncCloudDrives();
        logActivity('Edited post saved to Central Drive');
        showToast('Post updated & saved to Central Drive!');
      } else if (!handleAiBlockResponse(json)) {
        showToast(json.error || 'Could not update post.');
      }
    });
  }

  const socialForm = document.getElementById('socialConnectForm');
  if (socialForm) {
    socialForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const socialLinks = {
        facebook: document.getElementById('socialFacebookInput').value.trim(),
        instagram: document.getElementById('socialInstagramInput').value.trim(),
        linkedin: document.getElementById('socialLinkedInInput').value.trim(),
      };
      const form = new FormData();
      form.append('socialLinks', JSON.stringify(socialLinks));
      const res = await apiFetch('/api/profile', { method: 'PUT', body: form });
      const json = await res.json();
      if (res.ok) {
        appData = json.data;
        renderAll();
        closeSocialModal();
        await autoSyncCloudDrives();
        logActivity('Saved social account connections');
        showToast('Social accounts connected & saved!');
      } else {
        showToast(json.error || 'Could not save social links.');
      }
    });
  }

  document.getElementById('addContactForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await apiFetch('/api/network/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: document.getElementById('contactName').value,
        email: document.getElementById('contactEmail')?.value || '',
        whatsapp: document.getElementById('contactWhatsapp')?.value || '',
        role: document.getElementById('contactRole').value,
        location: document.getElementById('contactLocation').value,
      }),
    });
    const json = await res.json();
    if (res.ok) {
      appData = json.data;
      renderAll();
      closeAddContactModal();
      await autoSyncCloudDrives();
      logActivity(`Added ${json.member.name} to Network`);
      showToast(`${json.member.name} added to your Network!`);
    } else {
      showToast(json.error || 'Could not add member.');
    }
  });

  document.getElementById('importJsonInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const res = await apiFetch('/api/data', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      });
      if (!res.ok) throw new Error('Invalid backup JSON file.');
      appData = await res.json();
      renderAll();
      closeDriveModal();
      showToast('All-Users backup imported successfully!');
    } catch (err) {
      showToast(err.message);
    }
    e.target.value = '';
  });
});

// =========================================================
// PWA Installer (Desktop & Mobile App Download)
// =========================================================
let deferredPwaPrompt = null;

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPwaPrompt = e;
  const hint = document.getElementById('installAppHint');
  if (hint) hint.textContent = 'Ready to install directly as an App on your device!';
});

async function installBanglaBookApp() {
  const hint = document.getElementById('installAppHint');
  if (deferredPwaPrompt) {
    deferredPwaPrompt.prompt();
    const { outcome } = await deferredPwaPrompt.userChoice;
    deferredPwaPrompt = null;
    if (outcome === 'accepted') {
      showToast('BANGLA BOOK App installed successfully! 🎉');
      if (hint) hint.textContent = 'Installed! Check your Home Screen or Desktop.';
    }
    return;
  }
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const msg = isIos
    ? 'On iPhone/iPad: tap Share (↑) → "Add to Home Screen" to install BANGLA BOOK App.'
    : 'In Chrome/Edge: click the browser menu (⋮) → "Install app" / "Add to Home screen", or download the Desktop App (.bat) button!';
  if (hint) hint.textContent = msg;
  showToast(msg);
}

// =========================================================
// Ctrl+V / Right-Click Paste Image Support (FEED, OWN & POWER)
// =========================================================
function extractPastedImages(clipboardEvent) {
  const items = (clipboardEvent && clipboardEvent.clipboardData && clipboardEvent.clipboardData.items) || [];
  const files = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item && item.kind === 'file' && item.type && item.type.startsWith('image/')) {
      const blob = item.getAsFile();
      if (blob) {
        const ext = (item.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
        files.push(new File([blob], `pasted-image-${Date.now()}-${i}.${ext}`, { type: item.type }));
      }
    }
  }
  return files;
}

document.addEventListener('DOMContentLoaded', () => {
  const mainComposer = document.getElementById('postContent');
  if (mainComposer) {
    mainComposer.addEventListener('paste', (e) => {
      const imgs = extractPastedImages(e);
      if (imgs.length > 0) {
        e.preventDefault();
        addPendingFiles(imgs);
        showToast(`📋 ${imgs.length} picture(s) pasted & ready to post!`);
      }
    });
  }

  const powerComposer = document.getElementById('powerPostText');
  const powerFilesInput = document.getElementById('powerPostFiles');
  if (powerComposer && powerFilesInput && typeof DataTransfer !== 'undefined') {
    powerComposer.addEventListener('paste', (e) => {
      const imgs = extractPastedImages(e);
      if (imgs.length > 0) {
        e.preventDefault();
        const dt = new DataTransfer();
        for (const existing of powerFilesInput.files || []) dt.items.add(existing);
        for (const f of imgs) dt.items.add(f);
        powerFilesInput.files = dt.files;
        showToast(`📋 ${imgs.length} picture(s) pasted into POWER form!`);
      }
    });
  }
});

// Quick Facebook-style Profile Picture upload right from the FEED Main Stream
async function uploadQuickAvatarFromFeed(inputEl) {
  const file = inputEl && inputEl.files && inputEl.files[0];
  if (!file) return;
  try {
    const fd = new FormData();
    fd.append('avatar', file);
    const res = await apiFetch('/api/profile', { method: 'PUT', body: fd });
    const json = await res.json();
    if (!res.ok) {
      showToast(json.error || 'Could not update profile picture.');
    } else {
      if (json.data) appData = json.data;
      renderAll();
      showToast('Profile picture updated & resized to stamp size! 📷');
    }
  } catch (err) {
    showToast('Error uploading profile picture.');
  } finally {
    inputEl.value = '';
  }
}

// Send Photo or Video directly in Messenger Chat
async function sendMessengerMedia(inputEl) {
  const file = inputEl && inputEl.files && inputEl.files[0];
  if (!file) return;
  if (!activeMessengerPeerId) {
    inputEl.value = '';
    return showToast('Select a contact first to send a photo or video.');
  }
  const isVideo = (file.type || '').startsWith('video/');
  const isImage = (file.type || '').startsWith('image/');
  if (!isVideo && !isImage) {
    inputEl.value = '';
    return showToast('Please choose an image or video file.');
  }
  if (file.size > 2.5 * 1024 * 1024) {
    inputEl.value = '';
    return showToast('File is larger than 2.5 MB — please choose a smaller photo/video (or paste a YouTube link for large videos!).');
  }
  try {
    showToast(`Sending ${isVideo ? 'video' : 'photo'}...`);
    const reader = new FileReader();
    reader.onloadend = async () => {
      const mediaUrl = String(reader.result || '');
      const res = await apiFetch(`/api/messages/${encodeURIComponent(activeMessengerPeerId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: isVideo ? `🎬 ${file.name}` : `📷 ${file.name}`,
          mediaUrl,
          mediaKind: isVideo ? 'video' : 'image',
        }),
      });
      const json = await res.json();
      if (res.ok && json.messages) {
        renderMessengerMessages(json.messages, true);
        showToast(`${isVideo ? 'Video' : 'Photo'} sent in chat!`);
      } else {
        showToast(json.error || 'Could not send media in chat.');
      }
    };
    reader.readAsDataURL(file);
  } finally {
    inputEl.value = '';
  }
}

// =========================================================
// 1-Click Screenshot Capture from Any Tab / Window / Platform
// =========================================================
async function captureScreenshotForPost() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    return showToast('Press Win+Shift+S (or PrintScreen) to copy a screenshot, then press Ctrl+V in the post box!');
  }
  let stream = null;
  try {
    showToast('Choose any tab, window, or screen to capture...');
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { cursor: 'always' },
      audio: false,
    });
    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    await new Promise((r) => setTimeout(r, 150));

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    stream.getTracks().forEach((t) => t.stop());
    stream = null;

    canvas.toBlob((blob) => {
      if (!blob) return showToast('Could not capture screenshot.');
      const file = new File([blob], `screenshot-${Date.now()}.png`, { type: 'image/png' });
      addPendingFiles([file]);
      showToast('📸 Screenshot captured & attached! Click Publish Post.');
    }, 'image/png', 0.92);
  } catch (err) {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (err && err.name === 'NotAllowedError') {
      showToast('Screenshot cancelled. Tip: You can also press Win+Shift+S and Ctrl+V paste!');
    } else {
      showToast('Could not capture screen — press Win+Shift+S and Ctrl+V paste!');
    }
  }
}

// Also allow Ctrl+V paste anywhere inside the FEED composer card
document.addEventListener('DOMContentLoaded', () => {
  const composerCard = document.getElementById('commonComposer');
  const mainComposer = document.getElementById('postContent');
  if (composerCard) {
    composerCard.addEventListener('paste', (e) => {
      if (e.target === mainComposer) return; // already handled above
      const imgs = extractPastedImages(e);
      if (imgs.length > 0) {
        e.preventDefault();
        addPendingFiles(imgs);
        showToast(`📸 ${imgs.length} screenshot(s) pasted & attached!`);
      }
    });
  }
});
