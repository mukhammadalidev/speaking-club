// ===== TalkNest — room page: real-time chat + WebRTC audio/video + speech practice =====

const LANG_NAMES = { en:'English',es:'Spanish',fr:'French',de:'German',it:'Italian',pt:'Portuguese',ru:'Russian',uz:'Uzbek',uk:'Ukrainian',ar:'Arabic',zh:'Chinese',ja:'Japanese',ko:'Korean',tr:'Turkish',hi:'Hindi',ur:'Urdu',kk:'Kazakh',az:'Azerbaijani',tl:'Filipino',vi:'Vietnamese' };

const roomId = new URLSearchParams(location.search).get('room') || localStorage.getItem('tn_room');
const token = localStorage.getItem('tn_token');

const $ = (s) => document.querySelector(s);

if (!token) {
  alert('Please sign in first.');
  location.href = '/';
  throw new Error('no token');
}

let socket;
let me = null;
let room = null;
let members = [];
let micStream = null;      // local audio track
let camStream = null;      // local video track
let shareStream = null;    // screen share
const peers = {};          // userId -> { pc, stream, el }
let audioEnabled = true;
let videoEnabled = false;

const RTC_CONFIG = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };

function toast(msg, type = 'info', ms = 3200) {
  const w = $('#toastWrap');
  if (!w) return;
  const el = document.createElement('div');
  el.className = 'toast' + (type === 'error' ? ' error' : '');
  el.textContent = msg; w.appendChild(el);
  setTimeout(() => el.remove(), ms);
}
function createToastWrap() {
  if (!$('#toastWrap')) {
    const d = document.createElement('div'); d.id = 'toastWrap'; d.className = 'toast-wrap'; document.body.appendChild(d);
  }
}
createToastWrap();

// ===== Load room + me =====
async function init() {
  try {
    const r = await fetch('/api/rooms/' + encodeURIComponent(roomId));
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    room = data.room;
    $('#roomName').textContent = room.name;
    $('#roomMeta').textContent = `${LANG_NAMES[room.language] || room.language} · ${room.topic || 'Free conversation'}`;
  } catch (e) {
    toast(e.message || 'Room not found', 'error');
    setTimeout(() => location.href = '/', 1200);
    return;
  }

  // populate speech languages
  const sel = $('#spLang');
  sel.innerHTML = Object.entries(LANG_NAMES).map(([k,v]) => `<option value="${k}">${v}</option>`).join('');

  socket = io({ auth: { token } });
  socket.on('connect', () => {
    socket.emit('room:join', { roomId }, (res) => {
      if (res && res.error) { toast(res.error, 'error'); return; }
    });
  });

  socket.on('room:members', ({ members: ms }) => {
    members = ms;
    renderMembers();
    syncPeers(); // create remote video tiles for new members
  });

  socket.on('chat:message', ({ message }) => addChatMessage(message));
  socket.on('chat:typing', ({ userId, isTyping, name }) => {
    if (userId === socket.id) return;
    $('#typingInd').textContent = isTyping ? `${name} is typing…` : '';
  });

  // WebRTC signaling
  socket.on('webrtc:signal', async ({ from, fromName, to, data }) => {
    if (to !== me?.id) return;
    if (data.type === 'offer') {
      const peer = ensurePeer(from, fromName);
      await peer.pc.setRemoteDescription(new RTCSessionDescription(data));
      await peer.pc.setLocalDescription(await peer.pc.createAnswer());
      socket.emit('webrtc:signal', { roomId, to: from, data: peer.pc.localDescription });
    } else if (data.type === 'answer') {
      const peer = peers[from];
      if (peer) await peer.pc.setRemoteDescription(new RTCSessionDescription(data));
    } else if (data.candidate) {
      const peer = peers[from];
      if (peer) { try { await peer.pc.addIceCandidate(new RTCIceCandidate(data.candidate)); } catch {} }
    }
  });

  socket.on('room:media-state', ({ userId, audio, video }) => {
    const p = peers[userId];
    if (p) { p.audio = audio; p.video = video; renderPeers(); }
  });

  socket.on('presence', ({ userId, online }) => {
    const m = members.find(x => x.id === userId);
    if (m) { m.online = online; renderMembers(); }
  });

  // controls
  $('#leaveBtn').onclick = leave;
  $('#chatSend').onclick = sendChat;
  $('#chatInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') sendChat();
  });
  $('#chatInput').addEventListener('input', () => {
    socket.emit('chat:typing', { roomId, isTyping: $('#chatInput').value.length > 0 });
  });
  $('#micBtn').onclick = toggleMic;
  $('#camBtn').onclick = toggleCam;
  $('#shareBtn').onclick = toggleShare;
  $('#audioTestBtn').onclick = testAudio;
  $('#spBtn').onclick = toggleSpeech;

  // load me
  try {
    const rr = await fetch('/api/auth/me', { headers: { Authorization: 'Bearer ' + token } });
    const dd = await rr.json();
    me = dd.user;
    await setupLocalTiles();
  } catch (e) {
    toast('Session expired, sign in again', 'error');
    setTimeout(() => location.href = '/', 1200);
  }
}

