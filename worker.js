/**
 * Resume Telegram bot – runs free on Cloudflare Workers.
 *
 * Flow:  Telegram message  ->  this Worker  ->  edits resume.json in GitHub
 *        ->  GitHub Action rebuilds the website + resume.pdf (about 1–2 minutes)
 *
 * Settings (Cloudflare → Worker → Settings → Variables and Secrets):
 *   TELEGRAM_TOKEN    secret  – from @BotFather
 *   GITHUB_TOKEN      secret  – fine-grained token, "Contents: Read and write" on the resume repo only
 *   WEBHOOK_SECRET    secret  – any long random password you make up (letters/numbers only)
 *   ALLOWED_USER_IDS  text    – Telegram user IDs allowed to edit, comma separated, e.g. 123456789,987654321
 *   REPO              text    – e.g. featte/wiferesume
 *   BRANCH            text    – optional, default "main"
 *   SITE_URL          text    – e.g. https://featte.github.io/wiferesume/
 */

// ---------------------------------------------------------------------------
// Sections the bot understands
// ---------------------------------------------------------------------------
const SECTIONS = {
  job: {
    key: "experience", label: "Experience", aliases: ["job", "jobs", "exp", "experience", "work"],
    fields: { Company: "company", Title: "title", Dates: "dates" }, points: "points",
    required: ["company", "title"],
    summary: x => `${x.title} — ${x.company} (${x.dates || "no dates"})`,
  },
  edu: {
    key: "education", label: "Education", aliases: ["edu", "education", "study", "school"],
    fields: { School: "school", Course: "course", Dates: "dates", Details: "details" },
    required: ["school"],
    summary: x => `${x.school} — ${x.course || ""} (${x.dates || "no dates"})`,
  },
  lead: {
    key: "leadership", label: "Leadership / Co-curricular", aliases: ["lead", "leadership", "cocu", "activity", "activities"],
    fields: { Role: "role", Dates: "dates", Details: "details" },
    required: ["role"],
    summary: x => `${x.role} (${x.dates || "no dates"})`,
  },
  ref: {
    key: "referees", label: "Referees", aliases: ["ref", "refs", "referee", "referees", "reference"],
    fields: { Name: "name", Title: "title", Company: "company", Email: "email", Phone: "phone" },
    required: ["name"],
    summary: x => `${x.name} — ${x.title || ""}`,
  },
  skill: { key: "skills", label: "Skills", aliases: ["skill", "skills"], simple: true },
  lang: { key: "languages", label: "Languages", aliases: ["lang", "langs", "language", "languages"], simple: true },
};
const BASIC_FIELDS = ["name", "tagline", "address", "phone", "email"];

function findSection(word) {
  const w = (word || "").toLowerCase();
  return Object.values(SECTIONS).find(s => s.aliases.includes(w));
}

const esc = s => String(s ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const pre = s => `<pre>${esc(s)}</pre>`;

// Turn an item into the fill-in text the user can copy, change and send back
function toTemplate(sec, item = {}) {
  const lines = Object.entries(sec.fields).map(([label, f]) => `${label}: ${item[f] ?? ""}`);
  if (sec.points) {
    const pts = item[sec.points] || [];
    lines.push(...(pts.length ? pts.map(p => `- ${p}`) : ["- first point", "- second point"]));
  }
  return lines.join("\n");
}

// Read "Key: value" lines and "- bullet" lines back into an item
function parseTemplate(sec, body, base = {}) {
  const item = JSON.parse(JSON.stringify(base));
  const labels = Object.fromEntries(Object.entries(sec.fields).map(([l, f]) => [l.toLowerCase(), f]));
  const points = [];
  let last = null; // where a wrapped line should be glued on
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const bullet = line.match(/^[-•*–]\s*(.*)$/);
    const kv = line.match(/^([A-Za-z ]+?)\s*:\s*(.*)$/);
    if (bullet && sec.points) {
      points.push(bullet[1].trim());
      last = { points: true };
    } else if (kv && labels[kv[1].toLowerCase()]) {
      const f = labels[kv[1].toLowerCase()];
      item[f] = kv[2].trim();
      last = { field: f };
    } else if (last?.points) {
      points[points.length - 1] += " " + line;
    } else if (last?.field) {
      item[last.field] = (item[last.field] + " " + line).trim();
    }
  }
  if (sec.points && points.length) item[sec.points] = points;
  if (sec.points && !item[sec.points]) item[sec.points] = [];
  for (const f of Object.values(sec.fields)) if (item[f] === undefined) item[f] = "";
  const missing = sec.required.filter(f => !item[f]);
  return { item, missing };
}

