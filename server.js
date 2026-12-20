require("dotenv").config();
const express = require("express");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const db = require("./db");
const ai = require("./ai");

const PORT = process.env.PORT || 3000;
const PROD = process.env.NODE_ENV === "production";
const DAILY_LIMIT = parseInt(process.env.DAILY_LIMIT || "50", 10);

if (!process.env.AI_API_KEY) {
  console.error("XATO: .env faylida AI_API_KEY topilmadi.");
  process.exit(1);
}
process.on("unhandledRejection", (e) => console.error("Kutilmagan xato:", e));

// Sessiya sirli soʻzi: .env da JWT_SECRET boʻlmasa, data/secret.txt da avtomatik yaratiladi
function getSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const f = path.join(__dirname, "data", "secret.txt");
  try {
    return fs.readFileSync(f, "utf8").trim();
  } catch (e) {
    const s = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(f, s);
    return s;
  }
}
const SECRET = getSecret();

const app = express();
if (PROD) app.set("trust proxy", 1);
app.use(express.json({ limit: "100kb" }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, "public")));

// Daqiqasiga eng koʻpi bilan `max` ta soʻrov (foydalanuvchi yoki IP boʻyicha)
function limiter(max) {
  const hits = new Map();
  setInterval(() => hits.clear(), 10 * 60 * 1000).unref();
  return (req, res, next) => {
    const key = req.user ? req.user.id : req.ip;
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => now - t < 60000);
    if (list.length >= max) return res.status(429).json({ error: "Juda koʻp soʻrov. Bir daqiqa kuting." });
    list.push(now);
    hits.set(key, list);
    next();
  };
}

function setCookie(res, uid) {
  const token = jwt.sign({ uid }, SECRET, { expiresIn: "30d" });
  res.cookie("token", token, { httpOnly: true, sameSite: "lax", secure: PROD, maxAge: 30 * 24 * 3600 * 1000 });
}
function auth(req, res, next) {
  try {
    const { uid } = jwt.verify(req.cookies.token || "", SECRET);
    const u = db.userById(uid);
    if (!u) throw new Error("foydalanuvchi yoʻq");
    req.user = u;
    next();
  } catch (e) {
    res.status(401).json({ error: "Kirish kerak." });
  }
}
const publicUser = (u) => ({ email: u.email, name: u.name });
function usageInfo(u) {
  const used = db.usage(u).count;
  return { used, limit: DAILY_LIMIT, remaining: Math.max(0, DAILY_LIMIT - used) };
}
const pub = (c) => ({ id: c.id, title: c.title, mode: c.mode, updatedAt: c.updatedAt, messages: c.messages });

// ---------- Akkount ----------
const authLimit = limiter(10);

app.post("/api/register", authLimit, async (req, res) => {
  const b = req.body || {};
  const email = String(b.email || "").trim().toLowerCase();
  const password = String(b.password || "");
  const name = String(b.name || "").trim().slice(0, 40) || email.split("@")[0];
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) return res.status(400).json({ error: "Email notoʻgʻri." });
  if (password.length < 8 || password.length > 100) return res.status(400).json({ error: "Parol kamida 8 ta belgidan iborat boʻlsin." });
  const hash = await bcrypt.hash(password, 10);
  if (db.userByEmail(email)) return res.status(409).json({ error: "Bu email bilan akkount bor. Kirish tugmasini bosing." });
  const u = db.createUser(email, name, hash);
  setCookie(res, u.id);
  res.json({ user: publicUser(u), usage: usageInfo(u) });
});

app.post("/api/login", authLimit, async (req, res) => {
  const b = req.body || {};
  const email = String(b.email || "").trim().toLowerCase();
  const password = String(b.password || "");
  const u = db.userByEmail(email);
  const ok = u && (await bcrypt.compare(password, u.hash));
  if (!ok) return res.status(401).json({ error: "Email yoki parol notoʻgʻri." });
  setCookie(res, u.id);
  res.json({ user: publicUser(u), usage: usageInfo(u) });
});

app.post("/api/logout", (req, res) => {
  res.clearCookie("token");
  res.json({ ok: true });
});

app.get("/api/me", auth, (req, res) => res.json({ user: publicUser(req.user), usage: usageInfo(req.user) }));

app.get("/api/modes", auth, (req, res) =>
  res.json({ modes: Object.entries(ai.MODES).map(([id, m]) => ({ id, name: m.name })) })
);

// ---------- Suhbatlar ----------
app.get("/api/chats", auth, (req, res) => res.json({ chats: db.listChats(req.user.id) }));

