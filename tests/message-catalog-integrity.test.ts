import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createTranslator } from "next-intl";
import { describe, expect, it, vi } from "vitest";

const dir = resolve(process.cwd(), "messages");
const files = readdirSync(dir).filter((file) => file.endsWith(".json"));
const read = (file: string) => JSON.parse(readFileSync(resolve(dir, file), "utf8"));

function flatten(messages: Record<string, unknown>, base = ""): [string, unknown][] {
  return Object.entries(messages).flatMap(([key, value]) => {
    const path = base ? `${base}.${key}` : key;
    return value && typeof value === "object" && !Array.isArray(value)
      ? flatten(value as Record<string, unknown>, path)
      : [[path, value]] as [string, unknown][];
  });
}

describe("message catalogs", () => {
  it.each(files)("keeps %s complete and valid ICU", (file) => {
    const messages = read(file);
    const entries = flatten(messages);
    expect(entries.map(([path]) => path).sort()).toEqual(flatten(read("en.json")).map(([path]) => path).sort());
    const onError = vi.fn();
    const t = createTranslator({ locale: file.slice(0, -5), messages, onError });
    // Rich formatting accepts both plain messages and messages with named tags.
    const dummy = new Proxy({}, { get: (_target, key) => key === "toString" ? undefined : 5 });
    for (const [path, value] of entries) {
      expect(typeof value, path).toBe("string");
      expect((value as string).trim(), path).not.toBe("");
      onError.mockClear();
      t.rich(path, dummy);
      expect(onError.mock.calls.filter(([error]) => error.code === "INVALID_MESSAGE"), path).toEqual([]);
    }
  });

  it.each([
    ["pendingRequests.minutesAgo", "m", ["منذ دقيقة", "منذ دقيقتين", "منذ 5 دقائق"]],
    ["time.hoursAgo", "hours", ["منذ ساعة", "منذ ساعتين", "منذ 5 ساعات"]],
    ["overviewWidget.daysAgo", "days", ["منذ يوم", "منذ يومين", "منذ 5 أيام"]],
  ] as const)("renders the Arabic forms for %s", (path, variable, expected) => {
    const t = createTranslator({ locale: "ar", messages: read("ar.json") });
    expect([1, 2, 5].map((n) => t(path, { [variable]: n }))).toEqual(expected);
  });
});