function overview(r) {
  const out = [];
  out.push(`<b>${esc(r.name)}</b>\n${esc(r.tagline)}\n📍 ${esc(r.address)}\n📞 ${esc(r.phone)}\n✉️ ${esc(r.email)}`);
  for (const [code, sec] of Object.entries(SECTIONS)) {
    const arr = r[sec.key] || [];
    const lines = arr.map((x, i) => `${i + 1}. ${esc(sec.simple ? x : sec.summary(x))}`);
    out.push(`<b>${sec.label}</b>  (use: <code>${code}</code>)\n${lines.join("\n") || "(empty)"}`);
  }
  return out.join("\n\n");
}

const HELP = `<b>Resume bot – how to use</b>

<b>See</b>
/show – everything, with numbers
<code>/show job 2</code> – full details of job no. 2

<b>Change basic info</b>
<code>/set phone +6011 1234 5678</code>
(also: name, tagline, address, email)

<b>Add</b>
<code>/add job</code> – I send a form, you fill it in
<code>/add skill Leadership</code>

<b>Edit</b>
<code>/edit job 2</code> – I send job 2 back, you change it and send
<code>/edit skill 3 New skill text</code>

<b>Delete / reorder</b>
<code>/delete job 2</code>
<code>/move job 3 1</code> – move job 3 to the top

<b>Oops!</b>
/undo – go back one change
/link – website link

Section names: job, edu, lead, ref, skill, lang
Website + PDF update about 1–2 minutes after each change.`;

