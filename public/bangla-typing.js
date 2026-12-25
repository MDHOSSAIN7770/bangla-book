// Built-in Avro-Style Phonetic Bangla Typing Helper for BANGLA BOOK
// Converts Banglish words to Unicode Bangla when Bangla mode is toggled ON (on Space/Enter)

const BANGLA_COMMON_WORDS = {
  ami: 'আমি',
  amake: 'আমাকে',
  amar: 'আমার',
  amra: 'আমরা',
  tumi: 'তুমি',
  tomar: 'তোমার',
  tomake: 'তোমাকে',
  apni: 'আপনি',
  apnar: 'আপনার',
  se: 'সে',
  tara: 'তারা',
  bangla: 'বাংলা',
  bangladesh: 'বাংলাদেশ',
  bhalo: 'ভালো',
  valo: 'ভালো',
  khub: 'খুব',
  shundor: 'সুন্দর',
  sundor: 'সুন্দর',
  oshadharon: 'অসাধারণ',
  osadharon: 'অসাধারণ',
  dhonnobad: 'ধন্যবাদ',
  dhonyobad: 'ধন্যবাদ',
  shuvokamona: 'শুভকামনা',
  shuvo: 'শুভ',
  kemon: 'কেমন',
  achen: 'আছেন',
  acho: 'আছো',
  achi: 'আছি',
  hobe: 'হবে',
  hoyeche: 'হয়েছে',
  hoise: 'হইসে',
  korbo: 'করবো',
  koro: 'করো',
  kori: 'করি',
  kore: 'করে',
  korechi: 'করেছি',
  ki: 'কি',
  keno: 'কেন',
  kothay: 'কোথায়',
  kobe: 'কবে',
  ekhon: 'এখন',
  ajke: 'আজকে',
  aj: 'আজ',
  kal: 'কাল',
  desh: 'দেশ',
  bondhu: 'বন্ধু',
  bhai: 'ভাই',
  apu: 'আপু',
  dada: 'দাদা',
  ma: 'মা',
  baba: 'বাবা',
  valobasha: 'ভালোবাসা',
  bhalobasha: 'ভালোবাসা',
  valobashi: 'ভালোবাসি',
  bhalobashi: 'ভালোবাসি',
  obhinondon: 'অভিনন্দন',
  shagotom: 'স্বাগতম',
  assalamu: 'আসসালামু',
  alaikum: 'আলাইকুম',
  walaikum: 'ওয়ালাইকুম',
  salam: 'সালাম',
  inshallah: 'ইনশাআল্লাহ',
  mashallah: 'মাশাআল্লাহ',
  alhamdulillah: 'আলহামদুলিল্লাহ',
  subhanallah: 'সুবহানাল্লাহ',
  ekta: 'একটা',
  anek: 'অনেক',
  onek: 'অনেক',
  sob: 'সব',
  shob: 'সব',
  shobai: 'সবাই',
  sobai: 'সবাই',
  post: 'পোস্ট',
  chobi: 'ছবি',
  video: 'ভিডিও',
  kotha: 'কথা',
  kaj: 'কাজ',
  darun: 'দারুণ',
  joss: 'জোস',
  thik: 'ঠিক',
  ache: 'আছে',
  nei: 'নেই',
  nai: 'নাই',
  ha: 'হ্যাঁ',
  hya: 'হ্যাঁ',
  na: 'না',
  ar: 'আর',
  ebong: 'এবং',
  kintu: 'কিন্তু',
  jodi: 'যদি',
  tahole: 'তাহলে',
  likhte: 'লিখতে',
  pari: 'পারি',
  paro: 'পারো',
  dekho: 'দেখো',
  dekhen: 'দেখেন',
  dekhlam: 'দেখলাম',
};

const VOWEL_FULL = {
  oo: 'উ',
  ou: 'ঔ',
  oi: 'ঐ',
  aa: 'আ',
  ee: 'ঈ',
  a: 'অ',
  i: 'ই',
  u: 'উ',
  e: 'এ',
  o: 'ও',
};

const VOWEL_KAR = {
  oo: 'ু',
  ou: 'ৌ',
  oi: 'ৈ',
  aa: 'া',
  ee: 'ী',
  a: 'া',
  i: 'ি',
  u: 'ু',
  e: 'ে',
  o: 'ো',
};

