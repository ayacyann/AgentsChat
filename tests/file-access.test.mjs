import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseFile, readGrants, readReview, reviewedTasks } from "../src/agents/projects/fileAccess.ts";

function example() {
  const tasks = [
    { taskId:"writer", model:1, enabled:true, reads:["a", "SRC\\Demo.mjs", "more.txt"], writes:["src/demo.mjs", "notes.md"] },
    { taskId:"reader", model:2, enabled:true, reads:["Src/Demo.mjs", "more.txt"], writes:[] },
    { taskId:"full", model:3, enabled:true, reads:["src/demo.mjs"], writes:[] },
    { taskId:"disabled", model:1, enabled:false, reads:["src/demo.mjs"], writes:[] },
  ];
  const error = { fileAccess: [
    { path:"src/demo.mjs", line:27, reason:"api_key", items:[{task:1,grant:"writer-key"}, {task:2,grant:"reader-key"}] },
    { path:"more.txt", line:8, reason:"token", items:[{task:1,grant:"other-key"}] },
  ] };
  return {tasks,error};
}

test("read decisions are scoped to each task and file, undo preserves exact alias and order", () => {
  const {tasks,error} = example();
  const before = structuredClone(tasks);
  const initial = readReview(error, tasks, "approve", []);
  assert.deepEqual(readGrants(initial), []);
  const [first, second] = initial.files;
  const writerRemoved = chooseFile(initial, first, "remove", 1);
  const result = reviewedTasks(writerRemoved);
  assert.deepEqual(result[0].reads, ["a","more.txt"]);
  assert.deepEqual(result[0].writes, ["notes.md"]);
  assert.deepEqual(result.slice(1), before.slice(1));
  const selected = chooseFile(writerRemoved, writerRemoved.files[0], "allow", 2);
  const both = chooseFile(selected, second, "remove", 1);
  assert.deepEqual(readGrants(both), ["reader-key"]);
  assert.deepEqual(reviewedTasks(both)[0].reads, ["a"]);
  const restored = chooseFile(both, both.files[0], "remove", 1);
  assert.deepEqual(reviewedTasks(restored)[0].reads, ["a","SRC\\Demo.mjs"]);
  assert.deepEqual(reviewedTasks(restored)[0].writes, before[0].writes);
  assert.deepEqual(tasks,before);
  assert(!JSON.stringify(reviewedTasks(restored)).includes("-key"));
});

test("bulk choices cover only listed tasks, stale receipts cannot restore approval", () => {
  const {tasks,error} = example();
  const review = readReview(error,tasks,"approve_write",["writer-key","stale-key"]);
  assert.deepEqual(readGrants(review),["writer-key"]);
  assert(review.files[0].changed);
  const allowed = chooseFile(review,review.files[0],"allow");
  assert.deepEqual(readGrants(allowed),["writer-key","reader-key"]);
  const removed = chooseFile(allowed,allowed.files[0],"remove");
  assert.deepEqual(readGrants(removed),[]);
  assert.deepEqual(reviewedTasks(removed).slice(2),tasks.slice(2));
  const again = chooseFile(removed,removed.files[0],"allow");
  assert.deepEqual(reviewedTasks(again),tasks);
  assert.deepEqual(readGrants(chooseFile(again,again.files[0],"allow",2)),["writer-key"]);
});

test("a project-absolute spelling and a relative spelling name the same file, sibling roots stay separate", () => {
  const {tasks,error} = example();
  tasks[0].reads = ["E:\\Toy\\src\\demo.mjs","e:\\Toy-A\\src\\demo.mjs","more.txt"];
  tasks[0].writes = ["e:/TOY/src/demo.mjs"];
  const review = readReview(error,tasks,"approve",[],"E:\\Toy\\");
  const [file] = review.files;
  assert(file.items[0].reads && file.items[0].writes);
  const removed = reviewedTasks(chooseFile(review,file,"remove",1));
  assert.deepEqual(removed[0].reads,["e:\\Toy-A\\src\\demo.mjs","more.txt"]);
  assert.deepEqual(removed[0].writes,[]);
});

test("unsupported files offer removal only and stale or malformed requests have no effect", () => {
  const {tasks,error} = example();
  error.fileAccess[0].items = [{task:2}];
  const review = readReview(error,tasks,"approve",[]);
  assert.deepEqual(readGrants(chooseFile(review,review.files[0],"allow")),[]);
  assert.deepEqual(reviewedTasks(chooseFile(review,review.files[0],"remove"))[1].reads,["more.txt"]);
  for (const invalid of [null, {}, {task:0}, {task:4}, {task:1,grant:42}, {task:7}]) {
    error.fileAccess[0].items = [invalid];
    assert.equal(readReview(error,tasks,"approve",[]),null);
  }
  assert.equal(readReview("bad input",tasks,"approve",[]),null);
  assert.equal(readReview({fileAccess:[]},tasks,"approve",[]),null);
});
