// AI xizmati bilan aloqa (OpenAI formatidagi har qanday xizmat: Groq, OpenRouter, Gemini...)
require("dotenv").config();

const API_KEY = (process.env.AI_API_KEY || "").trim();
const BASE_URL = (process.env.AI_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/+$/, "");
const MODEL = (process.env.AI_MODEL || "openai/gpt-oss-120b").trim();
const MAX_TOKENS = 4000;

const BASE =
  "Sen Asad AI ismli shaxsiy yordamchisan. Foydalanuvchi bilan asosan oʻzbek tilida (lotin yozuvida) gaplash; " +
  "agar u boshqa tilda yozsa, oʻsha tilda javob ber. Samimiy, aniq va qisqa javob ber. " +
  "Kod soʻralsa, toʻliq ishlaydigan kodni ``` bloklarida ber va qisqa izoh yoz. Bilmagan narsangni oʻylab topma, ochiq ayt.";

const MODES = {
  general: { name: "Umumiy yordamchi", prompt: "" },
  english: {
    name: "Ingliz tili oʻqituvchisi",
    prompt: "Hozir sen ingliz tili oʻqituvchisisan. Oddiy tushuntir, xatolarni muloyim tuzat, misollar va kichik mashqlar ber.",
  },
  coder: {
    name: "Dasturchi",
    prompt: "Hozir sen tajribali dasturchisan. Toʻliq ishlaydigan kod yoz va qisqa izoh qoʻsh. Xatolarni topib, sababini tushuntir.",
  },
  translator: {
    name: "Tarjimon",
    prompt:
      "Hozir sen tarjimonsan: oʻzbek, ingliz va rus tillari orasida tarjima qilasan. Til aytilmasa, oʻzbekcha matnni inglizchaga, " +
      "boshqa tildagisini oʻzbekchaga oʻgir. Faqat tarjimani yoz.",
  },
  business: {
    name: "Biznes maslahatchi",
    prompt: "Hozir sen biznes maslahatchisan. Amaliy, aniq qadamlar bilan maslahat ber va Oʻzbekiston sharoitini hisobga ol.",
  },
};

function build(mode, messages) {
  const m = MODES[mode] || MODES.general;
  return [{ role: "system", content: BASE + (m.prompt ? " " + m.prompt : "") }, ...messages];
}

async function request(body, signal) {
  const r = await fetch(BASE_URL + "/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + API_KEY },
    body: JSON.stringify({ model: MODEL, max_tokens: MAX_TOKENS, ...body }),
    signal,
  });
  if (!r.ok) {
    const d = await r.json().catch(() => ({}));
    console.error("AI xatosi (" + r.status + "):", JSON.stringify(d));
    const e = new Error(String((d.error && (d.error.message || d.error)) || "AI xatosi"));
    e.status = r.status;
    throw e;
  }
  return r;
}

// Toʻliq javob (Telegram bot uchun)
async function complete(mode, messages) {
  const r = await request({ messages: build(mode, messages) });
  const d = await r.json();
  return (d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content) || "";
}

// Javobni boʻlak-boʻlak olish (sayt uchun)
async function stream(mode, messages, onDelta, signal) {
  const r = await request({ messages: build(mode, messages), stream: true }, signal);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      try {
        const j = JSON.parse(data);
        const t = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content;
        if (t) onDelta(t);
      } catch (e) {
        /* notoʻgʻri boʻlakni oʻtkazib yuboramiz */
      }
    }
  }
}

// Ishga tushganda model nomi mavjudligini tekshiradi
async function checkModel() {
  try {
    const r = await fetch(BASE_URL + "/models", { headers: { authorization: "Bearer " + API_KEY } });
    const d = await r.json();
    if (r.ok && Array.isArray(d.data)) {
      const ids = d.data.map((m) => m.id);
      if (!ids.includes(MODEL)) {
        console.warn("DIQQAT: '" + MODEL + "' modeli roʻyxatda yoʻq. .env dagi AI_MODEL ni shulardan biriga almashtiring:\n  " + ids.join("\n  "));
      }
    } else {
      console.warn("Modellar roʻyxatini olib boʻlmadi:", JSON.stringify(d));
    }
  } catch (e) {
    console.warn("AI serveriga ulanib boʻlmadi:", e.message);
  }
}

module.exports = { MODES, MODEL, BASE_URL, complete, stream, checkModel };