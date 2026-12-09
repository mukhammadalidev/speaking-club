import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, '..', 'data');
const DB_FILE = join(DATA_DIR, 'db.json');

// Seed data: a handful of sample users from around the world so the
// directory isn't empty on first launch.
const SEED_USERS = [
  { id: 'seed-1', name: 'Amina', country: 'Uzbekistan', flag: '🇺🇿', nativeLang: 'uz', langs: ['uz', 'ru', 'en'], bio: 'Tashkent. Learning English, happy to help with Uzbek.', online: false, isSeed: true },
  { id: 'seed-2', name: 'John', country: 'United States', flag: '🇺🇸', nativeLang: 'en', langs: ['en', 'es'], bio: 'NYC. Want to improve my Spanish.', online: false, isSeed: true },
  { id: 'seed-3', name: 'Yuki', country: 'Japan', flag: '🇯🇵', nativeLang: 'ja', langs: ['ja', 'en'], bio: 'Tokyo. Practicing English daily.', online: false, isSeed: true },
  { id: 'seed-4', name: 'Lena', country: 'Germany', flag: '🇩🇪', nativeLang: 'de', langs: ['de', 'en', 'fr'], bio: 'Berlin. Love languages and travel.', online: false, isSeed: true },
  { id: 'seed-5', name: 'Carlos', country: 'Brazil', flag: '🇧🇷', nativeLang: 'pt', langs: ['pt', 'en'], bio: 'São Paulo. Football fan, learning English.', online: false, isSeed: true },
  { id: 'seed-6', name: 'Mei', country: 'China', flag: '🇨🇳', nativeLang: 'zh', langs: ['zh', 'en'], bio: 'Shanghai. Want to practice English conversation.', online: false, isSeed: true },
  { id: 'seed-7', name: 'Omar', country: 'Egypt', flag: '🇪🇬', nativeLang: 'ar', langs: ['ar', 'en', 'fr'], bio: 'Cairo. English teacher, happy to chat.', online: false, isSeed: true },
  { id: 'seed-8', name: 'Sofia', country: 'Spain', flag: '🇪🇸', nativeLang: 'es', langs: ['es', 'en', 'it'], bio: 'Madrid. Enjoy casual conversation.', online: false, isSeed: true },
  { id: 'seed-9', name: 'Anya', country: 'Ukraine', flag: '🇺🇦', nativeLang: 'uk', langs: ['uk', 'ru', 'en'], bio: 'Kyiv. Learning English for work.', online: false, isSeed: true },
  { id: 'seed-10', name: 'Raj', country: 'India', flag: '🇮🇳', nativeLang: 'hi', langs: ['hi', 'en'], bio: 'Mumbai. Confident English speaker.', online: false, isSeed: true },
];

// Language names used across the app (also used by the Web Speech API).
export const LANGUAGES = {
  en: 'English', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian',
  pt: 'Portuguese', ru: 'Russian', uz: 'Uzbek', uk: 'Ukrainian', ar: 'Arabic',
  zh: 'Chinese', ja: 'Japanese', ko: 'Korean', tr: 'Turkish', hi: 'Hindi',
  ur: 'Urdu', kk: 'Kazakh', az: 'Azerbaijani', tl: 'Filipino', vi: 'Vietnamese',
};

function loadDB() {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  if (!existsSync(DB_FILE)) {
    const initial = { users: SEED_USERS, rooms: {} };
    writeFileSync(DB_FILE, JSON.stringify(initial, null, 2));
    return initial;
  }
  try {
    return JSON.parse(readFileSync(DB_FILE, 'utf8'));
  } catch {
    const initial = { users: SEED_USERS, rooms: {} };
    writeFileSync(DB_FILE, JSON.stringify(initial, null, 2));
    return initial;
  }
}

let db = loadDB();

export function getDB() { return db; }

export function saveDB() {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

// ---- Users ----
export function getUsers() { return db.users; }

export function getUserById(id) { return db.users.find(u => u.id === id) || null; }

export function getUserByUsername(username) {
  return db.users.find(u => u.username?.toLowerCase() === String(username).toLowerCase()) || null;
}

export function createUser(data) {
  const user = {
    id: 'u-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
    username: data.username,
    name: data.name,
    passwordHash: data.passwordHash,
    country: data.country || 'Unknown',
    flag: data.flag || '🌍',
    nativeLang: data.nativeLang || 'en',
    langs: data.langs || ['en'],
    bio: data.bio || '',
    online: false,
    joinedAt: new Date().toISOString(),
    isSeed: false,
  };
  db.users.push(user);
  saveDB();
  return user;
}

export function updateUser(id, patch) {
  const u = getUserById(id);
  if (!u) return null;
  Object.assign(u, patch);
  saveDB();
  return u;
}

export function setOnline(id, online) {
  const u = getUserById(id);
  if (!u) return;
  u.online = online;
  saveDB();
}

export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, name: u.name, username: u.username,
    country: u.country, flag: u.flag, nativeLang: u.nativeLang,
    langs: u.langs, bio: u.bio, online: u.online, isSeed: !!u.isSeed,
  };
}

// ---- Rooms ----
export function getRooms() { return db.rooms; }

export function getRoomById(id) { return db.rooms[id] || null; }

export function createRoom(data) {
  const id = 'r-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const inviteCode = makeInviteCode();
  const room = {
    id,
    inviteCode,
    name: data.name,
    topic: data.topic || 'Free conversation',
    language: data.language || 'en',
    hostId: data.hostId,
    createdAt: new Date().toISOString(),
    members: [], // { userId, joinedAt }
    isPrivate: !!data.isPrivate,
  };
  db.rooms[id] = room;
  saveDB();
  return room;
}

// 6-char uppercase code (no ambiguous chars like 0/O/1/I) for easy sharing.
const INVITE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function makeInviteCode() {
  let code = '';
  for (let i = 0; i < 6; i++) code += INVITE_CHARS[Math.floor(Math.random() * INVITE_CHARS.length)];
  // ensure uniqueness
  while (Object.values(db.rooms).some(r => r.inviteCode === code)) {
    code = '';
    for (let i = 0; i < 6; i++) code += INVITE_CHARS[Math.floor(Math.random() * INVITE_CHARS.length)];
  }
  return code;
}

export function getRoomByInvite(code) {
  return Object.values(db.rooms).find(r => r.inviteCode === String(code).toUpperCase().trim()) || null;
}

export function updateRoom(id, patch) {
  const r = db.rooms[id];
  if (!r) return null;
  Object.assign(r, patch);
  saveDB();
  return r;
}

export function deleteRoom(id) {
  delete db.rooms[id];
  saveDB();
}
