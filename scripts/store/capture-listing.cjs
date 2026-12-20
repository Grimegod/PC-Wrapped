// Store screenshots in every language, 1920 × 1080, from the real app with a made-up history.
// Usage: node_modules\electron\dist\electron.exe scripts\store\capture-listing.cjs [ro,en,…]
const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow } = require("electron");
const { writeDemoData } = require("./demo-history.cjs");

const root = path.resolve(__dirname, "..", "..");
const { version } = require(path.join(root, "package.json"));
const out = path.join(root, "audit", "store", `listing-${version}`, "screenshots");
const only = process.argv.slice(2).find((arg) => /^[a-zA-Z,-]+$/.test(arg) && !arg.startsWith("-"));
const languages = only ? only.split(",") : fs.readdirSync(path.join(root, "assets", "locales")).map((file) => file.replace(".json", ""));

// The app reads %LOCALAPPDATA%\PC Wrapped, so it gets a folder of its own; real history is never touched.
const demoRoot = path.join(app.getPath("temp"), `pcw-listing-${process.pid}`);
const WORK = {
  range: "lastMonth",
  rate: 45,
  currency: "EUR",
  projects: { figma: "Studio Nord", winword: "Atelier 12", excel: "Atelier 12", code: "Acme" }
};
writeDemoData(demoRoot, { work: WORK });
process.env.LOCALAPPDATA = demoRoot;
app.getAppPath = () => root;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const escape = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
let started = false;

app.on("browser-window-created", (_event, window) => {
  if (started) return;
  started = true;
  window.webContents.once("did-finish-load", () => {
    run(window).catch((error) => {
      console.error("[listing] failed:", error);
      app.exit(1);
    });
  });
});

/** Draw at 1440 × 810 and save at 1920 × 1080, whatever the size of this PC's screen. */
async function camera(window) {
  const { debugger: cdp } = window.webContents;
  cdp.attach("1.3");
  await cdp.sendCommand("Emulation.setDeviceMetricsOverride", { width: 1440, height: 810, deviceScaleFactor: 4 / 3, mobile: false });
  return async (file) => {
    const { data } = await cdp.sendCommand("Page.captureScreenshot", { format: "png" });
    const image = Buffer.from(data, "base64");
    const size = `${image.readUInt32BE(16)}x${image.readUInt32BE(20)}`;
    if (size !== "1920x1080") throw new Error(`${file}: ${size}`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, image);
  };
}

async function run(window) {
  const js = (code) => window.webContents.executeJavaScript(code);
  const shoot = await camera(window);
  // Off the screen rather than hidden: a hidden window never draws.
  const poster = new BrowserWindow({
    x: -4000,
    y: 0,
    focusable: false,
    skipTaskbar: true,
    width: 1440,
    height: 810,
    webPreferences: { sandbox: true }
  });
  await poster.loadURL("about:blank");
  const shootPoster = await camera(poster);
  await sleep(1200);
  await js(`document.documentElement.style.scrollbarWidth = "none"; true`);

  const period = (p) =>
    js(`document.querySelector('.period-button[data-period="${p}"]').click(); scrollTo(0, 0); document.activeElement.blur(); true`);
  // Scroll so that the section starts a little under the top edge.
  const scrollTo = (id) =>
    js(
      `scrollTo({ top: document.getElementById("${id}").getBoundingClientRect().top + scrollY - 24, behavior: "instant" }); document.activeElement.blur(); true`
    );

  for (const language of languages) {
    const text = JSON.parse(fs.readFileSync(path.join(root, "assets", "locales", `${language}.json`), "utf8"));
    const file = (name) => path.join(out, language, `${name}.png`);
    await js(`(async () => { await pcWrapped.setTheme("light"); await pcWrapped.setLanguage("${language}"); })()`);
    await period("week");
    await sleep(900);
    await shoot(file("1-dashboard"));
    await scrollTo("work-section");
    await sleep(250);
    await shoot(file("2-hours"));

    const story = await js(`pcWrapped.previewCard("story", "month")`);
    const square = await js(`pcWrapped.previewCard("square", "week")`);
    const rtl = language === "ar" || language === "he";
    const page = path.join(demoRoot, "poster.html");
    fs.writeFileSync(
      page,
      `<!doctype html><html><head><meta charset="utf-8"><style>
      body{margin:0;height:810px;box-sizing:border-box;padding:0 50px;display:flex;align-items:center;gap:50px;overflow:hidden;color:#0f3d44;
        font-family:"Segoe UI","Leelawadee UI","Yu Gothic UI","Malgun Gothic","Microsoft YaHei UI","Microsoft JhengHei UI",sans-serif;
        background:radial-gradient(circle at 95% 95%,#f3e6bf,transparent 35%),radial-gradient(circle at 10% 0,#b9f0ea,transparent 45%),#d8f4f1}
      div{flex:1}small{font-size:13px;font-weight:700;letter-spacing:2px;color:#0b6f67}h1{font-size:42px;line-height:1.15;margin:10px 0 14px}
      p{font-size:21px;line-height:1.5;color:#3c6a70;margin:0}img{border-radius:16px;box-shadow:0 18px 45px #0f3d4455}
      .a{height:720px}.b{height:430px}</style></head><body dir="${rtl ? "rtl" : "ltr"}"><div><small>${escape(text["card.eyebrow"])}</small><h1>${escape(
        text["card.title"]
      )}</h1><p>${escape(text["card.subtitle"])}</p></div><img class="a" src="${story}"><img class="b" src="${square}"></body></html>`
    );
    await poster.loadFile(page);
    await sleep(300);
    await shootPoster(file("3-cards"));

    await js(`document.getElementById("preview-button").click(); true`);
    await sleep(900);
    await scrollTo("card-section");
    await sleep(250);
    await shoot(file("4-card-preview"));
    await scrollTo("settings-section");
    await sleep(250);
    await shoot(file("6-settings"));
    await js(`pcWrapped.setTheme("dark").then(() => true)`);
    await period("month");
    await sleep(1300);
    await shoot(file("5-dark"));
    console.info("[listing]", language);
  }
  app.exit(0);
}

app.on("quit", () => {
  try {
    fs.rmSync(demoRoot, { recursive: true, force: true });
  } catch {
    /* Windows still holds a file; it is only made-up data in the temp folder. */
  }
});
require(path.join(root, "dist", "src", "main", "main.js"));
