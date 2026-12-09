// ===== TalkNest — main app (directory, auth, rooms list) =====

const LANG_NAMES = {
  en:'English',es:'Spanish',fr:'French',de:'German',it:'Italian',pt:'Portuguese',ru:'Russian',uz:'Uzbek',uk:'Ukrainian',ar:'Arabic',zh:'Chinese',ja:'Japanese',ko:'Korean',tr:'Turkish',hi:'Hindi',ur:'Urdu',kk:'Kazakh',az:'Azerbaijani',tl:'Filipino',vi:'Vietnamese'
};

const state = {
  token: localStorage.getItem('tn_token') || null,
  user: null,
  users: [],
  rooms: [],
  socket: null,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

function toast(msg, type = 'info', ms = 3200) {
  const el = document.createElement('div');
  el.className = 'toast' + (type === 'error' ? ' error' : '');
  el.textContent = msg;
  $('#toastWrap').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 300); }, ms);
}

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (state.token) headers.Authorization = 'Bearer ' + state.token;
  const res = await fetch('/api' + path, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

// ===== Auth =====
let authMode = 'login';
function renderAuth() {
  $('#authTitle').textContent = authMode === 'login' ? 'Welcome back' : 'Create account';
  $('#authSub').textContent = authMode === 'login' ? 'Sign in to start practicing.' : 'Join TalkNest and meet speakers worldwide.';
  $('#authSwitchText').textContent = authMode === 'login' ? 'New here?' : 'Already have an account?';
  $('#authSwitchLink').textContent = authMode === 'login' ? 'Create an account' : 'Sign in';
  $('#authError').classList.remove('show');

  if (authMode === 'login') {
    $('#authBody').innerHTML = `
      <div class="field"><label>Username</label><input class="input" id="auUser" autocomplete="username"></div>
      <div class="field"><label>Password</label><input class="input" id="auPass" type="password" autocomplete="current-password"></div>
      <button class="btn btn-primary" id="auSubmit" style="width:100%">Sign in</button>`;
  } else {
    $('#authBody').innerHTML = `
      <div class="field"><label>Display name</label><input class="input" id="auName"></div>
      <div class="row2">
        <div class="field"><label>Username</label><input class="input" id="auUser" autocomplete="username"></div>
        <div class="field"><label>Password</label><input class="input" id="auPass" type="password" autocomplete="new-password"></div>
      </div>
      <div class="row2">
        <div class="field"><label>Country</label><input class="input" id="auCountry" placeholder="Uzbekistan"></div>
        <div class="field"><label>Flag (emoji)</label><input class="input" id="auFlag" placeholder="🇺🇿"></div>
      </div>
      <div class="field"><label>Native language</label><select class="input" id="auNative">${Object.entries(LANG_NAMES).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></div>
      <div class="field"><label>Languages you speak / want to practice (comma separated)</label><input class="input" id="auLangs" placeholder="en, ru"></div>
      <button class="btn btn-primary" id="auSubmit" style="width:100%">Create account</button>`;
  }
  $('#auSubmit').onclick = submitAuth;
}

async function submitAuth() {
  const username = $('#auUser')?.value.trim();
  const password = $('#auPass')?.value;
  if (!username || !password) { showAuthError('Please fill username and password.'); return; }
  const btn = $('#auSubmit'); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>';
  try {
    let data;
    if (authMode === 'login') {
      data = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
    } else {
      data = await api('/auth/register', { method: 'POST', body: JSON.stringify({
        username, password, name: $('#auName')?.value.trim() || username,
        country: $('#auCountry')?.value.trim(), flag: $('#auFlag')?.value.trim() || '🌍',
        nativeLang: $('#auNative')?.value || 'en',
        langs: ($('#auLangs')?.value || '').split(',').map(s => s.trim()).filter(Boolean),
      })});
    }
    state.token = data.token; localStorage.setItem('tn_token', data.token);
    state.user = data.user;
    $('#authModal').classList.remove('open');
    afterLogin();
    toast('Welcome, ' + (data.user.name || data.user.username) + '! 🎉');
  } catch (e) { showAuthError(e.message); }
  btn.disabled = false; btn.textContent = authMode === 'login' ? 'Sign in' : 'Create account';
}
function showAuthError(msg) { const el = $('#authError'); el.textContent = msg; el.classList.add('show'); }

function logout() {
  if (state.socket) state.socket.disconnect();
  api('/auth/logout', { method: 'POST' }).catch(()=>{});
  state.token = null; state.user = null; localStorage.removeItem('tn_token');
  renderNav();
}

// ===== Nav =====
function renderNav() {
  const u = state.user;
  if (u) {
    $('#navUser').innerHTML = `<span class="user-chip"><span class="avatar">${u.flag || '🙂'}</span><span style="font-size:13px;font-weight:600">${escapeHtml(u.name || u.username)}</span><button class="btn btn-ghost btn-sm" id="logoutBtn" title="Sign out">⏻</button></span>`;
    $('#navAuthBtn').classList.add('hidden');
    $('#logoutBtn').onclick = logout;
  } else {
    $('#navUser').innerHTML = '';
    $('#navAuthBtn').classList.remove('hidden');
    $('#navAuthBtn').textContent = 'Sign in';
    $('#navAuthBtn').onclick = () => { authMode = 'login'; renderAuth(); $('#authModal').classList.add('open'); };
  }
}

function afterLogin() {
  renderNav();
  connectSocket();
  refreshUsers();
  refreshRooms();
  renderProfileForm();
}

// ===== Socket (realtime presence + rooms) =====
function connectSocket() {
  if (!state.token || state.socket) return;
  const socket = io({ auth: { token: state.token } });
  state.socket = socket;
  socket.on('presence', ({ userId, online }) => {
    const u = state.users.find(x => x.id === userId);
    if (u) { u.online = online; renderDirectory(); }
  });
  socket.on('connect_error', (err) => { /* silently ignore; rooms still load via REST */ });
}

// ===== Directory =====
async function refreshUsers() {
  try {
    const { users } = await api('/users');
    state.users = users;
    renderDirectory();
  } catch (e) { console.error(e); }
}

function matches(user) {
  const n = $('#searchName').value.toLowerCase().trim();
  const c = $('#searchCountry').value.toLowerCase().trim();
  const l = $('#searchLang').value;
  if (n && !(user.name || '').toLowerCase().includes(n) && !(user.username || '').toLowerCase().includes(n)) return false;
  if (c && !(user.country || '').toLowerCase().includes(c)) return false;
  if (l && user.nativeLang !== l && !(user.langs || []).includes(l)) return false;
  return true;
}

function renderDirectory() {
  const grid = $('#directoryGrid');
  const list = state.users.filter(matches);
  $('#dirCount').textContent = list.length + ' people online-ready';
  if (!list.length) {
    grid.innerHTML = `<div class="empty" style="grid-column:1/-1"><div class="big">🔍</div>No one matches. Try another language or country.</div>`;
    return;
  }
  grid.innerHTML = list.map(u => `
    <div class="card hover" data-uid="${u.id}">
      <div class="name-row">
        <div class="avatar-lg">${u.flag || '🙂'}</div>
        <div>
          <div class="name">${escapeHtml(u.name)} ${u.online ? '<span class="dot-online" title="Online"></span>' : ''}</div>
          <div class="sub">${escapeHtml(u.country)} · ${LANG_NAMES[u.nativeLang] || u.nativeLang} speaker</div>
        </div>
      </div>
      ${u.bio ? `<div class="bio">${escapeHtml(u.bio)}</div>` : ''}
      <div class="tags">${(u.langs || []).map(l => `<span class="tag ${l === u.nativeLang ? 'native' : ''}">${LANG_NAMES[l] || l}</span>`).join('')}</div>
    </div>`).join('');
  grid.querySelectorAll('.card').forEach(c => c.onclick = () => userAction(c.dataset.uid));
}

async function userAction(uid) {
  const u = state.users.find(x => x.id === uid);
  if (!u) return;
  const langs = (u.langs || []).concat(u.nativeLang).filter((v,i,a)=>a.indexOf(v)===i);
  const lang = langs[0] || 'en';
  const name = u.name || u.username;
  if (confirm(`Start a conversation with ${name} (${LANG_NAMES[lang] || lang})?\n\nYou'll be taken to a live room.`)) {
    try {
      const { room } = await api('/rooms', { method: 'POST', body: JSON.stringify({
        name: `Conversation with ${name}`, topic: 'One-on-one speaking practice', language: lang,
      })});
      openRoom(room.id);
    } catch (e) { toast(e.message, 'error'); }
  }
}

async function suggestMatch() {
  if (!state.user) { toast('Please sign in first.', 'error'); $('#navAuthBtn').click(); return; }
  try {
    const { partners, targetLang } = await api('/users/suggest');
    if (!partners.length) { toast(`No partners found for ${LANG_NAMES[targetLang] || targetLang} yet. Try another language.`); return; }
    // Pick the first online partner, else first.
    const p = partners.find(x => x.online) || partners[0];
    toast(`🎯 Suggested ${p.name} (${p.country}) — ${LANG_NAMES[targetLang] || targetLang}`);
    userAction(p.id);
  } catch (e) { toast(e.message, 'error'); }
}

// ===== Rooms list =====
async function refreshRooms() {
  try {
    const { rooms } = await api('/rooms');
    state.rooms = rooms;
    renderRooms();
  } catch (e) { console.error(e); }
}

function renderRooms() {
  const q = $('#roomSearch').value.toLowerCase().trim();
  const grid = $('#roomsGrid');
  const list = state.rooms.filter(r => !q || r.name.toLowerCase().includes(q) || (r.topic||'').toLowerCase().includes(q));
  if (!list.length) {
    grid.innerHTML = `<div class="empty" style="grid-column:1/-1"><div class="big">💬</div>No rooms yet. Create the first one!</div>`;
    return;
  }
  grid.innerHTML = list.map(r => `
    <div class="card hover" data-rid="${r.id}">
      <div class="name-row">
        <div class="avatar-lg" style="font-size:20px">💬</div>
        <div>
          <div class="name">${escapeHtml(r.name)}</div>
          <div class="sub">${LANG_NAMES[r.language] || r.language} · ${r.memberCount} ${r.memberCount === 1 ? 'person' : 'people'}</div>
        </div>
      </div>
      ${r.topic ? `<div class="bio">${escapeHtml(r.topic)}</div>` : ''}
      <div class="tags"><span class="tag">${LANG_NAMES[r.language] || r.language}</span>${r.isPrivate ? '<span class="tag">🔒 Private</span>' : ''}${r.inviteCode ? `<span class="tag" style="font-family:monospace;letter-spacing:1px">${r.inviteCode}</span>` : ''}</div>
      <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-sm" data-copy="${r.inviteCode || ''}" title="Copy invite link">📋 Invite</button>
      </div>
    </div>`).join('');
  grid.querySelectorAll('.card').forEach(c => c.onclick = (e) => {
    if (e.target.closest('[data-copy]')) return; // don't open room when clicking invite btn
    openRoom(c.dataset.rid);
  });
  grid.querySelectorAll('[data-copy]').forEach(btn => btn.onclick = (e) => {
    e.stopPropagation();
    const code = btn.dataset.copy;
    if (!code) return;
    const url = location.origin + '/room.html?room=' + encodeURIComponent(code);
    navigator.clipboard.writeText(url).then(() => {
      btn.textContent = '✅ Copied!';
      setTimeout(() => btn.textContent = '📋 Invite', 1500);
      toast('Invite link copied!');
    }).catch(() => toast('Copy failed', 'error'));
  });
}

// ===== Profile =====
function renderProfileForm() {
  const u = state.user;
  if (!u) {
    $('#profileForm').innerHTML = `<div class="empty"><div class="big">🔐</div>Sign in to edit your profile.<br><br><button class="btn btn-primary" onclick="$('#navAuthBtn').click()">Sign in</button></div>`;
    return;
  }
  $('#profileForm').innerHTML = `
    <div class="name-row"><div class="avatar-lg">${u.flag || '🙂'}</div><div><div class="name">${escapeHtml(u.name)}</div><div class="sub">@${escapeHtml(u.username)} · ${escapeHtml(u.country)}</div></div></div>
    <div class="field" style="margin-top:16px"><label>Display name</label><input class="input" id="pfName" value="${escapeAttr(u.name)}"></div>
    <div class="row2">
      <div class="field"><label>Country</label><input class="input" id="pfCountry" value="${escapeAttr(u.country)}"></div>
      <div class="field"><label>Flag</label><input class="input" id="pfFlag" value="${escapeAttr(u.flag)}"></div>
    </div>
    <div class="field"><label>Native language</label><select class="input" id="pfNative">${Object.entries(LANG_NAMES).map(([k,v])=>`<option value="${k}" ${k===u.nativeLang?'selected':''}>${v}</option>`).join('')}</select></div>
    <div class="field"><label>Languages you speak</label><input class="input" id="pfLangs" value="${escapeAttr((u.langs||[]).join(', '))}"></div>
    <div class="field"><label>Bio</label><textarea class="input" id="pfBio" rows="3">${escapeHtml(u.bio||'')}</textarea></div>
    <button class="btn btn-primary" id="pfSave" style="width:100%">Save changes</button>`;
  $('#pfSave').onclick = async () => {
    try {
      const data = await api('/users/me', { method: 'PUT', body: JSON.stringify({
        name: $('#pfName').value.trim(), country: $('#pfCountry').value.trim(),
        flag: $('#pfFlag').value.trim() || '🌍', nativeLang: $('#pfNative').value,
        langs: $('#pfLangs').value.split(',').map(s=>s.trim()).filter(Boolean), bio: $('#pfBio').value.trim(),
      })});
      state.user = data.user; renderNav(); toast('Profile saved ✓');
    } catch (e) { toast(e.message, 'error'); }
  };
}

// ===== View switching =====
function switchView(name) {
  $$('.view').forEach(v => v.classList.remove('active'));
  $('#view-' + name).classList.add('active');
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.view === name));
  if (name === 'rooms') refreshRooms();
}

