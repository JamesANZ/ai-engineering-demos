/**
 * @title Smoke test
 * @notice Keeps `npm test` green before any milestone exists. Later milestones add real tests beside this one.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

test("library loads", async () => {
  const lib: unknown = await import("../src/index.ts");
  assert.equal(typeof lib, "object");
});