app.post("/api/chats", auth, (req, res) => {
  if (db.listChats(req.user.id).length >= 200) return res.status(400).json({ error: "Suhbatlar soni limitga yetdi. Eskilarini oʻchiring." });
  const mode = req.body && ai.MODES[req.body.mode] ? req.body.mode : "general";
  res.json({ chat: pub(db.createChat(req.user.id, mode)) });
});

app.get("/api/chats/:id", auth, (req, res) => {
  const c = db.getChat(req.user.id, req.params.id);
  if (!c) return res.status(404).json({ error: "Suhbat topilmadi." });
  res.json({ chat: pub(c) });
});

app.patch("/api/chats/:id", auth, (req, res) => {
  const c = db.getChat(req.user.id, req.params.id);
  if (!c) return res.status(404).json({ error: "Suhbat topilmadi." });
  const b = req.body || {};
  if (b.mode && ai.MODES[b.mode]) c.mode = b.mode;
  if (typeof b.title === "string" && b.title.trim()) c.title = b.title.trim().slice(0, 60);
  db.save();
  res.json({ chat: pub(c) });
});

app.delete("/api/chats/:id", auth, (req, res) => {
  if (!db.deleteChat(req.user.id, req.params.id)) return res.status(404).json({ error: "Suhbat topilmadi." });
  res.json({ ok: true });
});

function friendly(e) {
  if (e.status === 401 || e.status === 403) return "AI kaliti notoʻgʻri yoki ruxsat yoʻq. .env dagi AI_API_KEY ni tekshiring.";
  if (e.status === 404) return "Model topilmadi. .env dagi AI_MODEL ni tekshiring.";
  if (e.status === 429) return "AI xizmatining bepul limiti vaqtincha tugadi. Birozdan keyin urinib koʻring.";
  if (!e.status) return "AI serveriga ulanib boʻlmadi. Internetni tekshiring.";
  return "AI xatosi: " + e.message;
}

// Xabar yuborish: javob SSE orqali boʻlak-boʻlak qaytadi
app.post("/api/chats/:id/message", auth, limiter(20), async (req, res) => {
  const chat = db.getChat(req.user.id, req.params.id);
  if (!chat) return res.status(404).json({ error: "Suhbat topilmadi." });
  const content = String((req.body && req.body.content) || "").trim();
  if (!content) return res.status(400).json({ error: "Xabar boʻsh." });
  if (content.length > 4000) return res.status(400).json({ error: "Xabar juda uzun (4000 belgigacha)." });
  if (usageInfo(req.user).remaining <= 0) {
    return res.status(429).json({ error: "Bugungi limit tugadi (" + DAILY_LIMIT + " ta xabar). Ertaga qayta urinib koʻring." });
  }

  db.bump(req.user, 1);
  const first = chat.messages.length === 0;
  chat.messages.push({ role: "user", content });
  if (first) chat.title = content.replace(/\s+/g, " ").slice(0, 40);
  chat.updatedAt = Date.now();
  db.save();

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  const send = (o) => res.write("data: " + JSON.stringify(o) + "\n\n");
  const ctrl = new AbortController();
  res.on("close", () => ctrl.abort());

  let answer = "";
  let failed = null;
  try {
    await ai.stream(chat.mode, chat.messages.slice(-30), (t) => {
      answer += t;
      send({ delta: t });
    }, ctrl.signal);
  } catch (e) {
    if (!ctrl.signal.aborted) failed = e;
  }

  if (answer) {
    chat.messages.push({ role: "assistant", content: answer });
  } else {
    chat.messages.pop(); // javob boʻlmasa, foydalanuvchi xabarini qaytarib olamiz
    if (first) chat.title = "Yangi suhbat";
    db.bump(req.user, -1);
  }
  chat.updatedAt = Date.now();
  db.save();

  if (!ctrl.signal.aborted) {
    if (!answer) send({ error: failed ? friendly(failed) : "AI boʻsh javob qaytardi. Qayta urinib koʻring." });
    else send({ done: true, title: chat.title, usage: usageInfo(req.user) });
  }
  res.end();
});

app.use((err, req, res, next) => res.status(400).json({ error: "Notoʻgʻri soʻrov." }));

app.listen(PORT, () => {
  console.log("Asad AI ishga tushdi: http://localhost:" + PORT);
  console.log("Model: " + ai.MODEL + " | Kunlik limit: " + DAILY_LIMIT + (PROD ? " | production" : ""));
  ai.checkModel();
  if ((process.env.TELEGRAM_BOT_TOKEN || "").trim()) require("./bot").start(process.env.TELEGRAM_BOT_TOKEN.trim(), ai);
});