function openRoom(roomId) {
  localStorage.setItem('tn_room', roomId);
  location.href = '/room.html?room=' + encodeURIComponent(roomId);
}

// ===== utils =====
function escapeHtml(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function escapeAttr(s) { return String(s ?? '').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }

// ===== Init =====
function populateLangs() {
  const opts = Object.entries(LANG_NAMES).map(([k,v]) => `<option value="${k}">${v}</option>`).join('');
  $('#searchLang').innerHTML = '<option value="">Any language</option>' + opts;
  $('#rmLang').innerHTML = opts;
}

async function init() {
  populateLangs();
  renderNav();

  $('#navAuthBtn').onclick = () => { authMode = 'login'; renderAuth(); $('#authModal').classList.add('open'); };
  $('#authSwitchLink').onclick = (e) => { e.preventDefault(); authMode = authMode === 'login' ? 'register' : 'login'; renderAuth(); };
  $('#searchBtn').onclick = renderDirectory;
  $('#clearSearchBtn').onclick = () => { $('#searchName').value = ''; $('#searchCountry').value = ''; $('#searchLang').value = ''; renderDirectory(); };
  $('#searchName').oninput = renderDirectory;
  $('#searchCountry').oninput = renderDirectory;
  $('#searchLang').onchange = renderDirectory;
  $('#matchBtn').onclick = suggestMatch;
  $('#createRoomBtn').onclick = () => { $('#roomModal').classList.add('open'); $('#rmName').value=''; $('#rmTopic').value=''; $('#rmError').classList.remove('show'); };
  $('#joinInviteBtn').onclick = () => { $('#joinInviteModal').classList.add('open'); $('#joinInviteCode').value=''; $('#joinInviteError').classList.remove('show'); };
  $('#joinInviteSubmit').onclick = async () => {
    const code = $('#joinInviteCode').value.trim().toUpperCase();
    if (!code) { showJoinInviteError('Enter an invite code'); return; }
    try {
      const { room } = await api('/rooms/invite/' + encodeURIComponent(code));
      $('#joinInviteModal').classList.remove('open');
      openRoom(room.id);
    } catch (e) { showJoinInviteError(e.message); }
  };
  function showJoinInviteError(msg) { const el = $('#joinInviteError'); el.textContent = msg; el.classList.add('show'); }
  $('#rmCreate').onclick = async () => {
    const name = $('#rmName').value.trim();
    if (!name) { $('#rmError').textContent = 'Room name required.'; $('#rmError').classList.add('show'); return; }
    try {
      const { room } = await api('/rooms', { method: 'POST', body: JSON.stringify({ name, topic: $('#rmTopic').value.trim(), language: $('#rmLang').value, isPrivate: $('#rmPrivate').value === '1' }) });
      $('#roomModal').classList.remove('open');
      openRoom(room.id);
    } catch (e) { $('#rmError').textContent = e.message; $('#rmError').classList.add('show'); }
  };
  $('#roomSearch').oninput = renderRooms;
  $('#refreshRoomsBtn').onclick = refreshRooms;
  $$('.tab').forEach(t => t.onclick = () => switchView(t.dataset.view));

  // Restore session
  if (state.token) {
    try {
      const { user } = await api('/auth/me');
      state.user = user;
      afterLogin();
    } catch { localStorage.removeItem('tn_token'); state.token = null; }
  }

  refreshUsers();
  refreshRooms();
}

init();
