import assert from "node:assert/strict";
import test from "node:test";
import { ARCHETYPES, chooseArchetype } from "../src/shared/archetypes";
import { recapStats } from "../src/shared/aggregation";
import type { RecapStats } from "../src/shared/model";

const MINUTE = 60_000;

const stats = (overrides: Partial<RecapStats> = {}): RecapStats => ({
  totalActiveMs: 60 * MINUTE,
  appChanges: 4,
  longestStreakMs: 10 * MINUTE,
  topAppShare: 0.4,
  topAppLabel: "Browser",
  thirdAppShare: 0.1,
  uniqueApps: 3,
  completedInterruptions: 0,
  averageReturnMs: 0,
  ...overrides
});

test("archetypes follow stable, mutually ordered aggregate rules", () => {
  assert.equal(chooseArchetype(stats({ appChanges: 18 })).id, "tab-acrobat");
  assert.equal(chooseArchetype(stats({ longestStreakMs: 45 * MINUTE })).id, "deep-diver");
  assert.equal(chooseArchetype(stats({ topAppShare: 0.56 })).id, "home-base");
  assert.equal(chooseArchetype(stats({ topAppShare: 0.2, uniqueApps: 8 })).id, "kaleidoscope");
  assert.equal(chooseArchetype(stats({ totalActiveMs: 90 * MINUTE, appChanges: 2 })).id, "cruise-control");
  assert.equal(chooseArchetype(stats()).id, "time-tourist");
});

test("the new archetypes each have a reachable rule", () => {
  assert.equal(chooseArchetype(stats({ longestStreakMs: 125 * MINUTE })).id, "marathoner");
  assert.equal(chooseArchetype(stats({ uniqueApps: 2, topAppShare: 0.5 })).id, "minimalist");
  assert.equal(chooseArchetype(stats({ completedInterruptions: 4, averageReturnMs: 2 * MINUTE })).id, "boomerang");
  assert.equal(chooseArchetype(stats({ totalActiveMs: 20 * MINUTE, appChanges: 4 })).id, "sprinter");
  assert.equal(chooseArchetype(stats({ topAppShare: 0.2, uniqueApps: 16 })).id, "explorer");
  assert.equal(chooseArchetype(stats({ topAppShare: 0.34, thirdAppShare: 0.3 })).id, "balancer");
});

test("rarer characters win over the broad ones they overlap with", () => {
  // A two-hour stretch is also a deep dive: the marathon wins.
  assert.equal(chooseArchetype(stats({ longestStreakMs: 3 * 60 * MINUTE, topAppShare: 0.9, uniqueApps: 1 })).id, "marathoner");
  // Fifteen apps are also a kaleidoscope: the explorer wins.
  assert.equal(chooseArchetype(stats({ topAppShare: 0.2, uniqueApps: 20 })).id, "explorer");
  // A short busy day is not an acrobat.
  assert.equal(chooseArchetype(stats({ totalActiveMs: 10 * MINUTE, appChanges: 5 })).id, "sprinter");
  // Slow returns are not a boomerang.
  assert.equal(chooseArchetype(stats({ completedInterruptions: 4, averageReturnMs: 10 * MINUTE })).id, "time-tourist");
  // A two-minute glance is neither a sprint nor, at three changes, an acrobat.
  assert.equal(chooseArchetype(stats({ totalActiveMs: 2 * MINUTE, appChanges: 3 })).id, "time-tourist");
});

test("every archetype id is unique and has an emoji, a name and a line", () => {
  const ids = ARCHETYPES.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ARCHETYPES.length, 12);
  for (const entry of ARCHETYPES) assert.ok(entry.emoji && entry.name && entry.line, entry.id);
});

test("recap stats report the third app's share for the balancer", () => {
  const app = (activeMs: number) => ({
    label: "App",
    activeMs,
    longestStreakMs: 0,
    interruptionsStarted: 0,
    interruptionsCompleted: 0,
    returnTimeTotalMs: 0
  });
  const three = recapStats({ appChanges: 0, apps: { a: app(40 * MINUTE), b: app(35 * MINUTE), c: app(25 * MINUTE) } });
  assert.equal(three.thirdAppShare, 0.25);
  const two = recapStats({ appChanges: 0, apps: { a: app(40 * MINUTE), b: app(35 * MINUTE) } });
  assert.equal(two.thirdAppShare, 0);
});
