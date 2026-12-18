import * as assert from "node:assert/strict";
import { test } from "node:test";
import { createTracker, keyProblems, type Problem } from "./diagnostic-keys";

const p = (file: string, message: string, extra: Partial<Problem> = {}): Problem => ({ file, message, ...extra });

test("a problem keeps its key when its line moves (no line number in the key)", () => {
  const a = [...keyProblems([p("f", "boom", { source: "ts", code: 2322 })]).keys()];
  const b = [...keyProblems([p("f", "boom", { source: "ts", code: 2322 })]).keys()];
  assert.deepEqual(a, b);
  const tracker = createTracker<Problem>();
  tracker.seed([p("f", "boom", { source: "ts", code: 2322 })]);
  assert.deepEqual(tracker.update([p("f", "boom", { source: "ts", code: 2322 })]), []);
});

test("a different message, source, code or file is a new problem", () => {
  const tracker = createTracker<Problem>();
  tracker.seed([p("f", "boom", { source: "ts", code: 1 })]);
  assert.equal(tracker.update([p("f", "boom", { source: "ts", code: 2 })]).length, 1);
  assert.equal(tracker.update([p("f", "boom", { source: "eslint", code: 2 })]).length, 1);
  assert.equal(tracker.update([p("g", "boom", { source: "eslint", code: 2 })]).length, 1);
});

test("a second copy of an identical problem counts as new", () => {
  const tracker = createTracker<Problem>();
  tracker.seed([p("f", "boom")]);
  assert.equal(tracker.update([p("f", "boom"), p("f", "boom")]).length, 1);
});

test("a fixed problem that comes back booms again", () => {
  const tracker = createTracker<Problem>();
  tracker.seed([p("f", "boom")]);
  assert.equal(tracker.update([]).length, 0);
  assert.equal(tracker.update([p("f", "boom")]).length, 1);
});

test("problems of files first seen during the startup window are seeded, not boomed", () => {
  const tracker = createTracker<Problem>();
  tracker.seed([p("a", "old")]); // activation: language servers have reported nothing else yet
  // The first save: servers have since reported problems for b, and a new one in a.
  const fresh = tracker.update([p("a", "old"), p("a", "new"), p("b", "late report")], { seedUnseenFiles: true });
  assert.deepEqual(fresh.map((x) => x.message), ["new"]);
  // b is observed now: a new problem there booms, even inside the window.
  assert.deepEqual(tracker.update([p("a", "old"), p("a", "new"), p("b", "late report"), p("b", "typo")], { seedUnseenFiles: true }).map((x) => x.message), ["typo"]);
  // After the window, a file seen for the first time is judged normally.
  assert.deepEqual(tracker.update([p("c", "fresh")]).map((x) => x.message), ["fresh"]);
});
