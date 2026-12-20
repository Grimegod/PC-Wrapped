import type { AppBridge, AppState, DayAggregate, I18nPayload, RecapStats, ShareTarget } from "../shared/model.js";
import type { RecapPeriod } from "../shared/constants.js";
import { conversionText } from "../shared/conversions.js";
import { createTranslator, type Translator } from "../shared/i18n.js";
import type { WorkRange } from "../shared/work.js";
import { pngDataUrlToBlob } from "./card-preview.js";

declare global {
  interface Window {
    pcWrapped: AppBridge;
  }
}

let period: RecapPeriod = "day";
let latestState: AppState | undefined;
let previewObjectUrl: string | undefined;
let savedCardPath: string | null = null;
let previewedSignature = "";
let tr: Translator = createTranslator("en", {});
const t = (key: string, params?: Record<string, string | number>): string => tr.t(key, params);
const byId = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing UI element: ${id}`);
  return element as T;
};

function isRecapPeriod(value: string | undefined): value is RecapPeriod {
  return value === "day" || value === "week" || value === "month" || value === "year";
}

function duration(ms: number): string {
  return tr.duration(ms);
}

/** Put the chosen language on every element marked with data-i18n, and set the page direction. */
function applyI18n(payload: I18nPayload): void {
  tr = createTranslator(payload.locale, payload.messages, payload.fallback);
  document.documentElement.lang = payload.locale;
  document.documentElement.dir = payload.dir;
  document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((element) => {
    element.textContent = t(element.dataset.i18n!);
  });
  for (const attribute of ["title", "alt", "aria-label"] as const) {
    const dataName = `i18n${attribute === "aria-label" ? "AriaLabel" : attribute[0].toUpperCase() + attribute.slice(1)}`;
    document.querySelectorAll<HTMLElement>(`[data-i18n-${attribute}]`).forEach((element) => {
      element.setAttribute(attribute, t(element.dataset[dataName]!));
    });
  }
  const select = byId<HTMLSelectElement>("language-select");
  const autoName = payload.languages.find((language) => language.code === payload.autoLocale)?.nativeName ?? payload.autoLocale;
  select.replaceChildren(
    new Option(t("language.auto", { language: autoName }), "auto"),
    ...payload.languages.map((language) => {
      const option = new Option(language.nativeName, language.code);
      option.lang = language.code;
      return option;
    })
  );
  select.value = payload.choice;
  updateInterruptionCopy();
  if (latestState) render(latestState);
}

function updateInterruptionCopy(): void {
  byId("interruption-copy").textContent = t(period === "day" ? "return.copyDay" : "return.copyRange");
}

function currentData(state: AppState): { day: DayAggregate; stats: RecapStats; archetype: AppState["todayArchetype"] } {
  switch (period) {
    case "day":
      return { day: state.today, stats: state.todayStats, archetype: state.todayArchetype };
    case "week":
      return { day: state.week, stats: state.weekStats, archetype: state.weekArchetype };
    case "month":
      return { day: state.month, stats: state.monthStats, archetype: state.monthArchetype };
    case "year":
      return { day: state.year, stats: state.yearStats, archetype: state.yearArchetype };
  }
}

function render(state: AppState): void {
  latestState = state;
  const selected = currentData(state);
  const { stats, day } = selected;
  const hasCardData = stats.totalActiveMs > 0;
  byId("status-dot").classList.toggle("on", state.tracking);
  byId("status-text").textContent = t(state.tracking ? "status.on" : "status.paused");
  byId<HTMLButtonElement>("tracking-button").textContent = t(state.tracking ? "button.pauseTracking" : "button.startTracking");
  byId("active-time").textContent = duration(stats.totalActiveMs);
  byId("longest-streak").textContent = duration(stats.longestStreakMs);
  byId("app-changes").textContent = tr.number(stats.appChanges);
  const archetypeEmoji = byId<HTMLDivElement>("archetype-emoji");
  const archetypeLine = byId<HTMLParagraphElement>("archetype-line");
  archetypeEmoji.textContent = hasCardData ? selected.archetype.emoji : "";
  archetypeEmoji.hidden = !hasCardData;
  byId("archetype-name").textContent = hasCardData ? selected.archetype.name : t("character.placeholder");
  archetypeLine.textContent = hasCardData ? selected.archetype.line : "";
  archetypeLine.hidden = !hasCardData;
  byId("conversion").textContent = conversionText(stats.totalActiveMs / 60_000, tr);
  byId("app-count").textContent = t("apps.count", { count: tr.number(stats.uniqueApps) });
  byId("return-summary").textContent = stats.completedInterruptions
    ? t("return.summary", { count: tr.number(stats.completedInterruptions), duration: duration(stats.averageReturnMs) })
    : t("return.none");
  const warning = byId<HTMLDivElement>("warning");
  warning.textContent = state.warning;
  warning.hidden = !state.warning;
  byId<HTMLInputElement>("startup-toggle").checked = state.startAtLogin;
  byId<HTMLInputElement>("resume-toggle").checked = state.resumeTracking;
  byId<HTMLInputElement>("fullscreen-toggle").checked = state.countFullscreen;
  byId<HTMLSelectElement>("theme-select").value = state.theme;
  applyTheme(state.theme);
  byId<HTMLButtonElement>("preview-button").disabled = !hasCardData;
  byId<HTMLButtonElement>("save-button").disabled = !hasCardData;
  byId<HTMLParagraphElement>("card-empty-message").hidden = hasCardData;
  if (!hasCardData) clearCardPreview();
  renderApps(day);
  renderPreferenceLists(state);
  renderWork(state);
}

const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
/** Light turquoise, dark blue, or whatever Windows uses; "system" follows changes live. */
function applyTheme(theme: AppState["theme"]): void {
  const dark = theme === "dark" || (theme === "system" && systemDark.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}
systemDark.addEventListener("change", () => {
  if (latestState) applyTheme(latestState.theme);
});

/**
 * The state arrives every few seconds while tracking. A list whose rows did not change is updated in
 * place, and one that did is rebuilt with the focus put back, so the keyboard never loses its place.
 */
const drawn = new WeakMap<HTMLElement, string>();
function rebuild(host: HTMLElement, rows: unknown, build: () => void): void {
  const signature = JSON.stringify([tr.locale, rows]);
  if (drawn.get(host) === signature) return;
  const active = document.activeElement;
  const focused = active instanceof HTMLElement && host.contains(active) ? active.dataset.focusKey : undefined;
  host.replaceChildren();
  build();
  drawn.set(host, signature);
  if (focused)
    Array.from(host.querySelectorAll<HTMLElement>("[data-focus-key]"))
      .find((item) => item.dataset.focusKey === focused)
      ?.focus();
}

function renderApps(day: DayAggregate): void {
  const host = byId<HTMLDivElement>("apps-list");
  const apps = Object.entries(day.apps)
    .filter(([, value]) => value.activeMs > 0)
    .sort((a, b) => b[1].activeMs - a[1].activeMs)
    .slice(0, 7);
  if (!apps.length) {
    rebuild(host, "empty", () => host.append(noApps()));
    return;
  }
  const rows = apps.map(([id, app]) => ({
    id,
    label: app.label,
    excluded: Object.hasOwn(latestState?.excludedApps ?? {}, id),
    hidden: Object.hasOwn(latestState?.hiddenApps ?? {}, id)
  }));
  rebuild(host, rows, () => host.append(...rows.map((row) => appRow(row.id, row.label, row.excluded, row.hidden))));
  const max = apps[0][1].activeMs;
  apps.forEach(([, app], index) => {
    const row = host.children[index];
    row.querySelector("progress")!.value = Math.max(3, (app.activeMs / max) * 100);
    row.querySelector(".app-time")!.textContent = duration(app.activeMs);
  });
}

function noApps(): HTMLDivElement {
  const empty = document.createElement("div");
  empty.className = "empty-state";
  const icon = document.createElement("span");
  icon.textContent = "☁️";
  icon.setAttribute("aria-hidden", "true");
  const title = document.createElement("p");
  title.textContent = t("apps.emptyTitle");
  const note = document.createElement("small");
  note.textContent = t("apps.emptyNote");
  empty.append(icon, title, note);
  return empty;
}

function appRow(executableId: string, label: string, excluded: boolean, hidden: boolean): HTMLDivElement {
  const row = document.createElement("div");
  row.className = "app-row";
  const name = document.createElement("div");
  name.className = "app-name";
  name.textContent = label;
  const bar = document.createElement("div");
  bar.className = "app-bar";
  const fill = document.createElement("progress");
  fill.max = 100;
  fill.setAttribute("aria-label", t("apps.barAria", { app: label }));
  bar.append(fill);
  const time = document.createElement("div");
  time.className = "app-time";
  const actions = document.createElement("div");
  actions.className = "app-actions";
  const exclude = makeActionButton(t(excluded ? "apps.include" : "apps.exclude"), async () => {
    render(await window.pcWrapped.setExcludedApp(executableId, label, !excluded));
    showNotice(t(excluded ? "notice.included" : "notice.excluded", { app: label }));
  });
  exclude.dataset.focusKey = `${executableId}:exclude`;
  const hide = makeActionButton(t(hidden ? "apps.show" : "apps.hide"), async () => {
    render(await window.pcWrapped.setHiddenOnCard(executableId, label, !hidden));
    showNotice(t(hidden ? "notice.shown" : "notice.hidden", { app: label }));
  });
  hide.dataset.focusKey = `${executableId}:hide`;
  actions.append(exclude, hide);
  row.append(name, bar, time, actions);
  return row;
}

function renderPreferenceLists(state: AppState): void {
  const excludedHost = byId<HTMLDivElement>("excluded-apps-list");
  const excludedEntries = Object.entries(state.excludedApps);
  rebuild(excludedHost, excludedEntries, () => drawExcluded(excludedHost, excludedEntries));
  // Hidden app settings are managed independently from tracking exclusions.
  const hiddenHost = byId<HTMLDivElement>("hidden-apps-list");
  const hiddenEntries = Object.entries(state.hiddenApps);
  rebuild(hiddenHost, hiddenEntries, () => drawHidden(hiddenHost, hiddenEntries));
}

function drawExcluded(excludedHost: HTMLElement, excludedEntries: [string, string][]): void {
  if (!excludedEntries.length) excludedHost.append(makeEmptyPreference(t("prefs.excludedEmpty")));
  for (const [id, label] of excludedEntries) {
    const row = preferenceRow(id, label);
    row.append(
      makeActionButton(t("prefs.reinclude"), async () => {
        const next = await window.pcWrapped.setExcludedApp(id, label, false);
        render(next);
        showNotice(t("notice.reincluded", { app: label }));
      }),
      makeActionButton(
        t("prefs.removePast"),
        async () => {
          const result = await window.pcWrapped.removeAppPastData(id);
          if (result.confirmed) {
            const next = await window.pcWrapped.getState();
            render(next);
            showNotice(t("notice.removed", { duration: duration(result.removedActiveMs), count: tr.number(result.removedDays) }));
          } else showNotice(t("notice.noneRemoved"));
        },
        true
      )
    );
    excludedHost.append(row);
  }
}

function drawHidden(hiddenHost: HTMLElement, hiddenEntries: [string, string][]): void {
  if (!hiddenEntries.length) hiddenHost.append(makeEmptyPreference(t("prefs.hiddenEmpty")));
  for (const [id, label] of hiddenEntries) {
    const row = preferenceRow(id, label);
    row.append(
      makeActionButton(t("apps.show"), async () => {
        const next = await window.pcWrapped.setHiddenOnCard(id, label, false);
        render(next);
        showNotice(t("notice.shown", { app: label }));
      })
    );
    hiddenHost.append(row);
  }
}

function preferenceRow(id: string, label: string): HTMLDivElement {
  const row = document.createElement("div");
  row.className = "preference-item";
  const text = document.createElement("div");
  text.className = "preference-label";
  const name = document.createElement("strong");
  name.textContent = label;
  const identifier = document.createElement("small");
  identifier.textContent = id;
  text.append(name, identifier);
  row.append(text);
  return row;
}

function makeEmptyPreference(text: string): HTMLParagraphElement {
  const empty = document.createElement("p");
  empty.className = "preference-empty";
  empty.textContent = text;
  return empty;
}

function makeActionButton(text: string, action: () => Promise<void>, danger = false): HTMLButtonElement {
  const button = document.createElement("button");
  button.className = danger ? "mini-button mini-danger" : "mini-button";
  button.type = "button";
  button.textContent = text;
  button.addEventListener(
    "click",
    () =>
      void action().catch((error: unknown) => {
        showNotice(error instanceof Error ? cleanError(error) : t("error.setting"));
      })
  );
  return button;
}

/** IPC errors arrive as "Error invoking remote method 'x': Error: message"; keep only the message. */
function cleanError(error: Error): string {
  return error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}

let noticeTimer = 0;
function showNotice(text: string): void {
  const notice = byId<HTMLDivElement>("action-notice");
  notice.textContent = text;
  notice.hidden = false;
  window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => (notice.hidden = true), 12_000);
}

function money(value: number, currency: string): string {
  const text = new Intl.NumberFormat(tr.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
  return `${text} ${currency}`.trim();
}

/** Suggestions only: any other sign or code can be typed as well. */
const CURRENCIES =
  "EUR USD GBP CHF JPY CNY INR CAD AUD NZD BRL MXN ARS CLP COP PLN CZK HUF RON BGN RSD MDL UAH TRY SEK NOK DKK ISK ILS AED SAR EGP MAD ZAR NGN KRW TWD HKD SGD THB IDR MYR PHP VND RUB KZT".split(
    " "
  );

/** The rate the way it is typed here: "120,50" or "120.50", with no thousands sign. */
function rateText(rate: number): string {
  const options = { minimumFractionDigits: rate % 1 ? 2 : 0, maximumFractionDigits: 2, useGrouping: false, numberingSystem: "latn" };
  return new Intl.NumberFormat(tr.locale, options).format(rate);
}

/** A field being typed in keeps what is in it; any other follows the saved settings. */
function follow(field: HTMLInputElement | HTMLSelectElement, value: string): void {
  if (document.activeElement !== field) field.value = value;
}

/** Hours per client: the totals, and beside them the apps with a box for the client's name. */
function renderWork(state: AppState): void {
  const { report, projects, rate, currency, range } = state.work;
  follow(byId<HTMLSelectElement>("work-range"), range);
  const rateField = byId<HTMLInputElement>("work-rate");
  if (rateField.getAttribute("aria-invalid") !== "true") follow(rateField, rate ? rateText(rate) : "");
  follow(byId<HTMLInputElement>("work-currency"), currency);
  byId<HTMLButtonElement>("work-save").disabled = report.minutes === 0;

  const totals = byId("work-totals");
  rebuild(totals, [report.projects, rate, currency], () => {
    if (!report.projects.length) {
      const empty = document.createElement("p");
      empty.className = "work-empty";
      empty.textContent = t("work.empty");
      totals.append(empty);
    }
    const line = (label: string, minutes: number, amount: number, className: string): void => {
      const row = document.createElement("div");
      row.className = className;
      const name = document.createElement("span");
      name.textContent = label;
      const time = document.createElement("strong");
      time.textContent = duration(minutes * 60_000);
      row.append(name, time);
      if (rate) {
        const price = document.createElement("b");
        price.textContent = money(amount, currency);
        row.append(price);
      }
      totals.append(row);
    };
    for (const project of report.projects) line(project.name, project.minutes, project.amount, "work-total");
    if (report.projects.length > 1) line(t("work.total"), report.minutes, report.amount, "work-total work-sum");
  });

  const currencies = byId("work-currencies");
  rebuild(currencies, CURRENCIES, () => {
    const named = new Intl.DisplayNames([tr.locale], { type: "currency" });
    currencies.append(...CURRENCIES.map((code) => new Option(`${code} – ${named.of(code)}`, code)));
  });

  const names = [...new Set(Object.values(projects))];
  const suggestions = byId("work-projects");
  rebuild(suggestions, names, () => suggestions.append(...names.map((name) => new Option(name, name))));

  const list = byId("work-apps");
  const rows = report.apps.map((app) => [app.id, app.label] as const);
  // While a name is being typed the rows stay where they are; the next refresh puts them in order.
  if (!list.contains(document.activeElement)) rebuild(list, rows, () => list.append(...rows.map(([id, label]) => workApp(id, label))));
  for (const input of Array.from(list.querySelectorAll("input"))) {
    const app = report.apps.find((item) => item.id === input.dataset.focusKey);
    if (!app) continue;
    input.parentElement!.querySelector("small")!.textContent = duration(app.activeMs);
    follow(input, app.project);
  }
}

function workApp(id: string, label: string): HTMLLabelElement {
  const row = document.createElement("label");
  row.className = "work-app";
  const name = document.createElement("span");
  name.textContent = label;
  const input = document.createElement("input");
  input.type = "text";
  input.maxLength = 60;
  input.placeholder = t("work.project");
  input.setAttribute("list", "work-projects");
  input.setAttribute("aria-label", `${label}: ${t("work.project")}`);
  input.dataset.focusKey = id;
  input.addEventListener("change", () => saveWork(() => window.pcWrapped.setWorkProject(id, input.value)));
  row.append(name, document.createElement("small"), input);
  return row;
}

function saveWork(change: () => Promise<AppState>): void {
  showWorkMessage("");
  void change()
    .then(render)
    .catch((error: unknown) => showWorkMessage(error instanceof Error ? cleanError(error) : t("error.setting")));
}

let savedReportPath = "";
function showWorkMessage(text: string, path = ""): void {
  savedReportPath = path;
  byId("work-message").textContent = text;
  byId("work-folder").hidden = !path;
}

byId("work-range").addEventListener("change", (event) => {
  const range = (event.currentTarget as HTMLSelectElement).value as WorkRange;
  saveWork(() => window.pcWrapped.setWorkOptions({ range }));
});
byId("work-rate").addEventListener("change", (event) => {
  const field = event.currentTarget as HTMLInputElement;
  // "12,50" and "12.50" are both fine; anything unclear is marked instead of guessed.
  const text = field.value.trim().replace(",", ".");
  const valid = /^(\d{1,6}(\.\d{1,2})?)?$/.test(text);
  field.setAttribute("aria-invalid", String(!valid));
  if (valid) saveWork(() => window.pcWrapped.setWorkOptions({ rate: Number(text) }));
});
byId("work-currency").addEventListener("change", (event) => {
  const currency = (event.currentTarget as HTMLInputElement).value;
  saveWork(() => window.pcWrapped.setWorkOptions({ currency }));
});
byId("work-save").addEventListener("click", () => {
  void window.pcWrapped
    .saveWorkReport()
    .then((path) => {
      if (path) showWorkMessage(t("card.savedAt", { path }), path);
    })
    .catch((error: unknown) => showWorkMessage(error instanceof Error ? cleanError(error) : t("error.setting")));
});
byId("work-folder").addEventListener("click", () => void window.pcWrapped.showSavedFile(savedReportPath).catch(() => undefined));
byId("card-folder").addEventListener("click", () => {
  if (savedCardPath) void window.pcWrapped.showSavedFile(savedCardPath).catch(() => undefined);
});
// The card on screen has to be the one that is shared, so another shape starts over.
byId("card-format").addEventListener("change", () => clearCardPreview());

byId("tracking-button").addEventListener("click", () => {
  void (async () => {
    render(await window.pcWrapped.setTracking(!latestState?.tracking));
  })().catch((error: unknown) => showNotice(error instanceof Error ? cleanError(error) : t("error.tracking")));
});
byId("startup-toggle").addEventListener("change", (event) => {
  void window.pcWrapped
    .setStartAtLogin((event.currentTarget as HTMLInputElement).checked)
    .catch((error: unknown) => showNotice(error instanceof Error ? cleanError(error) : t("error.setting")));
});
byId<HTMLSelectElement>("theme-select").addEventListener("change", (event) => {
  const value = (event.currentTarget as HTMLSelectElement).value;
  if (value !== "light" && value !== "dark" && value !== "system") return;
  applyTheme(value);
  void window.pcWrapped
    .setTheme(value)
    .then(render)
    .catch((error: unknown) => showNotice(error instanceof Error ? cleanError(error) : t("error.setting")));
});
byId<HTMLSelectElement>("language-select").addEventListener("change", (event) => {
  const choice = (event.currentTarget as HTMLSelectElement).value;
  void window.pcWrapped
    .setLanguage(choice)
    .then(applyI18n)
    .catch((error: unknown) => showNotice(error instanceof Error ? cleanError(error) : t("error.setting")));
});
for (const [id, setting] of [
  ["resume-toggle", "resumeTracking"],
  ["fullscreen-toggle", "countFullscreen"]
] as const) {
  byId(id).addEventListener("change", (event) => {
    void window.pcWrapped
      .setToggle(setting, (event.currentTarget as HTMLInputElement).checked)
      .then(render)
      .catch((error: unknown) => showNotice(error instanceof Error ? cleanError(error) : t("error.setting")));
  });
}
byId("export-csv-button").addEventListener("click", () => {
  void (async () => {
    const saved = await window.pcWrapped.exportHistoryCsv();
    showNotice(saved ? t("notice.csvExported", { path: saved }) : t("notice.csvEmpty"));
  })().catch((error: unknown) => showNotice(error instanceof Error ? cleanError(error) : t("error.csv")));
});
byId("delete-button").addEventListener("click", () => {
  void (async () => {
    await window.pcWrapped.deleteHistory();
    render(await window.pcWrapped.getState());
  })().catch((error: unknown) => showNotice(error instanceof Error ? cleanError(error) : t("error.delete")));
});
byId("create-card-button").addEventListener("click", () => {
  const section = byId<HTMLElement>("card-section");
  section.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  section.focus({ preventScroll: true });
});
byId("settings-button").addEventListener("click", () => {
  const section = byId<HTMLElement>("settings-section");
  section.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  section.focus({ preventScroll: true });
});
const periodButtons = Array.from(document.querySelectorAll<HTMLButtonElement>(".period-button"));
// Tabs follow the ARIA pattern: one tab in the Tab order, arrow keys and Home/End move between them.
periodButtons.forEach((button, index) =>
  button.addEventListener("keydown", (event) => {
    const last = periodButtons.length - 1;
    const next =
      event.key === "ArrowRight"
        ? index === last
          ? 0
          : index + 1
        : event.key === "ArrowLeft"
          ? index === 0
            ? last
            : index - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : -1;
    if (next < 0) return;
    event.preventDefault();
    periodButtons[next].focus();
    periodButtons[next].click();
  })
);
periodButtons.forEach((button) =>
  button.addEventListener("click", () => {
    clearCardPreview();
    period = isRecapPeriod(button.dataset.period) ? button.dataset.period : "day";
    periodButtons.forEach((item) => {
      item.classList.toggle("active", item === button);
      item.setAttribute("aria-selected", String(item === button));
      item.tabIndex = item === button ? 0 : -1;
    });
    byId("recap").setAttribute("aria-labelledby", button.id);
    updateInterruptionCopy();
    if (latestState) render(latestState);
  })
);

async function previewCard(): Promise<void> {
  byId<HTMLParagraphElement>("card-error").hidden = true;
  if (!latestState || currentData(latestState).stats.totalActiveMs <= 0) {
    byId<HTMLParagraphElement>("card-empty-message").hidden = false;
    return;
  }
  const format = byId<HTMLSelectElement>("card-format").value as "story" | "square";
  const dataUrl = await window.pcWrapped.previewCard(format, period);
  const previewBlob = pngDataUrlToBlob(dataUrl);
  const nextUrl = URL.createObjectURL(previewBlob);
  const image = byId<HTMLImageElement>("card-preview");
  image.onerror = () => {
    clearCardPreview();
    showNotice(t("error.previewShow"));
  };
  image.src = nextUrl;
  if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
  previewObjectUrl = nextUrl;
  byId("preview-wrap").hidden = false;
  byId("export-message").textContent = t(format === "story" ? "card.storyInfo" : "card.squareInfo");
  byId("card-folder").hidden = true;
  previewedSignature = `${format}:${period}`;
  refreshShareRow();
}

/**
 * Sharing is offered only for the card the user previewed and saved: a card has to be seen before
 * it can leave the app, and the file handed to the share route is the PNG this app just wrote.
 */
function refreshShareRow(): void {
  const currentSignature = `${byId<HTMLSelectElement>("card-format").value}:${period}`;
  const canShare = Boolean(savedCardPath) && previewedSignature === currentSignature;
  byId<HTMLDivElement>("share-row").hidden = !canShare;
  if (!canShare) byId("share-message").textContent = "";
}

async function shareCard(target: ShareTarget): Promise<void> {
  if (!savedCardPath) {
    byId("share-message").textContent = t("share.saveFirst");
    return;
  }
  const format = byId<HTMLSelectElement>("card-format").value as "story" | "square";
  const outcome = await window.pcWrapped.shareCard(target, format, period, savedCardPath);
  byId("share-message").textContent = outcome.message;
}

document.querySelectorAll<HTMLButtonElement>(".share-button").forEach((button) =>
  button.addEventListener("click", () => {
    const target = button.dataset.share as ShareTarget | undefined;
    if (!target) return;
    void shareCard(target).catch((error: unknown) => {
      byId("share-message").textContent = error instanceof Error ? cleanError(error) : t("share.openFailed");
    });
  })
);
byId("preview-button").addEventListener("click", () => {
  void previewCard().catch((error: unknown) => showCardError(error, t("error.preview")));
});
byId("save-button").addEventListener("click", () => {
  void saveCard().catch((error: unknown) => showCardError(error, t("error.save")));
});
function showCardError(error: unknown, fallback: string): void {
  const message = byId<HTMLParagraphElement>("card-error");
  message.textContent = error instanceof Error ? cleanError(error) : fallback;
  message.hidden = false;
}
async function saveCard(): Promise<void> {
  if (!latestState || currentData(latestState).stats.totalActiveMs <= 0) return;
  const format = byId<HTMLSelectElement>("card-format").value as "story" | "square";
  const saved = await window.pcWrapped.exportCard(format, period);
  if (saved) {
    savedCardPath = saved;
    await previewCard();
    // After the preview, which writes its own message in the same place.
    byId("export-message").textContent = t("card.savedAt", { path: saved });
    byId("card-folder").hidden = false;
    refreshShareRow();
  }
}

window.addEventListener("beforeunload", () => {
  clearCardPreview();
});

function clearCardPreview(): void {
  if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
  previewObjectUrl = undefined;
  previewedSignature = "";
  savedCardPath = null;
  byId<HTMLImageElement>("card-preview").removeAttribute("src");
  byId<HTMLDivElement>("preview-wrap").hidden = true;
  byId<HTMLDivElement>("share-row").hidden = true;
  byId("share-message").textContent = "";
}

window.pcWrapped.onI18n(applyI18n);
// Language first, so the first paint is already in the reader's language. State pushed by the app before
// that would show the names of the texts instead of the texts.
void window.pcWrapped
  .getI18n()
  .then(applyI18n)
  .catch(() => undefined)
  .then(() => {
    window.pcWrapped.onState(render);
    return window.pcWrapped.getState();
  })
  .then(render);
