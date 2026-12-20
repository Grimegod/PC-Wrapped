// The hours report as a printable page. Electron-free: main.ts turns it into a PDF.
import type { Translator } from "../shared/i18n";
import type { WorkReport, WorkSettings } from "../shared/work";

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (text: string): string => text.replace(/[&<>"']/g, (c) => ENTITIES[c]);

const STYLE = `
body{font:14px/1.5 "Segoe UI","Leelawadee UI","Yu Gothic UI","Malgun Gothic","Microsoft YaHei UI",sans-serif;color:#17343a;margin:0}
h1{font-size:25px;margin:0}header p{color:#4f6b70;margin:3px 0 0}
section{margin-top:28px}h2{font-size:17px;margin:0 0 8px;overflow-wrap:anywhere}
table{width:100%;border-collapse:collapse}th,td{text-align:start;padding:6px 2px;border-bottom:1px solid #dbe9e8}
th{font-size:12px;color:#4f6b70}.n{text-align:end;font-variant-numeric:tabular-nums}tr{break-inside:avoid}
tfoot{display:table-row-group}tfoot td{border:0;border-top:2px solid #0b6f67;font-weight:700;vertical-align:top}tfoot span{font-weight:400}
.grand{display:flex;justify-content:space-between;margin:30px 0 0;padding:13px 16px;background:#e2f7f5;border-radius:10px;font-size:17px}
footer{margin-top:30px;color:#4f6b70;font-size:12px}`;

/** "2026-12-20" → the date as the reader's language writes it. */
function dateText(key: string, locale: string): string {
  const [year, month, day] = key.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(year, month - 1, day));
}

/** App names are left out on purpose: the page is meant for someone else's eyes. */
export function reportHtml(report: WorkReport, settings: WorkSettings, tr: Translator): string {
  const text = (key: string): string => escape(tr.t(key));
  const date = (key: string): string => escape(dateText(key, tr.locale));
  const time = (minutes: number): string => escape(tr.duration(minutes * 60_000));
  const numbers = new Intl.NumberFormat(tr.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = (value: number): string => escape(`${numbers.format(value)} ${settings.currency}`.trim());
  const priced = settings.rate > 0;

  const sections = report.projects.map((project) => {
    const rows = report.days
      .filter((day) => day.name === project.name)
      .map((day) => `<tr><td>${date(day.date)}</td><td class="n">${time(day.minutes)}</td></tr>`);
    const price = priced ? `<br><span>× ${money(settings.rate)} = ${money(project.amount)}</span>` : "";
    return `<section><h2>${escape(project.name)}</h2><table>
<thead><tr><th>${text("work.date")}</th><th class="n">${text("metric.appTime")}</th></tr></thead>
<tbody>${rows.join("")}</tbody>
<tfoot><tr><td>${text("work.total")}</td><td class="n">${time(project.minutes)}${price}</td></tr></tfoot></table></section>`;
  });
  const grand =
    report.projects.length > 1
      ? `<p class="grand"><span>${text("work.total")}</span><b>${time(report.minutes)}${priced ? ` · ${money(report.amount)}` : ""}</b></p>`
      : "";
  return `<!doctype html><html lang="${escape(tr.locale)}" dir="${tr.dir}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${text("work.title")}</title><style>${STYLE}</style></head><body>
<header><h1>${text("work.title")}</h1><p>${date(report.from)} – ${date(report.to)}</p></header>
${sections.join("\n")}${grand}<footer>${text("work.footer")}</footer></body></html>`;
}