// ===== Members =====
function renderMembers() {
  $('#memberCount').textContent = members.length + (members.length === 1 ? ' person' : ' people');
  const body = $('#membersBody');
  if (!members.length) { body.innerHTML = '<div class="sub">Just you here. Invite someone!</div>'; return; }
  body.innerHTML = members.map(m => `
    <div style="display:flex;align-items:center;gap:8px;padding:5px 0">
      <span style="font-size:16px">${m.flag || '🙂'}</span>
      <span style="font-size:13px;font-weight:600">${escapeHtml(m.name)}${m.id === me?.id ? ' <span class="sub">(you)</span>' : ''}</span>
      ${m.online ? '<span class="dot-online" style="margin-left:auto"></span>' : '<span class="dot-offline" style="margin-left:auto"></span>'}
    </div>`).join('');
}

// ===== Peer video tiles =====
function setupLocalTiles() {
  const body = $('#peersBody');
  const selfTile = document.createElement('div');
  selfTile.className = 'peer-card self';
  selfTile.id = 'tile-self';
  selfTile.innerHTML = `
    <video id="selfVideo" autoplay playsinline muted style="background:#111"></video>
    <div class="pc-name">${escapeHtml(me.name)} <span class="sub">(you)</span></div>
    <div class="pc-meta" id="selfMeta">Camera off</div>`;
  body.appendChild(selfTile);
  renderPeers();
}

function ensurePeer(userId, name) {
  if (peers[userId]) return peers[userId];
  const pc = new RTCPeerConnection(RTC_CONFIG);
  const p = { pc, userId, name, stream: new MediaStream(), audio: true, video: false, el: null };
  peers[userId] = p;

  pc.onicecandidate = (e) => {
    if (e.candidate) socket.emit('webrtc:signal', { roomId, to: userId, data: { candidate: e.candidate } });
  };
  pc.ontrack = (e) => {
    p.stream.addTrack(e.track);
    if (!p.el) {
      p.el = document.createElement('div');
      p.el.className = 'peer-card';
      p.el.innerHTML = `<video autoplay playsinline></video><div class="pc-name">${escapeHtml(name)}</div><div class="pc-meta">Connecting…</div>`;
      $('#peersBody').appendChild(p.el);
    }
    p.el.querySelector('video').srcObject = p.stream;
  };

  // Add local tracks to the peer connection
  if (micStream) micStream.getAudioTracks().forEach(t => pc.addTrack(t, micStream));
  if (camStream) camStream.getVideoTracks().forEach(t => pc.addTrack(t, camStream));
  if (shareStream) shareStream.getVideoTracks().forEach(t => pc.addTrack(t, shareStream));
  renderPeers();
  return p;
}

function syncPeers() {
  const others = members.filter(m => m.id !== me?.id);
  others.forEach(m => {
    if (!peers[m.id]) {
      const p = ensurePeer(m.id, m.name);
      makeOffer(p);
    }
  });
}

async function makeOffer(peer) {
  try {
    const offer = await peer.pc.createOffer();
    await peer.pc.setLocalDescription(offer);
    socket.emit('webrtc:signal', { roomId, to: peer.userId, data: peer.pc.localDescription });
  } catch (e) { console.error('offer error', e); }
}

function renderPeers() {
  Object.values(peers).forEach(p => {
    if (p.el) {
      p.el.querySelector('.pc-meta').textContent = (p.audio ? '🎤' : '🔇') + (p.video ? ' 📹' : '');
    }
  });
  const selfMeta = $('#selfMeta');
  if (selfMeta) selfMeta.textContent = (audioEnabled ? '🎤 Mic on' : '🔇 Mic off') + (videoEnabled ? ' · 📹 Camera on' : ' · 📷 Camera off');
}

// ===== Media controls =====
async function toggleMic() {
  if (!micStream) {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioEnabled = true;
    // add to all existing peer connections
    Object.values(peers).forEach(p => micStream.getAudioTracks().forEach(t => p.pc.addTrack(t, micStream)));
    if (!$('#selfVideo').srcObject) { /* keep video separate */ }
    renderPeers();
  } else {
    micStream.getTracks().forEach(t => { t.enabled = !audioEnabled; });
    audioEnabled = !audioEnabled;
    if (micStream.getAudioTracks()[0]) micStream.getAudioTracks()[0].enabled = audioEnabled;
    renderPeers();
  }
  socket.emit('room:media-state', { roomId, audio: audioEnabled, video: videoEnabled });
}

