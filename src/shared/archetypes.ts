import type { Archetype, RecapStats } from "./model";

/** English names and lines; the cards and the window show the translations from assets/locales. */
export const ARCHETYPES: Archetype[] = [
  { id: "tab-acrobat", name: "The Tab Acrobat", emoji: "🤸", line: "Your apps got a curtain call. Several times." },
  { id: "deep-diver", name: "The Deep Diver", emoji: "🤿", line: "One app, one long scenic route." },
  { id: "home-base", name: "The Home Base Hero", emoji: "🏡", line: "One familiar app kept the kettle warm." },
  { id: "kaleidoscope", name: "The Kaleidoscope", emoji: "🌈", line: "A delightful parade of open apps." },
  { id: "cruise-control", name: "The Cruise Control", emoji: "🛳️", line: "A calm voyage with very few port calls." },
  { id: "time-tourist", name: "The Time Tourist", emoji: "🧳", line: "Every app was a little side quest." },
  { id: "marathoner", name: "The Marathoner", emoji: "🏃", line: "Two hours and more without changing lanes." },
  { id: "minimalist", name: "The Minimalist", emoji: "🍃", line: "Two apps were plenty. The rest stayed in the wings." },
  { id: "boomerang", name: "The Boomerang", emoji: "🔁", line: "Wandered off, came right back. Every time." },
  { id: "sprinter", name: "The Sprinter", emoji: "⚡", line: "A short visit, packed with plot twists." },
  { id: "explorer", name: "The Explorer", emoji: "🧭", line: "So many apps, so little map." },
  { id: "balancer", name: "The Balancer", emoji: "⚖️", line: "Three apps shared the stage almost equally." }
];

const MINUTE = 60_000;

function archetype(id: string): Archetype {
  const found = ARCHETYPES.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`Unknown archetype: ${id}`);
  return found;
}

/**
 * One character per recap, from aggregate numbers only (no titles, no time of day).
 * The rules are checked in order and the first match wins, so the rarer, more specific
 * characters come before the broad ones they would otherwise be swallowed by.
 */
export function chooseArchetype(stats: RecapStats): Archetype {
  const hours = Math.max(stats.totalActiveMs / 3_600_000, 0.25);
  const switchesPerHour = stats.appChanges / hours;
  // A short but busy stretch: under half an hour, with plenty of app changes.
  if (stats.totalActiveMs >= 5 * MINUTE && stats.totalActiveMs < 30 * MINUTE && stats.appChanges >= 3 && switchesPerHour >= 6) {
    return archetype("sprinter");
  }
  if (stats.totalActiveMs > 0 && switchesPerHour >= 15) return archetype("tab-acrobat");
  if (stats.longestStreakMs >= 120 * MINUTE) return archetype("marathoner");
  if (stats.totalActiveMs >= 30 * MINUTE && stats.uniqueApps >= 1 && stats.uniqueApps <= 2) return archetype("minimalist");
  if (stats.longestStreakMs >= 45 * MINUTE) return archetype("deep-diver");
  // Came back quickly after at least three long-visit interruptions.
  if (stats.completedInterruptions >= 3 && stats.averageReturnMs > 0 && stats.averageReturnMs <= 3 * MINUTE) {
    return archetype("boomerang");
  }
  if (stats.topAppShare >= 0.55 && stats.uniqueApps >= 1) return archetype("home-base");
  // The top three apps are close: the third has at least 60% of the leader's time.
  if (stats.uniqueApps >= 3 && stats.thirdAppShare >= 0.15 && stats.thirdAppShare >= stats.topAppShare * 0.6) {
    return archetype("balancer");
  }
  if (stats.uniqueApps >= 15) return archetype("explorer");
  if (stats.uniqueApps >= 8) return archetype("kaleidoscope");
  if (stats.totalActiveMs >= 90 * MINUTE && switchesPerHour <= 3) return archetype("cruise-control");
  return archetype("time-tourist");
}
