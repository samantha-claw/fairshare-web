// #502: the reader behind `tests/direction-utilities.test.ts`.
//
// A physical-direction utility - `pl-10`, `left-0`, `text-right`, `border-l`, `rounded-r` - names a
// side of the screen. In an LTR page it is right; in an RTL page it is backwards, and nothing in this
// repo could see one: #497, #498 and #499 were each found by eye, and #501's reviewer reverted the
// activity rail's six logical classes (`ps-10`, `start-[18px]`, `start-0`) and the whole suite stayed
// green. That is the defect this reader exists to make visible.
//
// It reads the files with the TypeScript parser rather than with a regex over the text, for the reason
// #494's translation reader does: a class is not a substring. `rounded-lg` begins with `rounded-l`,
// `example-pl-thing` contains `pl-`, and a class chosen through `cn()` or a template literal is still
// a class. #494's first version invented seven offenders by reading text instead of syntax, and a
// guard with false positives is a guard someone switches off within a week.
//
// The boundary this reader does NOT cross: a `locale === "ar"` expression is usually not a direction.
// In this tree it is almost always a locale choice - `ar-SA`/`en-US` date locales, `ar-EG` numbers,
// which legal copy to render, Arabic strings in `lib/utils.ts` - and sweeping those into
// `directionFor` would be a bug dressed as a tidy-up. Only utilities are read here.
import ts from "typescript";

export type Source = { path: string; text: string };

export type DirectionHit = {
  file: string;
  line: number;
  column: number;
  /** The utility exactly as written, including its variant prefixes and negative sign. */
  token: string;
  /** What the utility names, for the failure message. */
  names: string;
  /**
   * True when the class sits inside a JSX element carrying `dir="ltr"`, where a physical side is
   * correct rather than a bug: an `@handle` in an otherwise RTL page is exactly that. These are
   * reported, never failed.
   */
  insideExplicitLtr: boolean;
};

type Family = { pattern: RegExp; names: string };

const FAMILIES: Family[] = [
  { pattern: /^(?:pl|pr|ml|mr)-/, names: "padding or margin on one side" },
  { pattern: /^(?:left|right)-/, names: "inset on one side" },
  { pattern: /^text-(?:left|right)$/, names: "text alignment on one side" },
  { pattern: /^border-[lr](?:-|$)/, names: "border on one side" },
  { pattern: /^rounded-[lr](?:-|$)/, names: "corner rounding on one side" },
  // #529: the four corner radii are the same defect one corner further in. `rounded-tl` is physical in
  // exactly the way `rounded-l` is, and the guard could not name it, so a sweep that converted a
  // bracket's border left its radius behind and passed. `rounded-t`/`rounded-b` are not sides and must
  // stay silent, as must the logical `rounded-s`/`rounded-e` and `rounded-ss`/`se`/`es`/`ee`.
  { pattern: /^rounded-(?:tl|tr|bl|br)(?:-|$)/, names: "corner rounding on one side" },
];

/** The class attributes and helpers this repo builds class strings with. */
const CLASS_ATTRIBUTES = new Set(["className", "class"]);
const CLASS_HELPERS = new Set(["cn", "clsx", "classNames", "cx", "twMerge", "cva"]);

/**
 * Which side a class names, or `null` when it names none.
 *
 * Variants (`md:`, `hover:`, `[&>video]:`) and a negative sign (`-left-32`) do not change which side
 * a utility names, so both are stripped before the match. Nothing else is: `rounded-lg` must not read
 * as `rounded-l`, and `pl-` must not match inside `example-pl-thing`.
 */
export function physicalDirectionUtility(token: string): string | null {
  const base = token.split(":").pop()!.replace(/^!/, "").replace(/^-/, "");
  if (!base) return null;
  for (const family of FAMILIES) if (family.pattern.test(base)) return family.names;
  return null;
}

function hasExplicitLtr(opening: ts.JsxOpeningElement | ts.JsxSelfClosingElement): boolean {
  return opening.attributes.properties.some(
    (property) =>
      ts.isJsxAttribute(property) &&
      property.name.getText() === "dir" &&
      property.initializer !== undefined &&
      ts.isStringLiteral(property.initializer) &&
      property.initializer.text === "ltr"
  );
}

