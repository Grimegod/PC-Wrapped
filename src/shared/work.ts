// Hours per client, from the daily totals that are already saved. Pure and Electron-free.
import { dayKeysEndingAt, localDateKey } from "./dates";
import type { History } from "./model";
import { periodKeys } from "./periods";

export type WorkRange = "week" | "month" | "lastMonth";

export interface WorkSettings {
  range: WorkRange;
  /** Money per hour; 0 when the user only wants the hours. */
  rate: number;
  currency: string;
  /** Executable id → client or project. Apps without one are never counted. */
  projects: Record<string, string>;
}

export interface WorkReport {
  from: string;
  to: string;
  /** Every project with time in the range, longest first. */
  projects: Array<{ name: string; minutes: number; amount: number }>;
  /** One entry per day and project, oldest first. */
  days: Array<{ date: string; name: string; minutes: number }>;
  minutes: number;
  amount: number;
  /** The apps offered in the list: those with a project, then the most used ones. */
  apps: Array<{ id: string; label: string; activeMs: number; project: string }>;
}

export const MAX_PROJECT_LENGTH = 60;
export const MAX_RATE = 1_000_000;
const APPS_OFFERED = 10;

export function isWorkRange(value: unknown): value is WorkRange {
  return value === "week" || value === "month" || value === "lastMonth";
}

/** Project names as the user typed them, without control characters or stray spaces. */
export function cleanProject(value: unknown): string {
  if (typeof value !== "string") return "";
  return (
    value
      // eslint-disable-next-line no-control-regex -- stripping control characters is the point.
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_PROJECT_LENGTH)
      .trim()
  );
}

export function cleanRate(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= MAX_RATE ? value : 0;
}

export function workKeys(range: WorkRange, now: number): string[] {
  if (range === "week") return dayKeysEndingAt(now, 7);
  if (range === "month") return periodKeys("month", now);
  const today = new Date(now);
  const last = new Date(today.getFullYear(), today.getMonth(), 0);
  return Array.from({ length: last.getDate() }, (_, index) =>
    localDateKey(new Date(last.getFullYear(), last.getMonth(), index + 1).getTime())
  );
}

/** Worked out in whole cents, so half a cent always rounds up: 39 h 3 min at 120.50 is 4705.53. */
const price = (minutes: number, rate: number): number => Math.round((minutes * Math.round(rate * 100)) / 60) / 100;

/**
 * Time is rounded to whole minutes once, per day and project, and every total is the sum of those
 * minutes. The days on an invoice therefore always add up to its totals.
 */
export function workReport(history: History, settings: WorkSettings, now: number): WorkReport {
  const keys = workKeys(settings.range, now);
  // "Acme" and "acme" are one client; the first spelling is kept.
  const spelling = new Map<string, string>();
  for (const name of Object.values(settings.projects)) {
    if (!spelling.has(name.toLowerCase())) spelling.set(name.toLowerCase(), name);
  }
  const days: WorkReport["days"] = [];
  const totals = new Map<string, number>();
  const apps = new Map<string, { label: string; activeMs: number }>();
  for (const date of keys) {
    const perProject = new Map<string, number>();
    for (const [id, app] of Object.entries(history[date]?.apps ?? {})) {
      if (app.activeMs <= 0) continue;
      apps.set(id, { label: app.label, activeMs: (apps.get(id)?.activeMs ?? 0) + app.activeMs });
      const project = Object.hasOwn(settings.projects, id) ? spelling.get(settings.projects[id].toLowerCase()) : undefined;
      if (project) perProject.set(project, (perProject.get(project) ?? 0) + app.activeMs);
    }
    for (const [name, ms] of [...perProject].sort((a, b) => a[0].localeCompare(b[0]))) {
      const minutes = Math.round(ms / 60_000);
      if (!minutes) continue;
      days.push({ date, name, minutes });
      totals.set(name, (totals.get(name) ?? 0) + minutes);
    }
  }
  const projects = [...totals]
    .map(([name, minutes]) => ({ name, minutes, amount: price(minutes, settings.rate) }))
    .sort((a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name));

  const savedLabel = (id: string): string => {
    for (const date of Object.keys(history).sort().reverse()) {
      const app = history[date].apps[id];
      if (app) return app.label;
    }
    return id;
  };
  const byTime = (a: { activeMs: number }, b: { activeMs: number }): number => b.activeMs - a.activeMs;
  const assigned = Object.entries(settings.projects)
    .map(([id, project]) => ({ id, label: apps.get(id)?.label ?? savedLabel(id), activeMs: apps.get(id)?.activeMs ?? 0, project }))
    .sort(byTime);
  const others = [...apps]
    .filter(([id]) => !Object.hasOwn(settings.projects, id))
    .map(([id, app]) => ({ id, ...app, project: "" }))
    .sort(byTime);
  return {
    from: keys[0],
    to: keys[keys.length - 1],
    projects,
    days,
    minutes: projects.reduce((sum, project) => sum + project.minutes, 0),
    amount: projects.reduce((sum, project) => sum + Math.round(project.amount * 100), 0) / 100,
    apps: [...assigned, ...others.slice(0, Math.max(3, APPS_OFFERED - assigned.length))]
  };
}
