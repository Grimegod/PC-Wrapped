import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyDay, pruneHistory } from "../src/shared/aggregation";
import { periodKeys, previousPeriodKeys } from "../src/shared/periods";
import { workKeys } from "../src/shared/work";

const noon = (year: number, month: number, day: number): number => new Date(year, month - 1, day, 12).getTime();

test("a leap year keeps all 366 days on 31 December, and no more", () => {
  const now = noon(2028, 12, 31);
  const keys = periodKeys("year", now);
  assert.equal(keys.length, 366);
  assert.ok(keys.includes("2028-02-29"));
  const history = Object.fromEntries([...keys, "2027-12-31"].map((key) => [key, emptyDay()]));
  const kept = pruneHistory(history, now);
  assert.equal(Object.keys(kept).length, 366);
  assert.ok("2028-01-01" in kept);
  assert.ok(!("2027-12-31" in kept));
});

test("ordinary days still keep 365 days", () => {
  for (const now of [noon(2028, 12, 30), noon(2027, 12, 31), noon(2029, 1, 1), noon(2028, 2, 29)]) {
    const history = Object.fromEntries(
      Array.from({ length: 400 }, (_, back) => {
        const d = new Date(now);
        d.setDate(d.getDate() - back);
        return [periodKeys("day", d.getTime())[0], emptyDay()];
      })
    );
    assert.equal(Object.keys(pruneHistory(history, now)).length, 365);
  }
});

test("29 February counts in the week, the month, the month before and the client hours", () => {
  assert.deepEqual(periodKeys("day", noon(2028, 2, 29)), ["2028-02-29"]);
  assert.ok(periodKeys("week", noon(2028, 3, 3)).includes("2028-02-29"));
  assert.equal(periodKeys("month", noon(2028, 2, 29)).length, 29);
  assert.equal(previousPeriodKeys("month", noon(2028, 3, 31)).length, 29);
  assert.equal(workKeys("lastMonth", noon(2028, 3, 5)).length, 29);
  assert.equal(workKeys("lastMonth", noon(2027, 3, 5)).length, 28);
});
