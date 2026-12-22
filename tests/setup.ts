// #388: Testing Library's automatic cleanup never registered in this repo.
//
// `vitest.config.ts` set neither `globals: true` nor `setupFiles`, and `@testing-library/react`
// registers its own `afterEach(cleanup)` only when a global `afterEach` exists
// (`@testing-library/react/dist/index.js:26`). It never did here, so every `render()` left its tree in
// `document` for the rest of the file. That is invisible while a test queries the `container` that
// `render()` returned, and it bites the moment a test queries `document` instead, which a portalled
// component forces: `document.querySelector('[role="listbox"]')` can then match an earlier case's
// listbox, so the result depends on the order the cases run in.
//
// The import is explicit rather than switching on `globals: true`. Turning globals on to get one
// behaviour would change the API surface for every test in the repo, and every test file already
// imports what it uses from "vitest".
//
// The registration is guarded on `document` because most of the suite runs in the `node` environment
// (81 of 174 files), where there is nothing to clean up and no reason to load Testing Library.
import { afterEach } from "vitest";

if (typeof document !== "undefined") {
  const { cleanup } = await import("@testing-library/react");
  afterEach(() => {
    cleanup();
  });
}
