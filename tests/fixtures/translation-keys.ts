// #494: the reader behind `tests/translation-keys.test.ts`.
//
// The question is narrow: does every key the code asks a translator for exist in both catalogues? A
// missing key is not a build error and not a runtime throw - next-intl renders the key path itself -
// so it survives review and only shows up as `expensesTab.clearSearch` on screen or in a screen
// reader. #480, #491 and #492 were all that defect.
//
// It reads the files with the TypeScript parser rather than with regular expressions. A regex cannot
// tell a translator from a same-named parameter or prop, and this tree has both: `recent-activity-feed`
// and `activity-log` pass `t` into a helper, and `all-expenses-modal` takes a `t` typed as another
// namespace's translator. Matching those against the file's own `useTranslations(...)` binding invented
// nine missing keys that are not missing. The parser knows the scope, so the reader does too.
import ts from "typescript";

export type TranslationCall = { file: string; line: number; namespace: string; key: string };
export type SkippedKey = { file: string; line: number; reason: string };

export type ScanResult = {
  bindings: number;
  calls: TranslationCall[];
  skipped: SkippedKey[];
};

const TRANSLATOR_FACTORIES = new Set(["useTranslations", "getTranslations"]);

/**
 * The names a parameter binding introduces. A destructured parameter is the common case here -
 * `function SplitBadge({ type, t }: ...)` takes a translator as a property - and treating it as a
 * plain identifier would leave `t` pointing at whatever the file's own scope bound.
 */
function boundNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((element) => (ts.isOmittedExpression(element) ? [] : boundNames(element.name)));
}

/**
 * The namespace a `useTranslations(...)` / `getTranslations(...)` call binds. `undefined` means the
 * call is not a translator at all; `null` means it is one whose namespace cannot be read here, which
 * is bound anyway so its calls are reported as skipped rather than silently dropped.
 */
function translatorNamespace(node: ts.Expression): string | null | undefined {
  // `const t = await getTranslations(...)`, which is how every server component binds one.
  if (ts.isAwaitExpression(node)) return translatorNamespace(node.expression);
  if (!ts.isCallExpression(node)) return undefined;
  const callee = node.expression;
  if (!ts.isIdentifier(callee) || !TRANSLATOR_FACTORIES.has(callee.text)) return undefined;
  const arg = node.arguments[0];
  // No argument means the root namespace, which is "" and not the same as "no translator".
  if (!arg) return "";
  if (ts.isStringLiteral(arg)) return arg.text;
  // `getTranslations({ locale, namespace: "meta" })`, the server form `lib/page-metadata.ts` uses.
  // Reading it as the root would resolve its keys against the wrong place, and a key that happens to
  // exist at the root would pass while the one under `meta` was missing.
  if (ts.isObjectLiteralExpression(arg)) {
    for (const property of arg.properties) {
      if (
        ts.isPropertyAssignment(property) &&
        ts.isIdentifier(property.name) &&
        property.name.text === "namespace"
      ) {
        return ts.isStringLiteral(property.initializer) ? property.initializer.text : null;
      }
    }
    // `{ locale }` with no namespace: the root, as above.
    return "";
  }
  return null;
}

/**
 * Every key asked for through a translator bound in the same scope, plus the ones that could not be
 * read statically. `skipped` is reported rather than dropped: a caller that wants to fail closed can
 * assert on it.
 */
export function collectTranslationCalls(sources: { path: string; text: string }[]): ScanResult {
  const calls: TranslationCall[] = [];
  const skipped: SkippedKey[] = [];
  let bindings = 0;

  for (const { path, text } of sources) {
    const kind = path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.ES2020, true, kind);

    // One map per scope. A value of `null` means the name is taken by something that is not a
    // translator we can resolve - a parameter, or a translator handed in from outside - so calls
    // through it are skipped instead of being attributed to the file's own binding.
    const scopes: Map<string, string | null>[] = [new Map()];

    const lookup = (name: string): string | null | undefined => {
      for (let i = scopes.length - 1; i >= 0; i--) {
        const scope = scopes[i];
        if (scope.has(name)) return scope.get(name);
      }
      return undefined;
    };

    /** One call through a translator: the key it asks for, or why the key could not be read. */
    const collect = (translator: string, node: ts.CallExpression): void => {
      const namespace = lookup(translator);
      if (typeof namespace !== "string") return;
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      const arg = node.arguments[0];
      if (arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))) {
        calls.push({ file: path, line, namespace, key: arg.text });
      } else {
        skipped.push({ file: path, line, reason: arg ? arg.getText(source).slice(0, 60) : "no arguments" });
      }
    };

    const visit = (node: ts.Node): void => {
      let pushed = false;
      if (ts.isFunctionLike(node)) {
        scopes.push(new Map());
        pushed = true;
        for (const parameter of node.parameters) {
          for (const name of boundNames(parameter.name)) scopes[scopes.length - 1].set(name, null);
        }
      }

      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        const namespace = translatorNamespace(node.initializer);
        if (namespace !== undefined) {
          scopes[scopes.length - 1].set(node.name.text, namespace);
          bindings += 1;
        }
      }

      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        collect(node.expression.text, node);
      }

      // `t.rich` and `t.markup` ask a translator for a key as plainly as `t` does, and the rich form is
      // the one that carries the catalogue's own `<expense>`/`<from>` tags. Leaving them out would not
      // fail anything: it would stop covering those keys without saying so, which is the hole this
      // reader exists to close.
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const callee = node.expression;
        if (
          ts.isIdentifier(callee.expression) &&
          (callee.name.text === "rich" || callee.name.text === "markup")
        ) {
          collect(callee.expression.text, node);
        }
      }

      ts.forEachChild(node, visit);
      if (pushed) scopes.pop();
    };

    visit(source);
  }

  return { bindings, calls, skipped };
}

/** The string a `namespace.key` path names in a catalogue, or undefined when the path does not land. */
export function lookupKey(catalogue: unknown, namespace: string, key: string): string | undefined {
  let node: unknown = catalogue;
  const path = [...(namespace ? namespace.split(".") : []), ...key.split(".")];
  for (const part of path) {
    if (node === null || typeof node !== "object") return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" ? node : undefined;
}

export type MissingKey = { call: TranslationCall; missing: string[] };

/** The calls whose key is absent from at least one catalogue, with the locales that lack it. */
export function missingKeys(catalogues: Record<string, unknown>, calls: TranslationCall[]): MissingKey[] {
  const missing: MissingKey[] = [];
  for (const call of calls) {
    const absent = Object.keys(catalogues).filter(
      (locale) => lookupKey(catalogues[locale], call.namespace, call.key) === undefined
    );
    if (absent.length) missing.push({ call, missing: absent });
  }
  return missing;
}

/** `namespace.key` as a failure message names it. */
export function describeKey(call: TranslationCall): string {
  return call.namespace ? `${call.namespace}.${call.key}` : call.key;
}
