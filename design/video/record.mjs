// Records the explainer: drives the app (demo data) scene by scene, timed to the narration.
import { chromium } from "playwright-core";
import fs from "node:fs";

const [, , variant = "desktop", base = "http://127.0.0.1:8080", cookie] = process.argv;
const mobile = variant === "mobile";
const scenes = JSON.parse(fs.readFileSync("scenes.json", "utf8"));
const dur = JSON.parse(fs.readFileSync("audio/durations.json", "utf8"));
const GAP = 0.7;

// A real window with forced pixel density: the screencast captures the window, not an
// emulated viewport. Headless windows lose 87 px of height to the (invisible) frame.
const [cssW, cssH, dsf] = mobile ? [540, 960, 2] : [1280, 720, 1.5];
const size = { width: Math.round(cssW * dsf), height: Math.round(cssH * dsf) };
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: [`--window-size=${cssW},${cssH + 87}`, `--force-device-scale-factor=${dsf}`],
});
const context = await browser.newContext({ viewport: null, colorScheme: "light", locale: "de-DE" });
const [name, value] = cookie.split("=");
await context.addCookies([{ name, value, url: base }]);
const page = await context.newPage();
page.setDefaultTimeout(6000);
const t0 = Date.now();
// Own screencast (JPEG frames with timestamps) instead of Playwright's recorder.
const dir = `frames-${variant}`;
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir);
const frames = [];
const cdp = await context.newCDPSession(page);
cdp.on("Page.screencastFrame", async ({ data, sessionId, metadata }) => {
  const file = `${dir}/f${String(frames.length).padStart(5, "0")}.jpg`;
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  frames.push({ file, t: metadata.timestamp });
  await cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
});
await cdp.send("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: size.width, maxHeight: size.height });
await page.goto(base + "/");
await page.waitForSelector(".tabs", { timeout: 20000 });
await page.waitForTimeout(1500);

await page.addStyleTag({
  content: `
  #vo { position: fixed; inset: 0; pointer-events: none; z-index: 100000; font-family: -apple-system, system-ui, sans-serif; }
  #vo .cap { position: absolute; left: 50%; transform: translateX(-50%); ${mobile ? "top: 64px; width: 88%; font-size: 15px;" : "bottom: 34px; max-width: 72%; font-size: 21px;"}
    background: rgba(20, 22, 28, 0.82); color: #fff; padding: 10px 16px; border-radius: 12px; line-height: 1.35; text-align: center;
    box-shadow: 0 6px 24px rgba(0,0,0,.25); transition: opacity .3s; }
  #vo .ring { position: fixed; border-radius: 12px; box-shadow: 0 0 0 3px #0a66d8, 0 0 0 9999px rgba(10, 16, 30, 0.28);
    transition: all .45s cubic-bezier(.2,.8,.2,1); opacity: 0; }
  #vo .ring.on { opacity: 1; }
  #vo .cursor { position: fixed; width: 22px; height: 22px; border-radius: 50%; background: rgba(10,102,216,.25); border: 2px solid #0a66d8;
    transform: translate(-50%, -50%); transition: left .6s cubic-bezier(.2,.8,.2,1), top .6s cubic-bezier(.2,.8,.2,1); left: 60%; top: 60%; opacity: ${mobile ? 0 : 1}; }
  #vo .cursor.click { animation: vo-click .4s ease; }
  @keyframes vo-click { 50% { transform: translate(-50%, -50%) scale(.6); background: rgba(10,102,216,.5); } }
  #vo .card { position: fixed; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px;
    background: radial-gradient(circle at 50% 35%, #2f86f0, #0a4fb0); color: #fff; opacity: 0; transition: opacity .5s; text-align: center; padding: 24px; }
  #vo .card.on { opacity: 1; }
  #vo .card img { height: ${mobile ? 230 : 300}px; animation: vo-bob 3s ease-in-out infinite; filter: drop-shadow(0 10px 24px rgba(0,0,0,.3)); }
  #vo .card h1 { margin: 6px 0 0; font-size: ${mobile ? 34 : 54}px; letter-spacing: -.5px; }
  #vo .card p { margin: 0; font-size: ${mobile ? 17 : 24}px; opacity: .9; }
  @keyframes vo-bob { 50% { transform: translateY(-8px) rotate(-1deg); } }
  .tour, .update-banner { display: none !important; }
`,
});
await page.evaluate(() => {
  const vo = document.createElement("div");
  vo.id = "vo";
  vo.innerHTML = `<div class="ring"></div><div class="cursor"></div><div class="card"><img alt=""><h1></h1><p></p></div><div class="cap" style="opacity:0"></div>`;
  document.body.appendChild(vo);
  let target = null;
  const ring = vo.querySelector(".ring");
  const loop = () => {
    if (target && document.contains(target)) {
      const r = target.getBoundingClientRect();
      Object.assign(ring.style, { left: `${r.left - 6}px`, top: `${r.top - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px` });
      // Target scrolled (mostly) out of view: no dimmed page without anything to look at.
      const visible = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
      ring.classList.toggle("on", visible > Math.min(r.height, innerHeight) * 0.5);
    }
    requestAnimationFrame(loop);
  };
  loop();
  window.__vo = {
    caption(t) {
      const c = vo.querySelector(".cap");
      c.textContent = t;
      c.style.opacity = t ? "1" : "0";
    },
    highlight(el) {
      target = el;
      ring.classList.toggle("on", !!el);
    },
    card(img, title, sub) {
      const c = vo.querySelector(".card");
      if (!img) return c.classList.remove("on");
      c.querySelector("img").src = img;
      c.querySelector("h1").textContent = title;
      c.querySelector("p").textContent = sub;
      c.classList.add("on");
    },
    cursor(x, y, click) {
      const c = vo.querySelector(".cursor");
      c.style.left = `${x}px`;
      c.style.top = `${y}px`;
      if (click) {
        c.classList.remove("click");
        void c.offsetWidth;
        c.classList.add("click");
      }
    },
  };
});

const wait = (s) => page.waitForTimeout(s * 1000);
const visible = async (sel) => (await page.locator(sel).count()) > 0 && (await page.locator(sel).first().isVisible());
async function highlight(sel) {
  const loc = page.locator(sel).first();
  if (!(await loc.count())) return page.evaluate(() => window.__vo.highlight(null));
  await loc.scrollIntoViewIfNeeded().catch(() => {});
  await wait(0.35);
  await loc.evaluate((el) => window.__vo.highlight(el));
}
const unhighlight = () => page.evaluate(() => window.__vo.highlight(null));
async function click(sel) {
  const loc = page.locator(sel).first();
  await loc.scrollIntoViewIfNeeded().catch(() => {});
  const b = await loc.boundingBox();
  if (b) {
    await page.evaluate(([x, y]) => window.__vo.cursor(x, y, false), [b.x + b.width / 2, b.y + b.height / 2]);
    await wait(0.65);
    await page.evaluate(([x, y]) => window.__vo.cursor(x, y, true), [b.x + b.width / 2, b.y + b.height / 2]);
  }
  await loc.click();
}
const LABEL = { incomes: "Einkommen", debts: "Kredite & Raten", expenses: "Auslagen", persons: "Personen", fuel: "Tanken", savings: "Sparen", costs: "Kosten", overview: "Übersicht" };
async function tab(id) {
  await page.evaluate(() => window.scrollTo(0, 0));
  if (await visible(`[data-tour="tab-${id}"]`)) return click(`[data-tour="tab-${id}"]`);
  await click(".more-tab");
  await wait(0.6);
  await click(`.more-item:has-text("${LABEL[id]}")`);
}
async function type(sel, text) {
  await click(sel);
  await page.keyboard.type(text, { delay: 110 });
}

const ACTIONS = {
  async intro() {
    await page.evaluate(() => window.__vo.card("/mascot/wave.webp", "finanzbear", "Euer Haushaltsplan – gemeinsam, live und fair"));
  },
  async overview(d) {
    await page.evaluate(() => window.__vo.card(null));
    await tab("overview");
    await wait(0.8);
    await highlight('[data-tour="person-card"]');
    await wait(d * 0.42);
    await highlight('[data-tour="joint"]');
  },
  async costs(d) {
    await tab("costs");
    await wait(0.6);
    await highlight(mobile ? ".entry-list" : ".table-wrap");
    await wait(d * 0.5);
    await highlight('[data-tour="import"]');
  },
  async quick(d) {
    await unhighlight();
    await tab("overview");
    await wait(0.4);
    await click(".fab");
    await wait(0.5);
    await highlight(".fab-menu");
    await wait(d * 0.3);
    await unhighlight();
    await click('.fab-item:has-text("Ausgabe")');
    await wait(0.7);
    await type(".quick-amount input", "23,80");
    await wait(0.4);
    await click('.quick-chips .chip:has-text("Lebensmittel")');
    await wait(d * 0.2);
    await click('.quick-add button[type="submit"]');
  },
  async debts(d) {
    await tab("debts");
    await wait(0.6);
    await click('.debt-card:has-text("Autokredit") .debt-row');
    await wait(1);
    await highlight('.debt-card:has-text("Autokredit") .table-wrap');
    await wait(d * 0.3);
    await unhighlight();
    await click('button:has-text("Sondertilgung simulieren")');
    await wait(0.5);
    await type(".extra-box input[inputmode=decimal]", "2000");
    await page.locator(".extra-box").first().evaluate((el) => el.scrollIntoView({ block: "center" }));
    await highlight(".extra-box");
  },
  async contract(d) {
    await unhighlight();
    await click('button:has-text("Schließen")').catch(() => {});
    await page.evaluate(() => window.scrollTo(0, 0));
    await click('.debt-card:has-text("Autokredit") button:has-text("Bearbeiten")');
    await wait(0.8);
    await page.locator(".modal .contract-section").first().evaluate((el) => el.scrollIntoView({ block: "start", behavior: "smooth" }));
    await wait(0.8);
    await highlight(".modal .contract-fields");
    await wait(d * 0.8);
    await unhighlight();
    await click('.modal button:has-text("Abbrechen")').catch(() => {});
  },
  async savings() {
    await tab("savings");
    await wait(0.6);
    await highlight(".savings-card");
  },
  async fuel(d) {
    await tab("fuel");
    await wait(0.8);
    await highlight('[data-tour="fuel-cards"] .fuel-card');
    await wait(d * 0.3);
    await unhighlight();
    await page.locator(".fuel-map").first().evaluate((el, m) => el.scrollIntoView({ block: m ? "start" : "center", behavior: "smooth" }), mobile);
    await wait(1);
    await highlight(".map-box");
    await wait(d * 0.25);
    const pin = page.locator(".leaflet-marker-icon").first();
    if (await pin.count()) await pin.click().catch(() => {});
  },
  async expenses() {
    await unhighlight();
    await tab("expenses");
    await wait(0.6);
    await highlight('[data-tour="ledger"]');
  },
  async sync(d) {
    await tab("overview");
    await wait(0.6);
    await highlight('[data-tour="actions"]');
    await wait(d * 0.55);
    await highlight('[data-tour="upcoming"]');
  },
  async outro() {
    await unhighlight();
    await page.evaluate(() => window.__vo.card("/mascot/celebrate.webp", "Viel Spaß mit finanzbear!", "finanzbear.de"));
  },
};

const timeline = [];
for (const s of scenes) {
  const d = dur[s.id];
  const start = (Date.now() - t0) / 1000;
  timeline.push({ id: s.id, start, duration: d });
  await page.evaluate((t) => window.__vo.caption(t), s.text);
  // A failed step must not leave a dialog that blocks the next scene.
  for (const sel of ['.modal button:has-text("Abbrechen")', '.modal button:has-text("Schließen")']) {
    const b = page.locator(sel).first();
    if (await b.isVisible().catch(() => false)) await b.click().catch(() => {});
  }
  await page.evaluate(() => document.querySelector(".fab-backdrop")?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
  const t = Date.now();
  await ACTIONS[s.id](d).catch((e) => console.error(s.id, e.message));
  const left = d + GAP - (Date.now() - t) / 1000;
  if (left > 0) await wait(left);
}
await page.evaluate(() => window.__vo.caption(""));
await wait(1.5);
const end = (Date.now() - t0) / 1000;
await cdp.send("Page.stopScreencast").catch(() => {});
await context.close();
await browser.close();
// ffmpeg concat list: each frame shown until the next one arrives.
const t0s = t0 / 1000;
const lines = [];
for (let i = 0; i < frames.length; i++) {
  const next = i + 1 < frames.length ? frames[i + 1].t : t0s + end;
  lines.push(`file '${frames[i].file.split("/").pop()}'`, `duration ${Math.max(0.001, next - frames[i].t).toFixed(4)}`);
}
lines.push(`file '${frames[frames.length - 1].file.split("/").pop()}'`);
fs.writeFileSync(`${dir}/list.txt`, lines.join("\n"));
const offset = frames.length ? frames[0].t - t0s : 0;
fs.writeFileSync(`timeline-${variant}.json`, JSON.stringify({ frames: frames.length, offset, end, scenes: timeline }, null, 1));
console.log(JSON.stringify({ frames: frames.length, offset, end }));
