import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { translatorFor } from "../src/main/locales";
import { reportHtml } from "../src/main/report";
import { LocalStore } from "../src/main/store";
import type { History } from "../src/shared/model";
import { cleanProject, cleanRate, workKeys, workReport, type WorkSettings } from "../src/shared/work";

const MINUTE = 60_000;
const now = new Date(2026, 11, 20, 15).getTime();
const app = (label: string, minutes: number) => ({
  label,
  activeMs: minutes * MINUTE,
  longestStreakMs: 0,
  interruptionsStarted: 0,
  interruptionsCompleted: 0,
  returnTimeTotalMs: 0
});
const history: History = {
  "2026-11-30": { appChanges: 0, apps: { word: app("Word", 60) } },
  "2026-12-01": { appChanges: 0, apps: { word: app("Word", 90), excel: app("Excel", 30.4), game: app("Game", 300) } },
  "2026-12-19": { appChanges: 0, apps: { excel: app("Excel", 45), figma: app("Figma", 20.6) } }
};
const settings = (overrides: Partial<WorkSettings> = {}): WorkSettings => ({
  range: "month",
  rate: 100,
  currency: "lei",
  projects: { word: "Acme", excel: "acme", figma: "Beta" },
  ...overrides
});

test("hours are added up per client and day, and only for apps with a client", () => {
  const report = workReport(history, settings(), now);
  assert.deepEqual(report.projects, [
    { name: "Acme", minutes: 165, amount: 275 },
    { name: "Beta", minutes: 21, amount: 35 }
  ]);
  assert.deepEqual(report.days, [
    { date: "2026-12-01", name: "Acme", minutes: 120 },
    { date: "2026-12-19", name: "Acme", minutes: 45 },
    { date: "2026-12-19", name: "Beta", minutes: 21 }
  ]);
  assert.equal(report.minutes, 186);
  assert.equal(report.amount, 310);
  assert.equal(report.from, "2026-12-01");
  assert.equal(report.to, "2026-12-20");
});

test("the days always add up to the totals, whatever the seconds", () => {
  let seed = 7;
  const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let round = 0; round < 200; round += 1) {
    const days: History = {};
    for (let day = 1; day <= 20; day += 1) {
      days[`2026-12-${String(day).padStart(2, "0")}`] = {
        appChanges: 0,
        apps: { word: app("Word", random() * 300), excel: app("Excel", random() * 3), figma: app("Figma", random() * 90) }
      };
    }
    const report = workReport(days, settings({ rate: Math.round(random() * 50_000) / 100 }), now);
    const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);
    assert.equal(sum(report.days.map((day) => day.minutes)), report.minutes);
    assert.equal(Math.round(sum(report.projects.map((project) => Math.round(project.amount * 100)))), Math.round(report.amount * 100));
    const exact = sum(Object.values(days).flatMap((day) => Object.values(day.apps).map((item) => item.activeMs))) / MINUTE;
    assert.ok(Math.abs(exact - report.minutes) <= report.days.length / 2 + 0.001, "never more than half a minute per line");
  }
});

test("money is exact to the cent, also at half a cent", () => {
  const price = (minutes: number, rate: number): number =>
    workReport({ "2026-12-01": { appChanges: 0, apps: { word: app("Word", minutes) } } }, settings({ rate }), now).amount;
  assert.equal(price(2343, 120.5), 4705.53);
  for (let minutes = 1; minutes <= 1440; minutes += 7) {
    for (let rateCents = 1; rateCents < 40_000; rateCents += 331) {
      const exact = (2n * BigInt(minutes) * BigInt(rateCents) + 60n) / 120n;
      assert.equal(Math.round(price(minutes, rateCents / 100) * 100), Number(exact), `${minutes} min at ${rateCents / 100}`);
    }
  }
});

test("last month is the whole calendar month, also in January", () => {
  const keys = workKeys("lastMonth", now);
  assert.deepEqual([keys[0], keys.at(-1), keys.length], ["2026-11-01", "2026-11-30", 30]);
  const january = workKeys("lastMonth", new Date(2027, 0, 31).getTime());
  assert.deepEqual([january[0], january.at(-1), january.length], ["2026-12-01", "2026-12-31", 31]);
  const march = workKeys("lastMonth", new Date(2028, 2, 31).getTime());
  assert.equal(march.at(-1), "2028-02-29");
  assert.equal(workReport(history, settings({ range: "lastMonth" }), now).minutes, 60);
});

test("apps with a client stay in the list even without time in the period", () => {
  const report = workReport(history, settings({ projects: { word: "Acme", gone: "Old" }, range: "week" }), now);
  assert.deepEqual(
    report.apps.filter((item) => item.project).map((item) => [item.id, item.label, item.activeMs]),
    [
      ["word", "Word", 0],
      ["gone", "gone", 0]
    ]
  );
  assert.ok(report.apps.some((item) => item.id === "figma" && item.project === ""));
});

test("names and rates from outside are cleaned", () => {
  assert.equal(cleanProject("  Acme\n\tSRL \u0000 "), "Acme SRL");
  assert.equal(cleanProject(5), "");
  assert.equal(cleanProject("x".repeat(200)).length, 60);
  for (const bad of [-1, 0, Number.NaN, Infinity, "12", null, 2_000_000]) assert.equal(cleanRate(bad), 0);
  assert.equal(cleanRate(12.5), 12.5);
});

test("the settings keep clients, rate and currency, and drop what is damaged", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pcw-work-"));
  const store = new LocalStore(root);
  store.load();
  store.settings.work = settings({ range: "lastMonth" });
  store.saveSettings();
  const again = new LocalStore(root);
  again.load();
  assert.deepEqual(again.settings.work, settings({ range: "lastMonth" }));
  const saved = JSON.parse(fs.readFileSync(again.settingsPath, "utf8"));
  saved.work = { range: "decade", rate: "free", currency: 7, projects: { "../bad": "x", word: "  ", excel: "Acme" } };
  fs.writeFileSync(again.settingsPath, JSON.stringify(saved));
  again.load();
  assert.deepEqual(again.settings.work, { range: "month", rate: 0, currency: "", projects: { excel: "Acme" } });
  // Settings written by 1.3.0 have no work section at all.
  delete saved.work;
  fs.writeFileSync(again.settingsPath, JSON.stringify(saved));
  again.load();
  assert.deepEqual(again.settings.work, { range: "month", rate: 0, currency: "", projects: {} });
  fs.rmSync(root, { recursive: true });
});

test("the report escapes names, names no apps and shows money only with a rate", () => {
  const work = settings({ projects: { word: `<b>"A&B"</b>`, excel: "Beta" } });
  const html = reportHtml(workReport(history, work, now), work, translatorFor("ro"));
  assert.match(html, /&lt;b&gt;&quot;A&amp;B&quot;&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>"A/);
  assert.doesNotMatch(html, /Word|Excel/);
  assert.match(html, /× 100,00 lei = 150,00 lei/);
  const free = { ...work, rate: 0 };
  assert.doesNotMatch(reportHtml(workReport(history, free, now), free, translatorFor("ro")), /lei/);
});
