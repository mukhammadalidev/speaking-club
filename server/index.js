import express from 'express';
import http from 'http';
import crypto from 'crypto';
import { Server } from 'socket.io';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import {
  getUsers, getUserById, getUserByUsername, createUser, updateUser,
  setOnline, publicUser, getRooms, getRoomById, getRoomByInvite,
  createRoom, updateRoom, deleteRoom,
  LANGUAGES,
} from './db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.json());
app.use(express.static(join(__dirname, '..', 'public')));

// Simple in-memory session tokens (Map token -> userId). Fine for MVP.
const sessions = new Map();

function hashPassword(password) {
  return crypto.createHash('sha256').update(String(password) + '::salt').digest('hex');
}

function auth(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  const userId = sessions.get(token);
  if (!userId) return res.status(401).json({ error: 'Not authenticated' });
  req.userId = userId;
  req.token = token;
  next();
}

function newToken(userId) {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, userId);
  return token;
}

// ---- Health ----
app.get('/api/health', (_req, res) => res.json({ ok: true, time: Date.now() }));

// ---- Auth ----
app.post('/api/auth/register', (req, res) => {
  const { username, password, name, country, flag, nativeLang, langs, bio } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
  if (getUserByUsername(username)) return res.status(409).json({ error: 'Username already taken' });
  const user = createUser({
    username, passwordHash: hashPassword(password),
    name: name || username, country, flag, nativeLang, langs, bio,
  });
  const token = newToken(user.id);
  res.json({ token, user: publicUser(user) });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  const user = getUserByUsername(username);
  if (!user || user.passwordHash !== hashPassword(password)) {
    return res.status(401).json({ error: 'Invalid username or password' });
  }
  const token = newToken(user.id);
  res.json({ token, user: publicUser(user) });
});

app.get('/api/auth/me', auth, (req, res) => {
  res.json({ user: publicUser(getUserById(req.userId)) });
});

app.post('/api/auth/logout', auth, (req, res) => {
  sessions.delete(req.token);
  res.json({ ok: true });
});

// ---- Update own profile ----
app.put('/api/users/me', auth, (req, res) => {
  const { name, country, flag, nativeLang, langs, bio } = req.body || {};
  const updated = updateUser(req.userId, {
    ...(name !== undefined && { name }),
    ...(country !== undefined && { country }),
    ...(flag !== undefined && { flag }),
    ...(nativeLang !== undefined && { nativeLang }),
    ...(langs !== undefined && { langs }),
    ...(bio !== undefined && { bio }),
  });
  if (!updated) return res.status(404).json({ error: 'User not found' });
  res.json({ user: publicUser(updated) });
});

// ---- Users directory (global research) ----
app.get('/api/users', (_req, res) => {
  res.json({ users: getUsers().map(publicUser) });
});

// ---- Search / match: find people by language or country ----
app.get('/api/users/search', (req, res) => {
  const { lang, country, name } = req.query;
  let users = getUsers();
  if (lang) users = users.filter(u => u.langs?.includes(lang) || u.nativeLang === lang);
  if (country) users = users.filter(u => u.country?.toLowerCase().includes(String(country).toLowerCase()));
  if (name) users = users.filter(u => u.name?.toLowerCase().includes(String(name).toLowerCase()));
  res.json({ users: users.map(publicUser) });
});

// ---- Suggested partners: users who speak a language the requester wants,
//      and who are online (or all if offline included) ----
app.get('/api/users/suggest', auth, (req, res) => {
  const me = getUserById(req.userId);
  if (!me) return res.status(401).json({ error: 'Not found' });
  const targetLang = req.query.lang || (me.langs[0] !== me.nativeLang ? me.langs[0] : 'en');
  // Partners who speak the target language (as native or learned) but are not me.
  const partners = getUsers().filter(u =>
    u.id !== me.id &&
    (u.nativeLang === targetLang || u.langs?.includes(targetLang))
  ).map(publicUser);
  res.json({ targetLang, partners });
});

// ---- Rooms ----
app.get('/api/rooms', (_req, res) => {
  const rooms = Object.values(getRooms()).map(r => ({
    id: r.id, inviteCode: r.inviteCode, name: r.name, topic: r.topic, language: r.language,
    hostId: r.hostId, createdAt: r.createdAt, isPrivate: !!r.isPrivate,
    memberCount: r.members.length,
  }));
  res.json({ rooms });
});

// Join by invite code
app.get('/api/rooms/invite/:code', (req, res) => {
  const r = getRoomByInvite(req.params.code);
  if (!r) return res.status(404).json({ error: 'Invalid invite code' });
  res.json({ room: { id: r.id, inviteCode: r.inviteCode, name: r.name, topic: r.topic, language: r.language, isPrivate: !!r.isPrivate } });
});

app.get('/api/rooms/:id', (req, res) => {
  const r = getRoomById(req.params.id);
  if (!r) return res.status(404).json({ error: 'Room not found' });
  res.json({
    room: { ...r, memberCount: r.members.length },
  });
});

