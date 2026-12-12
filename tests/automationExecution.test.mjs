import assert from 'node:assert/strict';
import test from 'node:test';
import { activeRun, currentRun, groupAutomations, matchesRunFilter, planState, runStage } from '../src/automationExecution.ts';
const item = runs => ({ enabled:true, maxRuns:null, runCount:2, consecutiveFailures:0, maxConsecutiveFailures:3, trigger:{kind:'daily',hour:9,minute:0}, recentRuns:runs });
test('Old dispatch receipts and missing results never imply success', () => {
  assert.equal(runStage({ok:true}), 'unconfirmed'); assert.equal(runStage({ok:false}), 'failed');
  for (const stage of ['queued','submitted','received','unconfirmed']) assert.equal(activeRun({stage}), true);
});
test('Daily plan remains enabled after a completed run; pause is independent of active work', () => {
  const a = item([{stage:'completed'}]); assert.equal(planState(a), '计划已启用');
  assert.equal(matchesRunFilter(a,'completed'),true);
  a.enabled=false; a.recentRuns.push({stage:'running'});
  assert.equal(planState(a),'计划已暂停'); assert.equal(matchesRunFilter(a,'active'),true);
});
test('Skipped ticks do not replace unresolved execution; attention excludes successful tasks', () => {
  const a=item([{id:'old',stage:'unconfirmed'},{id:'new',stage:'completed'},{stage:'skipped'}]);
  assert.equal(currentRun(a).id,'old'); assert.equal(matchesRunFilter(a,'attention'),true);
  assert.equal(matchesRunFilter(a,'completed'),false); assert.equal(matchesRunFilter(a,'failed'),false);
});
test('Once and exhausted schedule do not invent task completion', () => {
  const a=item([{stage:'queued'}]); a.maxRuns=2;
  assert.equal(planState(a),'触发次数已用完'); assert.equal(matchesRunFilter(a,'completed'),false);
});
test('filters share one stable grouping and preserve the newest unresolved run', () => {
  const busy = item([{stage:'queued'}, {stage:'waiting'}, {stage:'failed'}, {stage:'skipped'}]);
  const completed = item([{stage:'failed'}, {stage:'completed'}, {stage:'skipped'}]);
  const failed = item([{ok:false}]), legacy = item([{ok:true}]), idle = item([{stage:'skipped'}]);
  const queued = item([{stage:'submitted'}]);
  const records = [busy, completed, failed, legacy, idle, queued];
  const groups = groupAutomations(records);
  assert.equal(groups.all, records);
  assert.deepEqual(groups.attention, [busy, legacy]);
  assert.deepEqual(groups.active, [queued]);
  assert.deepEqual(groups.completed, [completed]);
  assert.deepEqual(groups.failed, [failed]);
  assert.equal(currentRun(idle), undefined);
  assert.equal(currentRun(busy), busy.recentRuns[1]);
  for (const [key, rows] of Object.entries(groups)) {
    assert.deepEqual(rows, records.filter(record => matchesRunFilter(record, key)));
  }
});
