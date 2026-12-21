// @vitest-environment node
// #337: the comment handling the CSP source scan depends on.
//
// The scan's job is "every host the app really uses is allowed by the policy". Getting comments
// wrong makes it answer a different question: count a URL from a comment and it demands a policy
// entry for a host nothing fetches, and drop one from a multi-line string and it misses a host the
// app does fetch. Both were true of the prefix filter this replaced, so both are pinned here.
import { describe, expect, it } from "vitest";
import { httpsHosts, stripComments } from "./fixtures/source-scan";

describe("#337 the scan reads code, not comments", () => {
  it("keeps a host from real code and from a string", () => {
    const source = [
      'const COVER = "https://images.example.org/a.png";',
      'const AVATAR = `https://api.example.net/${id}/svg`;',
    ].join("\n");

    expect(httpsHosts(source)).toEqual(["images.example.org", "api.example.net"]);
  });

  it("ignores a host in a line comment, whole-line or trailing", () => {
    const source = [
      "// https://commented.example.org/a.png",
      "const x = 1; // see https://trailing.example.org/b.png",
    ].join("\n");

    expect(httpsHosts(source)).toEqual([]);
  });

  it("ignores a host in a block comment, single or multi-line", () => {
    const source = [
      "/* https://block.example.org/a.png */",
      "/**",
      " * A hostile lookalike: https://lookalike.example.org",
      " * and one more https://also.example.org",
      " */",
      'const real = "https://real.example.org/a.png";',
    ].join("\n");

    expect(httpsHosts(source)).toEqual(["real.example.org"]);
  });

  it("keeps a host inside a multi-line string whose line starts with //", () => {
    // The false negative the prefix filter had: the line looks like a comment, but it is inside a
    // template literal, so the app really does use that host.
    const source = ["const template = `", "// https://inside.example.org/a.png", "`;"].join("\n");

    expect(httpsHosts(source)).toEqual(["inside.example.org"]);
  });

  it("does not mistake the slashes in a URL for the start of a comment", () => {
    expect(stripComments('const u = "https://a.example.org/x";')).toBe(
      'const u = "https://a.example.org/x";'
    );
  });

  it("keeps line structure, so a failure still points at the right line", () => {
    const source = ["const a = 1; // one", "const b = 2;", "/*", "*/", "const c = 3;"].join("\n");

    expect(stripComments(source).split("\n")).toHaveLength(5);
  });

  it("handles an escaped quote inside a string without opening a comment", () => {
    const source = 'const q = "a \\" // not a comment"; const h = "https://kept.example.org/x";';

    expect(httpsHosts(source)).toEqual(["kept.example.org"]);
  });
});
