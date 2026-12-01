# Wife's Resume – website + Telegram bot + PDF (100% free)

## How it works (the big picture)

```
Wife types in Telegram  ──►  Bot (Cloudflare Worker, free)
                                  │  changes resume.json
                                  ▼
                         GitHub repo "wiferesume"
                                  │  robot (GitHub Action) runs automatically
                                  ▼
          Website  https://featte.github.io/wiferesume/   +   resume.pdf (max 2 pages)
```

| File | What it is |
|---|---|
| `resume.json` | All the resume details. The bot edits only this file. |
| `index.html` | The web page. It reads `resume.json` and shows it nicely. |
| `fonts/` | Font files for the page. |
| `resume.pdf` | The download file. Rebuilt automatically after every change. |
| `.github/workflows/build.yml` | The robot. Makes the PDF and publishes the site. |
| `bot/worker.js` | The Telegram bot code (you paste this into Cloudflare). |

Cost: RM0. GitHub Pages + Actions are free for public repos. Cloudflare Workers free plan = 100,000 requests/day.

---

## PART A – Put the website on GitHub (about 10 min, use a laptop)

**Step 1 – Make the repo**
1. Go to github.com and log in as **featte**.
2. Click **+** (top right) → **New repository**.
3. Repository name: `wiferesume`
4. Choose **Public** (free GitHub Pages needs public).
5. Click **Create repository**.

**Step 2 – Upload the files**
1. Unzip `wiferesume.zip` on your laptop.
2. In the new repo, click **uploading an existing file**.
3. Open the unzipped `wiferesume` folder, select **everything inside it** and drag it onto the page.
4. Click **Commit changes**.
5. ⚠️ Check that the `.github` folder was uploaded (it is a hidden folder, so some computers skip it).
   If you don't see `.github` in the repo:
   - Click **Add file → Create new file**
   - Type the name exactly: `.github/workflows/build.yml`
   - Open `build.yml` from the zip with Notepad, copy all, paste it in, click **Commit changes**.

**Step 3 – Turn on the website**
1. In the repo, click **Settings** → left menu **Pages**.
2. Under **Source**, choose **GitHub Actions**.

**Step 4 – Run the robot once**
1. Click the **Actions** tab.
2. Click **Build resume website + PDF** on the left → **Run workflow** → **Run workflow**.
3. Wait for the green tick ✅ (about 1–2 minutes).
4. Open https://featte.github.io/wiferesume/ – the resume is online! 🎉

---

## PART B – Create the Telegram bot (2 min, on phone is OK)

1. In Telegram, search **@BotFather** (blue tick) → tap **Start**.
2. Send `/newbot`.
3. Give it a name, e.g. `Nabilaa Resume`.
4. Give it a username ending in `bot`, e.g. `nabilaa_resume_bot`.
5. BotFather replies with a **token** like `123456789:AAH...`. Copy it and keep it secret. → this is your **TELEGRAM_TOKEN**.

---

## PART C – Create a GitHub key for the bot (3 min)

The bot needs permission to change `resume.json` – only in this one repo.

1. GitHub → your photo (top right) → **Settings**.
2. Left menu, very bottom: **Developer settings**.
3. **Personal access tokens → Fine-grained tokens → Generate new token**.
4. Token name: `resume-bot`. Expiration: choose the longest allowed (set a phone reminder to renew it).
5. **Repository access** → **Only select repositories** → pick `wiferesume`.
6. **Permissions** → **Repository permissions** → **Contents** → **Read and write**.
7. Click **Generate token** and copy it (starts with `github_pat_`). → this is your **GITHUB_TOKEN**.

---

## PART D – Put the bot online with Cloudflare Workers (10 min)

**Step 1 – Create the Worker**
1. Sign up free at dash.cloudflare.com.
2. Left menu: **Workers & Pages** → **Create** → **Start with Hello World** (Create Worker).
3. Name it `resume-bot` → **Deploy**.
4. Click **Edit code**. Delete everything in the editor.
5. Open `bot/worker.js` from the zip, copy all, paste it in. Click **Deploy**.
6. Note your Worker link, e.g. `https://resume-bot.yourname.workers.dev`.

**Step 2 – Add the settings**
Go to the Worker → **Settings** → **Variables and Secrets** → **Add**. Add these one by one:

| Type | Name | Value |
|---|---|---|
| Secret | `TELEGRAM_TOKEN` | token from Part B |
| Secret | `GITHUB_TOKEN` | token from Part C |
| Secret | `WEBHOOK_SECRET` | make up a long password, letters and numbers only, e.g. `Nabilaa2026ResumeXyz789` |
| Text | `REPO` | `featte/wiferesume` |
| Text | `SITE_URL` | `https://featte.github.io/wiferesume/` |
| Text | `ALLOWED_USER_IDS` | `0` for now (we fix it in Step 4) |

Click **Deploy** after adding.

**Step 3 – Connect Telegram to the Worker**
Open this in your browser (use your own Worker link and your WEBHOOK_SECRET):
```
https://resume-bot.yourname.workers.dev/setup?key=Nabilaa2026ResumeXyz789
```
You should see `"ok":true` two times. ✅

**Step 4 – Allow only your wife (and you)**
1. Your wife opens the bot in Telegram and sends `/start`.
2. The bot replies: "Sorry, this is a private bot. Your Telegram ID is: **123456789**".
3. Do the same on your phone if you also want access.
4. Go back to Cloudflare → `ALLOWED_USER_IDS` → put the IDs, e.g. `123456789,987654321` → **Deploy**.
5. Send `/help` to the bot – now it answers! 🎉

**Step 5 (optional) – Get a "PDF ready" message**
GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**:
- `TELEGRAM_TOKEN` = same bot token
- `TELEGRAM_CHAT_ID` = your wife's Telegram ID

Now after each change, the bot says "✅ Website and PDF are updated (2 pages)" – or warns her if it became 3 pages.

---

## How your wife uses the bot

| She wants to… | She sends |
|---|---|
| See everything with numbers | `/show` |
| Change phone | `/set phone +6011 1234 5678` |
| Change name / email / address / tagline | `/set email new@gmail.com` |
| Add a new job | `/add job` → bot sends a form → she taps it to copy, fills it in, sends back |
| Edit job no. 2 | `/edit job 2` → bot sends job 2 → she copies, changes, sends back |
| Add a skill | `/add skill Leadership` |
| Edit skill no. 3 | `/edit skill 3 New text` |
| Delete referee no. 2 | `/delete ref 2` |
| Move job 3 to the top | `/move job 3 1` |
| Made a mistake | `/undo` |
| Get the link | `/link` |

Section names: `job`, `edu`, `lead`, `ref`, `skill`, `lang`.

Job form example:
```
/add job
Company: ABC Sdn Bhd
Title: Immigration Manager
Dates: Jan 2027 – Current
- Led a team of 5 consultants
- Handled 100+ Employment Pass cases
```

New jobs and education go to the top automatically.

---

## Good to know
- The PDF auto-shrinks the text a little (down to 80%) to stay within 2 pages. If it still goes over, the bot warns her to shorten something.
- A public repo means anyone can see `resume.json` (phone, address, referee contacts). Remove anything she doesn't want public, e.g. `/set address Kuala Lumpur`.
- Every change is saved in GitHub history, so nothing is ever truly lost.
