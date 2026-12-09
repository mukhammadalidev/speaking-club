# Deploy TalkNest (Speaking Practice Platform)

## Quick Deploy Options

### 🚀 Render.com (easiest, free tier)
1. Push this repo to GitHub
2. Go to [render.com](https://render.com) → New → Web Service
3. Connect your repo → it auto-detects `render.yaml`
4. Click Deploy — done! (includes persistent disk for `data/`)

### ✈️ Fly.io (global, generous free allowance)
```bash
# Install flyctl
curl -L https://fly.io/install.sh | sh

# Launch (first time creates app + volume)
fly launch --dockerfile Dockerfile --name talknest --region sin

# Deploy
fly deploy
```
- Auto-creates a volume for `data/` persistence
- Global edge network (good for users worldwide)
- Free: 3 shared-CPU VMs, 160GB monthly outbound

### 🚂 Railway.app
1. Push to GitHub
2. Go to [railway.app](https://railway.app) → New Project → Deploy from GitHub
3. Auto-detects Node.js → Deploy

---

## What You Need to Know

### Data Persistence
- Uses JSON file (`data/db.json`) — works on any platform with a persistent volume
- On Render: add a **Persistent Disk** in the service settings (mount at `/app/data`)
- On Fly.io: volume is auto-created via `fly.toml` `[mounts]`
- On Railway: enable **Persistent Storage** in settings

### WebSockets Required
This app uses **Socket.IO** for real-time rooms, chat, and WebRTC signaling.
- ✅ Works on: Render, Fly.io, Railway, DigitalOcean, VPS
- ❌ **Does NOT work on Vercel** (serverless, no persistent connections)

### Environment Variables (optional)
```bash
PORT=3000          # Default: 3000
NODE_ENV=production
```

### First Deploy Checklist
- [ ] Push to GitHub
- [ ] Choose platform above
- [ ] Ensure persistent volume for `/app/data`
- [ ] Deploy
- [ ] Test: open URL → sign up → create room → invite friend

---

## Local Development
```bash
npm install
npm run dev    # runs with --watch
```

---

## Architecture
```
┌─────────────────────────────────────────────┐
│  Browser (public/index.html)                │
│  ├── app.js  — directory, auth, rooms list  │
│  └── room.js — chat, WebRTC, speech-to-text │
├─────────────────────────────────────────────┤
│  Server (server/index.js)                   │
│  ├── Express — REST API (/api/*)            │
│  ├── Socket.IO — realtime + WebRTC signaling│
│  └── db.js — JSON file storage              │
└─────────────────────────────────────────────┘
```

---

## Features
- 🌍 Global user directory (190+ countries, 20 languages)
- 🎯 Smart matchmaking by target language
- 💬 Real-time rooms with text chat
- 🎤 Voice & video (WebRTC, mesh P2P)
- 🖥️ Screen sharing
- 🗣️ Live speech-to-text practice (Web Speech API)
- 👤 Profiles with languages, country, bio
- 🔐 Auth (register/login, JWT-like tokens)

---

## Next Steps (if you want)
- Add TURN server for WebRTC behind strict NATs
- Switch to Redis/Postgres for multi-instance scaling
- Add email verification, password reset
- Admin dashboard, moderation tools
- Mobile app (React Native + same socket protocol)

---

**Recommended: Render.com** — push to GitHub, click deploy, get a live URL in ~2 minutes with persistent storage included.