const CONSONANTS = {
  kh: 'খ',
  gh: 'ঘ',
  ng: 'ঙ',
  ch: 'চ',
  jh: 'ঝ',
  th: 'থ',
  dh: 'ধ',
  ph: 'ফ',
  bh: 'ভ',
  sh: 'শ',
  rh: 'ঢ়',
  k: 'ক',
  g: 'গ',
  c: 'চ',
  j: 'জ',
  t: 'ত',
  d: 'দ',
  n: 'ন',
  p: 'প',
  f: 'ফ',
  b: 'ব',
  v: 'ভ',
  m: 'ম',
  y: 'য়',
  r: 'র',
  l: 'ল',
  s: 'স',
  h: 'হ',
  z: 'য',
  w: 'ও',
};

const DIGITS_BN = {
  '0': '০',
  '1': '১',
  '2': '২',
  '3': '৩',
  '4': '৪',
  '5': '৫',
  '6': '৬',
  '7': '৭',
  '8': '৮',
  '9': '৯',
};

function transliterateWordToBangla(rawWord) {
  if (!rawWord) return rawWord;
  // Preserve leading/trailing punctuation
  const match = rawWord.match(/^([^a-zA-Z0-9]*)([a-zA-Z0-9]+)([^a-zA-Z0-9]*)$/);
  if (!match) return rawWord;

  const [, prefix, core, suffix] = match;
  const lower = core.toLowerCase();

  if (BANGLA_COMMON_WORDS[lower]) {
    return prefix + BANGLA_COMMON_WORDS[lower] + suffix;
  }

  let out = '';
  let i = 0;
  let prevWasConsonant = false;

  while (i < lower.length) {
    const ch = lower[i];
    if (DIGITS_BN[ch]) {
      out += DIGITS_BN[ch];
      prevWasConsonant = false;
      i += 1;
      continue;
    }

    const two = lower.slice(i, i + 2);
    if (VOWEL_FULL[two]) {
      out += prevWasConsonant ? VOWEL_KAR[two] : VOWEL_FULL[two];
      prevWasConsonant = false;
      i += 2;
      continue;
    }

    if (CONSONANTS[two]) {
      out += CONSONANTS[two];
      prevWasConsonant = true;
      i += 2;
      continue;
    }

    if (VOWEL_FULL[ch]) {
      if (ch === 'o' && prevWasConsonant) {
        // Inherent 'o' sound after consonant (e.g., "kor" -> কর)
        out += i === lower.length - 1 ? 'ো' : '';
      } else {
        out += prevWasConsonant ? VOWEL_KAR[ch] : VOWEL_FULL[ch];
      }
      prevWasConsonant = false;
      i += 1;
      continue;
    }

    if (CONSONANTS[ch]) {
      out += CONSONANTS[ch];
      prevWasConsonant = true;
      i += 1;
      continue;
    }

    out += core[i];
    prevWasConsonant = false;
    i += 1;
  }

  return prefix + out + suffix;
}

function handleBanglaPhoneticKeydown(e) {
  if (!window.banglaTypingEnabled) return;
  if (e.key !== ' ' && e.key !== 'Enter') return;

  const el = e.target;
  if (!el || typeof el.selectionStart !== 'number') return;

  const pos = el.selectionStart;
  const val = el.value;
  const before = val.slice(0, pos);
  const after = val.slice(pos);

  const wordMatch = before.match(/([a-zA-Z0-9.,!?]+)$/);
  if (!wordMatch) return;

  const lastWord = wordMatch[1];
  const converted = transliterateWordToBangla(lastWord);
  if (converted && converted !== lastWord) {
    const newBefore = before.slice(0, before.length - lastWord.length) + converted;
    el.value = newBefore + after;
    const newPos = newBefore.length;
    el.setSelectionRange(newPos, newPos);
  }
}

function convertFullTextToBangla(text) {
  return String(text || '')
    .split(/(\s+)/)
    .map((tok) => (/^\s+$/.test(tok) ? tok : transliterateWordToBangla(tok)))
    .join('');
}

window.banglaTypingEnabled = localStorage.getItem('bb_bangla_typing') === 'true';
window.banglaTyping = {
  transliterateWordToBangla,
  handleBanglaPhoneticKeydown,
  convertFullTextToBangla,
  quickPhrases: ['ধন্যবাদ!', 'খুব সুন্দর!', 'অসাধারণ!', 'ভালো লাগলো', 'বাংলাদেশ ❤️', 'শুভকামনা'],
};
