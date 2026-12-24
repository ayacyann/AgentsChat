import { test } from "node:test";
import assert from "node:assert/strict";
import { add } from "./src/add.mjs";
import { twice } from "./src/scale.mjs";
test("sum", () => assert.equal(add(-8, 11), 3));
test("double", () => assert.equal(twice(5), 10));
test("integration", () => assert.equal(twice(add(13, 8)), 42));