// ---------------------------------------------------------------------------
// Main command handler. Returns { reply, save? } – "save" is the new resume.
// ---------------------------------------------------------------------------
export function handleText(text, resume, env = {}) {
  text = (text || "").replace(/\r/g, "").trim();
  const [firstLine, ...rest] = text.split("\n");
  const body = rest.join("\n").trim();
  const words = firstLine.trim().split(/\s+/);
  const cmd = (words[0] || "").toLowerCase().replace(/@\w+$/, "");
  const r = JSON.parse(JSON.stringify(resume));

  if (cmd === "/start" || cmd === "/help" || !cmd.startsWith("/")) return { reply: HELP };
  if (cmd === "/link") return { reply: `🌐 ${esc(env.SITE_URL || "(SITE_URL not set)")}\n📄 ${esc((env.SITE_URL || "") + "resume.pdf")}` };

  if (cmd === "/set") {
    const field = (words[1] || "").toLowerCase();
    const value = (firstLine.trim().split(/\s+/).slice(2).join(" ") + (body ? "\n" + body : "")).trim();
    if (!BASIC_FIELDS.includes(field)) return { reply: `Use: <code>/set FIELD new text</code>\nFIELD can be: ${BASIC_FIELDS.join(", ")}` };
    if (!value) return { reply: `Current ${field}:\n${pre(r[field] || "")}\nTo change: <code>/set ${field} new text</code>` };
    r[field] = value;
    return { reply: `✅ ${field} changed to:\n${esc(value)}`, save: r, message: `Set ${field}` };
  }

  if (cmd === "/undo") return { undo: true };

  const sec = findSection(words[1]);
  const needSection = `Which part? Use one of: job, edu, lead, ref, skill, lang\nExample: <code>${esc(cmd)} job 2</code>`;
  const arr = sec ? (r[sec.key] ||= []) : null;
  const num = n => { const i = parseInt(n, 10) - 1; return Number.isInteger(i) && i >= 0 && i < (arr?.length || 0) ? i : -1; };

  if (cmd === "/show") {
    if (!sec) return { reply: overview(r) };
    if (!words[2]) {
      const lines = arr.map((x, i) => `${i + 1}. ${esc(sec.simple ? x : sec.summary(x))}`);
      return { reply: `<b>${sec.label}</b>\n${lines.join("\n") || "(empty)"}` };
    }
    const i = num(words[2]);
    if (i < 0) return { reply: `There is no ${esc(words[1])} number ${esc(words[2])}. Send /show to see the numbers.` };
    return { reply: sec.simple ? esc(arr[i]) : pre(toTemplate(sec, arr[i])) };
  }

  if (!sec) return { reply: cmd === "/add" || cmd === "/edit" || cmd === "/delete" || cmd === "/move" ? needSection : HELP };

  if (cmd === "/add") {
    if (sec.simple) {
      const value = (words.slice(2).join(" ") + (body ? " " + body : "")).trim();
      if (!value) return { reply: `Example: <code>/add ${words[1]} your text here</code>` };
      arr.push(value);
      return { reply: `✅ Added to ${sec.label}: ${esc(value)}`, save: r, message: `Add ${sec.key}` };
    }
    if (!body) {
      return { reply: `Copy this (tap it), change the details, then send it back:\n${pre(`/add ${words[1]}\n` + toTemplate(sec))}` };
    }
    const { item, missing } = parseTemplate(sec, body);
    if (missing.length) return { reply: `⚠️ Please fill in: ${missing.join(", ")}` };
    const pos = words[2] ? Math.max(0, Math.min(arr.length, parseInt(words[2], 10) - 1 || 0)) : (sec.key === "experience" || sec.key === "education" ? 0 : arr.length);
    arr.splice(pos, 0, item);
    return { reply: `✅ Added as ${sec.label} no. ${pos + 1}:\n${esc(sec.summary(item))}`, save: r, message: `Add ${sec.key}` };
  }

  const i = num(words[2]);
  if (i < 0) return { reply: `Please give a correct number. Send <code>/show ${esc(words[1])}</code> to see the numbers.` };

  if (cmd === "/edit") {
    if (sec.simple) {
      const value = (words.slice(3).join(" ") + (body ? " " + body : "")).trim();
      if (!value) return { reply: `Now: ${esc(arr[i])}\nTo change: <code>/edit ${words[1]} ${i + 1} new text</code>` };
      arr[i] = value;
      return { reply: `✅ ${sec.label} no. ${i + 1} is now: ${esc(value)}`, save: r, message: `Edit ${sec.key} ${i + 1}` };
    }
    if (!body) {
      return { reply: `Copy this (tap it), change what you need, then send it back:\n${pre(`/edit ${words[1]} ${i + 1}\n` + toTemplate(sec, arr[i]))}` };
    }
    const { item, missing } = parseTemplate(sec, body, arr[i]);
    if (missing.length) return { reply: `⚠️ Please fill in: ${missing.join(", ")}` };
    arr[i] = item;
    return { reply: `✅ Updated ${sec.label} no. ${i + 1}:\n${esc(sec.summary(item))}`, save: r, message: `Edit ${sec.key} ${i + 1}` };
  }

  if (cmd === "/delete" || cmd === "/del" || cmd === "/remove") {
    const [gone] = arr.splice(i, 1);
    return { reply: `🗑 Deleted: ${esc(sec.simple ? gone : sec.summary(gone))}\n(Changed your mind? Send /undo)`, save: r, message: `Delete ${sec.key} ${i + 1}` };
  }

  if (cmd === "/move") {
    const to = Math.max(0, Math.min(arr.length - 1, parseInt(words[3], 10) - 1));
    if (Number.isNaN(to)) return { reply: `Example: <code>/move ${words[1]} 3 1</code> (moves no. 3 to position 1)` };
    const [item] = arr.splice(i, 1);
    arr.splice(to, 0, item);
    return { reply: `↕️ Moved to position ${to + 1}.`, save: r, message: `Move ${sec.key}` };
  }

  return { reply: HELP };
}

// ---------------------------------------------------------------------------
// GitHub + Telegram plumbing
// ---------------------------------------------------------------------------
const b64encode = str => { const bytes = new TextEncoder().encode(str); let bin = ""; bytes.forEach(b => bin += String.fromCharCode(b)); return btoa(bin); };
const b64decode = b64 => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, "")), c => c.charCodeAt(0)));