async function toggleCam() {
  if (!camStream) {
    camStream = await navigator.mediaDevices.getUserMedia({ video: true });
    videoEnabled = true;
    const v = $('#selfVideo'); if (v) v.srcObject = camStream;
    Object.values(peers).forEach(p => camStream.getVideoTracks().forEach(t => p.pc.addTrack(t, camStream)));
    renderPeers();
  } else {
    camStream.getVideoTracks().forEach(t => t.enabled = !videoEnabled);
    videoEnabled = !videoEnabled;
    renderPeers();
  }
  socket.emit('room:media-state', { roomId, audio: audioEnabled, video: videoEnabled });
}

async function toggleShare() {
  if (shareStream) {
    shareStream.getTracks().forEach(t => t.stop());
    shareStream = null;
    $('#shareBtn').classList.remove('off');
    toast('Stopped sharing screen');
    return;
  }
  try {
    shareStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    $('#shareBtn').classList.add('off');
    const v = $('#selfVideo'); if (v) v.srcObject = shareStream;
    Object.values(peers).forEach(p => shareStream.getVideoTracks().forEach(t => p.pc.addTrack(t, shareStream)));
    toast('Sharing your screen 🖥️');
  } catch { toast('Screen share cancelled'); }
}

async function testAudio() {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const src = ctx.createMediaStreamSource(s);
    const analyser = ctx.createAnalyser();
    src.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    let ticks = 0;
    const timer = setInterval(() => {
      analyser.getByteFrequencyData(data);
      const level = data.reduce((a,b) => a + b, 0) / data.length;
      if (level > 5) { toast('🎤 Mic is working! I can hear you.'); clearInterval(timer); s.getTracks().forEach(t => t.stop()); }
      if (++ticks > 20) { toast('No sound detected — check mic permissions', 'error'); clearInterval(timer); s.getTracks().forEach(t => t.stop()); }
    }, 100);
  } catch { toast('Mic access denied', 'error'); }
}

// ===== Chat =====
function sendChat() {
  const input = $('#chatInput');
  const text = input.value.trim();
  if (!text) return;
  socket.emit('chat:message', { roomId, text });
  input.value = '';
  socket.emit('chat:typing', { roomId, isTyping: false });
}

function addChatMessage(m) {
  const box = $('#chatMsgs');
  const self = m.userId === me?.id;
  const el = document.createElement('div');
  el.className = 'chat-msg' + (self ? ' self' : '');
  if (m.kind === 'sys') {
    el.classList.add('sys');
    el.innerHTML = `<div class="bubble">${escapeHtml(m.text)}</div>`;
  } else {
    el.innerHTML = `
      <div class="cav">${m.flag || '🙂'}</div>
      <div class="bubble">
        <div class="who">${escapeHtml(m.name || '?')}</div>
        <div>${escapeHtml(m.text)}</div>
        <div class="t">${new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
      </div>`;
  }
  box.appendChild(el);
  box.scrollTop = box.scrollHeight;
}

// ===== Speech recognition (live speaking practice) =====
let recog = null;
let listening = false;
function toggleSpeech() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast('Your browser does not support speech recognition. Try Chrome or Edge.', 'error'); return; }
  if (listening) { recog?.stop(); listening = false; $('#spBtn').textContent = '🎤 Start speaking'; $('#spBtn').classList.remove('off'); return; }
  recog = new SR();
  recog.lang = $('#spLang').value;
  recog.continuous = true;
  recog.interimResults = true;
  const out = $('#spTranscript');
  const lang = $('#spLang').value;
  let interim = '';
  recog.onresult = (e) => {
    let fin = '', inter = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) fin += t; else inter += t;
    }
    if (fin) {
      const old = out.innerHTML;
      const clean = old.replace(/<[^>]*>/g, '').replace(/^\(.*?\)$/, '').trim();
      out.innerHTML = (clean ? clean + '\n' : '') + `<span class="lang">${LANG_NAMES[lang] || lang}:</span> ${escapeHtml(fin)}`;
      out.scrollTop = out.scrollHeight;
      // Share recognized text into chat as a "speech" message so partners can read it
      if (fin.trim() && members.length > 1) socket.emit('chat:message', { roomId, text: '🗣️ ' + fin.trim(), kind: 'speech' });
    }
  };
  recog.onstart = () => { listening = true; $('#spBtn').textContent = '⏹ Stop'; $('#spBtn').classList.add('off'); };
  recog.onend = () => { listening = false; $('#spBtn').textContent = '🎤 Start speaking'; $('#spBtn').classList.remove('off'); };
  recog.onerror = (e) => { toast('Speech error: ' + e.error, 'error'); };
  recog.start();
}

// ===== Leave =====
function leave() {
  if (socket) { socket.emit('room:leave', { roomId }); socket.disconnect(); }
  if (micStream) micStream.getTracks().forEach(t => t.stop());
  if (camStream) camStream.getTracks().forEach(t => t.stop());
  if (shareStream) shareStream.getTracks().forEach(t => t.stop());
  localStorage.removeItem('tn_room');
  location.href = '/';
}

function escapeHtml(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

window.addEventListener('beforeunload', () => {
  if (socket) socket.emit('room:leave', { roomId });
});

init();
