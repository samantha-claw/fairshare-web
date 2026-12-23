// #513: the reader behind `tests/direction-expressions.test.ts`.
//
// #505 put the one place where a locale becomes a direction: `directionFor(locale)` in
// `lib/direction.ts`, used by `<html dir>` in `app/layout.tsx` and by the Radix `DirectionProvider` in
// `app/[locale]/layout.tsx`. Two expressions that agree today drift the first time one changes, which
// is the defect #503 fixed: the Radix Selects laid out LTR inside an RTL page because the provider and
// the document were decided separately.
//
// The rule this reader enforces is deliberately narrow: a conditional whose two branches are the
// string literals `"rtl"` and `"ltr"` is a direction decision written by hand. It does not touch
// `locale === "ar"` on its own, because in this tree that comparison is almost always a locale choice
// - `ar-SA`/`en-US` date locales, `ar-EG` numbers, which legal copy to render, Arabic strings in
// `lib/utils.ts` - and sweeping those into `directionFor` would be a bug dressed as a tidy-up. It also
// does not read `lib/`, where `directionFor`'s own body legitimately contains the pair.
import ts from "typescript";

export type Source = { path: string; text: string };

export type DirectionExpression = {
  file: string;
  line: number;
  column: number;
  /** The conditional as written, collapsed to one line, for the failure message. */
  text: string;
};

const DIRECTIONS = new Set(["rtl", "ltr"]);

function directionLiteral(node: ts.Node): string | null {
  if (ts.isStringLiteralLike(node) && DIRECTIONS.has(node.text)) return node.text;
  return null;
}

/** A conditional that answers with `"rtl"` on one side and `"ltr"` on the other. */
function isDirectionConditional(node: ts.ConditionalExpression): boolean {
  const whenTrue = directionLiteral(node.whenTrue);
  const whenFalse = directionLiteral(node.whenFalse);
  return whenTrue !== null && whenFalse !== null && whenTrue !== whenFalse;
}

export function scanDirectionExpressions(sources: Source[]): DirectionExpression[] {
  const found: DirectionExpression[] = [];

  for (const source of sources) {
    const scriptKind = source.path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const file = ts.createSourceFile(source.path, source.text, ts.ScriptTarget.Latest, true, scriptKind);

    const visit = (node: ts.Node) => {
      if (ts.isConditionalExpression(node) && isDirectionConditional(node)) {
        const { line, character } = file.getLineAndCharacterOfPosition(node.getStart(file));
        found.push({
          file: source.path,
          line: line + 1,
          column: character + 1,
          text: node.getText(file).replace(/\s+/g, " "),
        });
      }
      // The callback returns nothing: `forEachChild` stops at the first child whose callback returns
      // a truthy value, which is how #502's reader briefly lost the tail of every template literal.
      ts.forEachChild(node, (child) => {
        visit(child);
      });
    };

    visit(file);
  }

  return found.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column);
}

/** `file:line`, the key an allowlist entry uses. */
export function expressionKey(hit: DirectionExpression): string {
  return `${hit.file}:${hit.line}`;
}
