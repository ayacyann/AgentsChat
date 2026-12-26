import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_AGENT_PROJECT_ID,
  DEFAULT_AGENT_PROJECT_NAME,
  defaultAgentRooms,
  isDefaultAgentRoom,
} from "../src/agents/sessions.ts";

test("Agent 侧栏把无项目和孤儿会话归入虚拟默认项目，保留原顺序", () => {
  const rooms = [
    { id: "legacy", projectId: undefined },
    { id: "real", projectId: "project-a" },
    { id: "orphan", projectId: "removed-project" },
  ];
  const projectIds = new Set(["project-a"]);
  assert.deepEqual(defaultAgentRooms(rooms, projectIds).map((room) => room.id), ["legacy", "orphan"]);
  assert.equal(isDefaultAgentRoom(rooms[1], projectIds), false);
  assert.equal(isDefaultAgentRoom(rooms[0], projectIds), true);
  assert.equal(DEFAULT_AGENT_PROJECT_ID, "virtual:default-project");
  assert.equal(DEFAULT_AGENT_PROJECT_NAME, "默认项目");
});

test("默认项目折叠入口使用稳定虚拟键并持久化状态", () => {
  const source = readFileSync("src/agents/projects/Folders.tsx", "utf8");
  assert.match(source, /DEFAULT_PROJECT_FOLDED_STORAGE_KEY/);
  assert.match(source, /data-project-id=\{DEFAULT_AGENT_PROJECT_ID\}/);
  assert.match(source, /aria-expanded=\{!defaultFolded\}/);
  assert.match(source, /localStorage\.setItem\(DEFAULT_PROJECT_FOLDED_STORAGE_KEY/);
});
