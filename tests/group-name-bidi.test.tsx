// @vitest-environment node
// #475: a Latin group name with a bracket, rendered in the Arabic UI, put the bracket at the wrong end
// of the name - `[E2E] UI check 23 Dec` read `UI check 23 Dec [E2E]` in the group header and in the
// type-to-confirm sentence. The bracket is a neutral character, so inside an RTL paragraph it takes
// the paragraph's direction and resolves to the far side of the Latin run.
//
// Two render sites, two mechanisms, because they are different kinds of thing: the header holds the
// name in an element, so `<bdi>` isolates the run; the confirm sentence interpolates the name into a
// plain string, so the isolate characters U+2068 (FSI)/U+2069 (PDI) do it.
//
// What this file can and cannot prove: jsdom has no bidi engine, so neither site's glyph order is
// observable here. The order is measured in a browser and shown in the PR capture. What is pinned here
// is that each site still applies its isolation, and that the Arabic sentence it is applied to is the
// shape the fix assumes - a guard that fails when either mechanism is removed.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const FSI = "\u2068";
const PDI = "\u2069";
const NAME = "[E2E] UI check 23 Dec";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const ar = JSON.parse(read("messages/ar.json"));
const en = JSON.parse(read("messages/en.json"));

const fill = (tpl: string, values: Record<string, string>) =>
  tpl.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole);

describe("#475 a Latin group name keeps its own direction inside the Arabic UI", () => {
  it("isolates the name in the confirm sentence", () => {
    const modal = read("app/[locale]/dashboard/groups/[id]/_components/settings-modal.tsx");

    // The interpolated value carries an isolate pair around the name. Written as the escape sequences
    // the source uses, so a bare `${group.name}` - the defect - does not match. Either isolate opener
    // is accepted: FSI (U+2068) resolves by the run's first strong character and LRI (U+2066) forces
    // left-to-right, and this guard is about the name being isolated at all, not which opener was
    // chosen - FSI is what ships because it leaves an Arabic name alone.
    expect(modal).toMatch(/name: `\\u206[68]\$\{group\.name\}\\u2069`/);
    expect(modal).not.toMatch(/typeToConfirm",\s*\{\s*name:\s*`?\$\{group\.name\}`?\s*\}/);
  });

  it("isolates the name in the group header", () => {
    const page = read("app/[locale]/dashboard/groups/[id]/page.tsx");

    expect(page).toContain("<bdi>{data.group.name}</bdi>");
    // The heading keeps the paragraph's direction; `dir="auto"` was tried and rejected because it
    // also moves a Latin name to the left edge, which is a layout change #475 does not ask for.
    expect(page).not.toMatch(/<h1[^>]*\sdir="auto"/);
  });

  it("uses the Arabic sentence the fix assumes", () => {
    // The Arabic catalogue interpolates {name} in a quoted run inside an RTL sentence, which is why
    // the isolate has to be part of the interpolated value rather than around the whole string.
    const sentence = fill(ar.groupSettings.typeToConfirm, { name: `${FSI}${NAME}${PDI}` });

    expect(sentence).toContain(`${FSI}${NAME}${PDI}`);
    expect(sentence).toContain(`${FSI}[E2E]`);
    expect(sentence).toContain(`Dec${PDI}`);
    expect((sentence.match(new RegExp(FSI, "g")) ?? []).length).toBe(1);
    expect((sentence.match(new RegExp(PDI, "g")) ?? []).length).toBe(1);
  });

  it("leaves the English sentence alone", () => {
    const sentence = fill(en.groupSettings.typeToConfirm, { name: NAME });
    expect(sentence).toContain(`"${NAME}"`);
    expect(sentence).not.toContain(FSI);
  });
});
