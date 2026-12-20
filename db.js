// Oddiy fayl bazasi: data/db.json (qoʻshimcha dastur oʻrnatish shart emas)
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DIR = path.join(__dirname, "data");
const FILE = path.join(DIR, "db.json");
fs.mkdirSync(DIR, { recursive: true });

let state = { users: [], chats: [] };
try {
  state = JSON.parse(fs.readFileSync(FILE, "utf8"));
  state.users = state.users || [];
  state.chats = state.chats || [];
} catch (e) {
  /* birinchi ishga tushish */
}

let timer = null;
function flush() {
  clearTimeout(timer);
  timer = null;
  const tmp = FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, FILE);
}
function save() {
  if (!timer) timer = setTimeout(flush, 300);
}
process.on("exit", () => {
  if (timer) flush();
});
process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));

const newId = () => crypto.randomBytes(8).toString("hex");
function today() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

function userByEmail(email) {
  return state.users.find((u) => u.email === email);
}
function userById(id) {
  return state.users.find((u) => u.id === id);
}
function createUser(email, name, hash) {
  const u = { id: newId(), email, name, hash, createdAt: Date.now(), usage: { date: today(), count: 0 } };
  state.users.push(u);
  save();
  return u;
}
function usage(u) {
  if (!u.usage || u.usage.date !== today()) u.usage = { date: today(), count: 0 };
  return u.usage;
}
function bump(u, n) {
  const us = usage(u);
  us.count = Math.max(0, us.count + n);
  save();
}

function listChats(uid) {
  return state.chats
    .filter((c) => c.userId === uid)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((c) => ({ id: c.id, title: c.title, mode: c.mode, updatedAt: c.updatedAt }));
}
function getChat(uid, id) {
  return state.chats.find((c) => c.id === id && c.userId === uid);
}
function createChat(uid, mode) {
  const c = { id: newId(), userId: uid, title: "Yangi suhbat", mode, createdAt: Date.now(), updatedAt: Date.now(), messages: [] };
  state.chats.push(c);
  save();
  return c;
}
function deleteChat(uid, id) {
  const i = state.chats.findIndex((c) => c.id === id && c.userId === uid);
  if (i < 0) return false;
  state.chats.splice(i, 1);
  save();
  return true;
}

module.exports = { userByEmail, userById, createUser, usage, bump, listChats, getChat, createChat, deleteChat, save };