app.post('/api/rooms', auth, (req, res) => {
  const { name, topic, language, isPrivate } = req.body || {};
  if (!name) return res.status(400).json({ error: 'Room name required' });
  const room = createRoom({
    name, topic, language: language || 'en', hostId: req.userId, isPrivate,
  });
  res.json({ room });
});

// ---- WebSocket: real-time rooms, chat, presence, WebRTC signaling ----
const socketUser = new Map(); // socket.id -> userId
const socketRooms = new Map(); // socket.id -> Set of roomIds

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  const userId = token && sessions.get(token);
  if (!userId) return next(new Error('Not authenticated'));
  socket.data.userId = userId;
  next();
});

io.on('connection', (socket) => {
  const userId = socket.data.userId;
  const user = getUserById(userId);
  if (!user) return socket.disconnect();
  socketUser.set(socket.id, userId);
  setOnline(userId, true);
  io.emit('presence', { userId, online: true, user: publicUser(user) });

  // Join a room
  socket.on('room:join', ({ roomId }, cb) => {
    const room = getRoomById(roomId);
    if (!room) return cb && cb({ error: 'Room not found' });
    if (!room.members.find(m => m.userId === userId)) {
      room.members.push({ userId, joinedAt: Date.now() });
      updateRoom(roomId, { members: room.members });
    }
    socket.join(roomId);
    if (!socketRooms.has(socket.id)) socketRooms.set(socket.id, new Set());
    socketRooms.get(socket.id).add(roomId);
    io.to(roomId).emit('room:members', { roomId, members: room.members.map(m => publicUser(getUserById(m.userId))) });
    cb && cb({ ok: true, room: { id: room.id, name: room.name } });
  });

  // Leave a room
  socket.on('room:leave', ({ roomId }) => {
    leaveRoom(socket, roomId);
  });

  // Text chat message
  socket.on('chat:message', ({ roomId, text, kind }) => {
    const room = getRoomById(roomId);
    if (!room || !room.members.find(m => m.userId === userId)) return;
    const u = getUserById(userId);
    const msg = { id: 'm-' + Date.now().toString(36), userId, name: u?.name, flag: u?.flag, text: String(text).slice(0, 2000), kind: kind || 'text', at: Date.now() };
    io.to(roomId).emit('chat:message', { roomId, message: msg });
  });

  // Typing indicator
  socket.on('chat:typing', ({ roomId, isTyping }) => {
    socket.to(roomId).emit('chat:typing', { roomId, userId, name: user.name, isTyping });
  });

  // WebRTC signaling: relay offer/answer/ice between peers in a room
  socket.on('webrtc:signal', ({ roomId, to, data }) => {
    io.to(roomId).emit('webrtc:signal', { from: userId, fromName: user.name, to, data });
  });

  // Mute / mic state
  socket.on('room:media-state', ({ roomId, audio, video }) => {
    io.to(roomId).emit('room:media-state', { userId, audio, video });
  });

  socket.on('disconnect', () => {
    const uid = socketUser.get(socket.id);
    socketUser.delete(socket.id);
    const rooms = socketRooms.get(socket.id) || new Set();
    socketRooms.delete(socket.id);
    rooms.forEach(rid => {
      const room = getRoomById(rid);
      if (!room) return;
      room.members = room.members.filter(m => m.userId !== uid);
      updateRoom(rid, { members: room.members });
      io.to(rid).emit('room:members', { roomId: rid, members: room.members.map(m => publicUser(getUserById(m.userId))) });
      // Keep empty rooms around for a while so invite links stay valid.
      // Clean up rooms empty for >24h.
      const emptyMs = Date.now() - (room.lastEmptyAt || 0);
      if (room.members.length === 0) {
        if (!room.lastEmptyAt) updateRoom(rid, { lastEmptyAt: Date.now() });
        else if (emptyMs > 24 * 60 * 60 * 1000) deleteRoom(rid);
      } else {
        if (room.lastEmptyAt) updateRoom(rid, { lastEmptyAt: null });
      }
    });
    setOnline(uid, false);
    io.emit('presence', { userId: uid, online: false });
  });
});

function leaveRoom(socket, roomId) {
  const userId = socket.data.userId;
  const room = getRoomById(roomId);
  socket.leave(roomId);
  const rs = socketRooms.get(socket.id);
  if (rs) rs.delete(roomId);
  if (!room) return;
  room.members = room.members.filter(m => m.userId !== userId);
  updateRoom(roomId, { members: room.members });
  io.to(roomId).emit('room:members', { roomId, members: room.members.map(m => publicUser(getUserById(m.userId))) });
  // Keep empty rooms for a while so invite links stay valid (cleanup after 24h empty).
  if (room.members.length === 0) {
    if (!room.lastEmptyAt) updateRoom(roomId, { lastEmptyAt: Date.now() });
    else if (Date.now() - room.lastEmptyAt > 24 * 60 * 60 * 1000) deleteRoom(roomId);
  } else if (room.lastEmptyAt) {
    updateRoom(roomId, { lastEmptyAt: null });
  }
}

server.listen(PORT, () => {
  console.log(`✅ Speaking Practice server running: http://localhost:${PORT}`);
  console.log(`   Languages supported: ${Object.keys(LANGUAGES).length}`);
});