function gh(env, path, init = {}) {
  return fetch(`https://api.github.com/repos/${env.REPO}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "resume-telegram-bot",
      "Content-Type": "application/json",
    },
  }).then(async res => {
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`GitHub ${res.status}: ${data.message || "error"}`);
    return data;
  });
}

async function loadResume(env, ref) {
  const branch = env.BRANCH || "main";
  const f = await gh(env, `/contents/resume.json?ref=${encodeURIComponent(ref || branch)}`);
  return { resume: JSON.parse(b64decode(f.content)), sha: f.sha };
}

async function saveResume(env, resume, sha, message) {
  resume.updated = new Date().toLocaleDateString("en-GB", { timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "short", year: "numeric" });
  await gh(env, "/contents/resume.json", {
    method: "PUT",
    body: JSON.stringify({
      message: `${message} (via Telegram)`,
      content: b64encode(JSON.stringify(resume, null, 2) + "\n"),
      sha,
      branch: env.BRANCH || "main",
    }),
  });
}

async function undo(env) {
  const branch = env.BRANCH || "main";
  const commits = await gh(env, `/commits?path=resume.json&sha=${encodeURIComponent(branch)}&per_page=2`);
  if (commits.length < 2) return "Nothing to undo.";
  const { resume: previous } = await loadResume(env, commits[1].sha);
  const { sha } = await loadResume(env);
  await saveResume(env, previous, sha, "Undo last change");
  return "↩️ Undone – the resume is back to how it was before the last change.";
}

function tg(env, method, payload) {
  return fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).then(r => r.json());
}

const send = (env, chat_id, text) =>
  tg(env, "sendMessage", { chat_id, text: text.slice(0, 4000), parse_mode: "HTML", link_preview_options: { is_disabled: true } });

async function onMessage(env, msg) {
  const chatId = msg.chat.id;
  const allowed = String(env.ALLOWED_USER_IDS || "").split(",").map(s => s.trim()).filter(Boolean);
  if (!allowed.includes(String(msg.from?.id))) {
    return send(env, chatId, `Sorry, this is a private bot.\nYour Telegram ID is: <code>${msg.from?.id}</code>`);
  }
  try {
    const { resume, sha } = await loadResume(env);
    const out = handleText(msg.text || "", resume, env);
    if (out.undo) return send(env, chatId, await undo(env));
    if (out.save) {
      await saveResume(env, out.save, sha, out.message || "Update resume");
      out.reply += `\n\n⏳ Website & PDF will update in about 1–2 minutes.`;
    }
    return send(env, chatId, out.reply);
  } catch (e) {
    return send(env, chatId, `❌ Something went wrong: ${esc(e.message)}\nPlease try again in a minute.`);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // One-time setup: open https://YOUR-WORKER.workers.dev/setup?key=WEBHOOK_SECRET in a browser
    if (url.pathname === "/setup") {
      if (url.searchParams.get("key") !== env.WEBHOOK_SECRET) return new Response("Wrong key", { status: 403 });
      const hook = await tg(env, "setWebhook", {
        url: `${url.origin}/telegram`, secret_token: env.WEBHOOK_SECRET, allowed_updates: ["message"],
      });
      const cmds = await tg(env, "setMyCommands", {
        commands: [
          { command: "show", description: "See the resume" },
          { command: "add", description: "Add something (e.g. /add job)" },
          { command: "edit", description: "Edit something (e.g. /edit job 2)" },
          { command: "delete", description: "Delete something (e.g. /delete skill 3)" },
          { command: "set", description: "Change name/phone/email/address/tagline" },
          { command: "move", description: "Reorder (e.g. /move job 3 1)" },
          { command: "undo", description: "Undo last change" },
          { command: "link", description: "Website & PDF link" },
          { command: "help", description: "How to use" },
        ],
      });
      return Response.json({ webhook: hook, commands: cmds });
    }

    if (url.pathname === "/telegram" && request.method === "POST") {
      if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
        return new Response("Forbidden", { status: 403 });
      }
      const update = await request.json();
      if (update.message?.text) ctx.waitUntil(onMessage(env, update.message));
      return new Response("ok");
    }

    return new Response("Resume bot is running ✅");
  },
};