function isClassAttribute(node: ts.JsxAttribute): boolean {
  return CLASS_ATTRIBUTES.has(node.name.getText());
}

function isClassHelperCall(node: ts.CallExpression): boolean {
  return ts.isIdentifier(node.expression) && CLASS_HELPERS.has(node.expression.text);
}

/** `className: "..."` in a variants object that is not already inside a `cva(...)` call. */
function isClassProperty(node: ts.PropertyAssignment): boolean {
  const name = ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) ? node.name.text : "";
  return CLASS_ATTRIBUTES.has(name);
}

/**
 * A piece of class text: a plain string, or one of the three template pieces (`\`pl-2 ${x}\`` is a head,
 * a middle and a tail). The parser gives them different types and all three carry `.text`.
 */
type ClassText = ts.StringLiteralLike | ts.TemplateLiteralLikeNode;

/**
 * Every class string in a subtree: plain literals, template literals, and the literals inside their
 * expressions, so `cn("base", on && "pl-2", isRtl ? "text-left" : "text-right")` yields all four.
 */
function classLiterals(node: ts.Node, found: ClassText[] = []): ClassText[] {
  if (ts.isStringLiteralLike(node)) found.push(node);
  else if (ts.isTemplateExpression(node)) {
    found.push(node.head);
    for (const span of node.templateSpans) found.push(span.literal);
  }
  // The callback must return nothing: `forEachChild` stops at the first child whose callback returns a
  // truthy value, and `classLiterals` returns the array it collected.
  ts.forEachChild(node, (child) => {
    classLiterals(child, found);
  });
  return found;
}

export function scanDirectionUtilities(sources: Source[]): DirectionHit[] {
  const hits: DirectionHit[] = [];

  for (const source of sources) {
    const scriptKind = source.path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const file = ts.createSourceFile(source.path, source.text, ts.ScriptTarget.Latest, true, scriptKind);
    const lineOf = (position: number) => file.getLineAndCharacterOfPosition(position);

    const record = (literal: ClassText, insideExplicitLtr: boolean) => {
      for (const token of literal.text.split(/\s+/)) {
        if (!token) continue;
        const names = physicalDirectionUtility(token);
        if (!names) continue;
        const { line, character } = lineOf(literal.getStart(file));
        hits.push({ file: source.path, line: line + 1, column: character + 1, token, names, insideExplicitLtr });
      }
    };

    const visit = (node: ts.Node, insideExplicitLtr: boolean) => {
      let ltr = insideExplicitLtr;
      if (ts.isJsxElement(node)) ltr = ltr || hasExplicitLtr(node.openingElement);
      else if (ts.isJsxSelfClosingElement(node)) ltr = ltr || hasExplicitLtr(node);

      if (ts.isJsxAttribute(node) && isClassAttribute(node) && node.initializer) {
        for (const literal of classLiterals(node.initializer)) record(literal, ltr);
      } else if (ts.isCallExpression(node) && isClassHelperCall(node)) {
        for (const argument of node.arguments) for (const literal of classLiterals(argument)) record(literal, ltr);
      } else if (ts.isPropertyAssignment(node) && isClassProperty(node)) {
        for (const literal of classLiterals(node.initializer)) record(literal, ltr);
      }

      ts.forEachChild(node, (child) => visit(child, ltr));
    };

    visit(file, false);
  }

  // A `cn(...)` call inside a `className` is reached twice - once as the attribute's initializer, once
  // as a class helper - so the same literal is recorded on both paths. The class is one occurrence.
  const seen = new Set<string>();
  const unique = hits.filter((hit) => {
    const key = `${hit.file}:${hit.line}:${hit.column}:${hit.token}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return unique.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.token.localeCompare(b.token));
}

/** `file:token`, the key an allowlist entry uses so a copy of the same class in a new file still fails. */
export function hitKey(hit: DirectionHit): string {
  return `${hit.file}:${hit.token}`;
}
