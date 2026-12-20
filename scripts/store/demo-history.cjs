// Builds a believable, entirely made-up history for the Store screenshots: 1 January up to today.
// Written into a separate demo data folder; the owner's real history is never touched.
const fs = require("node:fs");
const path = require("node:path");

let seed = 20261116;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const between = (min, max) => min + (max - min) * rand();
const MIN = 60_000;

// minutes on a typical weekday / weekend day
const APPS = [
  { id: "code", label: "Visual Studio Code", weekday: 170, weekend: 45, streak: 0.45 },
  { id: "chrome", label: "Google Chrome", weekday: 120, weekend: 110, streak: 0.25 },
  { id: "figma", label: "Figma", weekday: 55, weekend: 10, streak: 0.4 },
  { id: "spotify", label: "Spotify", weekday: 25, weekend: 35, streak: 0.3 },
  { id: "discord", label: "Discord", weekday: 30, weekend: 70, streak: 0.25 },
  { id: "teams", label: "Microsoft Teams", weekday: 40, weekend: 0, streak: 0.5 },
  { id: "winword", label: "Microsoft Word", weekday: 25, weekend: 8, streak: 0.4 },
  { id: "excel", label: "Microsoft Excel", weekday: 20, weekend: 4, streak: 0.4 },
  { id: "steam", label: "Steam", weekday: 15, weekend: 110, streak: 0.6 },
  { id: "vlc", label: "VLC media player", weekday: 10, weekend: 45, streak: 0.8 }
];

function dayAggregate(date, fraction) {
  const weekend = date.getDay() === 0 || date.getDay() === 6;
  const mood = between(0.7, 1.25);
  const apps = {};
  let changes = 0;
  for (const app of APPS) {
    const base = weekend ? app.weekend : app.weekday;
    if (base === 0 || rand() < 0.08) continue;
    const minutes = Math.round(base * mood * between(0.6, 1.4) * fraction);
    if (minutes < 2) continue;
    const activeMs = minutes * MIN;
    const started = Math.round(between(0, 4) * fraction);
    const completed = Math.min(started, Math.round(started * between(0.6, 1)));
    apps[app.id] = {
      label: app.label,
      activeMs,
      longestStreakMs: Math.round(Math.min(activeMs, activeMs * app.streak * between(0.7, 1.2), 150 * MIN)),
      interruptionsStarted: started,
      interruptionsCompleted: completed,
      returnTimeTotalMs: Math.round(completed * between(2, 9) * MIN)
    };
    changes += Math.round((minutes / 6) * between(0.5, 1.5));
  }
  return { appChanges: changes, apps, transitions: {} };
}

const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function buildHistory(now = new Date()) {
  const history = {};
  const start = new Date(now.getFullYear(), 0, 1);
  for (let d = new Date(start); d <= now; d.setDate(d.getDate() + 1)) {
    if (rand() < 0.05) continue; // a few days away from the PC
    const isToday = key(d) === key(now);
    history[key(d)] = dayAggregate(d, isToday ? 0.62 : 1);
  }
  return history;
}

function writeDemoData(root, settings) {
  const dir = path.join(root, "PC Wrapped");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "daily-aggregates.json"), JSON.stringify(buildHistory()));
  fs.writeFileSync(
    path.join(dir, "settings.json"),
    JSON.stringify({
      startAtLogin: false,
      startupPrompted: true,
      resumeTracking: false,
      wasTracking: false,
      countFullscreen: true,
      theme: "light",
      language: "en",
      excludedApps: {},
      hiddenApps: {},
      ...settings
    })
  );
  return dir;
}

module.exports = { writeDemoData };
