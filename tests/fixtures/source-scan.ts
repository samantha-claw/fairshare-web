// Comment stripping for the source scans in the #32 CSP tests.
//
// The scans look for `https://host` in the app's own code, and a URL in a comment is not a URL the
// app fetches or renders - several guards in lib/ name a hostile lookalike host to explain what they
// refuse, and those must not count as hosts the policy has to allow.
//
// Skipping lines by their prefix (the first version) gets this wrong in both directions (#337): a
// URL in a trailing comment on a real line of code counts, and a URL inside a multi-line template
// string is dropped when its line happens to start with `//`. So this walks the source instead and
// blanks the comments, leaving strings - which are where real URLs live - untouched.
//
// It is not a parser. It knows the four things that decide whether `//` starts a comment: code, a
// line comment, a block comment, and a string or template literal. That is enough for a scan whose
// only question is "is this text inside a comment".
export function stripComments(source: string): string {
  type State = "code" | "line" | "block" | "single" | "double" | "template";

  let out = "";
  let state: State = "code";
  let i = 0;

  while (i < source.length) {
    const char = source[i];
    const next = source[i + 1];

    if (state === "code") {
      if (char === "/" && next === "/") {
        state = "line";
        i += 2;
        continue;
      }
      if (char === "/" && next === "*") {
        state = "block";
        i += 2;
        continue;
      }
      if (char === "'") state = "single";
      else if (char === '"') state = "double";
      else if (char === "`") state = "template";
      out += char;
      i += 1;
      continue;
    }

    if (state === "line") {
      // The newline is kept so line numbers in a failure message still line up.
      if (char === "\n") {
        state = "code";
        out += char;
      }
      i += 1;
      continue;
    }

    if (state === "block") {
      if (char === "*" && next === "/") {
        state = "code";
        i += 2;
        continue;
      }
      if (char === "\n") out += char;
      i += 1;
      continue;
    }

    // Inside a string or template literal: `//` is text, not a comment.
    out += char;
    if (char === "\\") {
      out += next ?? "";
      i += 2;
      continue;
    }
    if (
      (state === "single" && char === "'") ||
      (state === "double" && char === '"') ||
      (state === "template" && char === "`")
    ) {
      state = "code";
    }
    i += 1;
  }

  return out;
}

/** The https hosts a source file mentions outside its comments, in the order they appear. */
export function httpsHosts(source: string): string[] {
  const hosts: string[] = [];
  for (const match of stripComments(source).matchAll(/https:\/\/([a-zA-Z0-9.-]+)/g)) {
    hosts.push(match[1]);
  }
  return hosts;
}
