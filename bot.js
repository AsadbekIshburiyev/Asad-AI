// Telegram bot (long polling, qoʻshimcha kutubxona shart emas)
const API = "https://api.telegram.org/bot";
const DAILY = parseInt(process.env.DAILY_LIMIT || "50", 10);
const allowed = (process.env.TELEGRAM_ALLOWED_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function start(token, ai) {
  const histories = new Map(); // chatId -> xabarlar
  const usage = new Map(); // chatId -> { date, count }

  async function call(method, body) {
    const r = await fetch(API + token + "/" + method, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return r.json();
  }
  async function send(chatId, text) {
    for (let i = 0; i < text.length; i += 4000) {
      await call("sendMessage", { chat_id: chatId, text: text.slice(i, i + 4000) });
    }
  }

  async function handle(msg) {
    if (!msg.chat || msg.chat.type !== "private") return;
    const chatId = msg.chat.id;
    const text = (msg.text || "").trim();
    if (!text) return;

    if (allowed.length && !allowed.includes(String(chatId))) {
      return send(chatId, "Kechirasiz, sizga ruxsat berilmagan. Sizning ID: " + chatId);
    }
    if (text === "/start") return send(chatId, "Salom! Men Asad AI. Savolingizni yozing.\n/new — yangi suhbat boshlash");
    if (text === "/new") {
      histories.delete(chatId);
      return send(chatId, "Yangi suhbat boshlandi.");
    }

    const day = new Date().toDateString();
    let u = usage.get(chatId);
    if (!u || u.date !== day) u = { date: day, count: 0 };
    if (u.count >= DAILY) return send(chatId, "Bugungi limit tugadi. Ertaga qayta urinib koʻring.");
    u.count++;
    usage.set(chatId, u);

    const h = histories.get(chatId) || [];
    h.push({ role: "user", content: text.slice(0, 4000) });
    call("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => {});
    try {
      const answer = await ai.complete("general", h.slice(-20));
      if (!answer) throw new Error("boʻsh javob");
      h.push({ role: "assistant", content: answer });
      histories.set(chatId, h.slice(-20));
      await send(chatId, answer);
    } catch (e) {
      h.pop();
      u.count--;
      console.error("Bot xatosi:", e.message);
      await send(chatId, "Kechirasiz, xatolik yuz berdi. Birozdan keyin urinib koʻring.");
    }
  }

  (async function poll() {
    let offset = 0;
    console.log("Telegram bot ishga tushdi.");
    for (;;) {
      try {
        const d = await call("getUpdates", { offset, timeout: 30, allowed_updates: ["message"] });
        if (!d.ok) {
          console.error("Telegram xatosi:", d.description);
          if (d.error_code === 401) {
            console.error("Telegram token notoʻgʻri. Bot toʻxtatildi.");
            return;
          }
          await sleep(5000);
          continue;
        }
        for (const upd of d.result) {
          offset = upd.update_id + 1;
          if (upd.message) handle(upd.message).catch((e) => console.error("Bot:", e.message));
        }
      } catch (e) {
        console.error("Telegramga ulanib boʻlmadi:", e.message);
        await sleep(5000);
      }
    }
  })();
}

module.exports = { start };