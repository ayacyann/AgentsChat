import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {initFixtureRepo} from './helpers/fixtureGit.mjs';
import {tmpdir} from 'node:os';
import path from 'node:path';
const root=new URL('../',import.meta.url);
test('isolated launcher opts in with a separate ignored directory and never mutates the real profile',()=>{
  const launcher=readFileSync(new URL('scripts/start-isolated-test.ps1',root),'utf8');
  assert.match(launcher,/--test-data-dir/);assert.match(launcher,/'\.test-data'/);
  assert.doesNotMatch(launcher,/Remove-Item|SetEnvironmentVariable|Move-Item|Copy-Item/);
  const shortcut=readFileSync(new URL('start-first-run-test.cmd',root),'utf8');
  assert.match(shortcut,/--test-data-dir "%~dp0\.test-data"/);
  const temp=mkdtempSync(path.join(tmpdir(),'crewvela-isolated-ignore-'));
  try{
    writeFileSync(path.join(temp,'.gitignore'),readFileSync(new URL('.gitignore',root)));
    const git=initFixtureRepo(temp);
    const ignored=git(['check-ignore','--stdin'],'.test-data/config/sessions.json\n.test-data/webview/cache\n');
    assert.deepEqual(ignored.trim().split(/\r?\n/),['.test-data/config/sessions.json','.test-data/webview/cache']);
  }finally{rmSync(temp,{recursive:true,force:true});}
});

test('temporary Git fixtures never reconfigure a caller repository', (t) => {
  const outer=mkdtempSync(path.join(tmpdir(),'agentschat-parent-'));
  t.after(()=>rmSync(outer,{recursive:true,force:true}));
  initFixtureRepo(outer);
  const gitDir=path.join(outer,'.git');
  const original=readFileSync(path.join(gitDir,'config'));
  const inner=mkdtempSync(path.join(outer,'fixture-'));
  const child=initFixtureRepo(inner,{
    ...process.env,GIT_DIR:gitDir,GIT_WORK_TREE:inner,GIT_INDEX_FILE:path.join(gitDir,'index'),
  });
  assert.deepEqual(readFileSync(path.join(gitDir,'config')),original);
  assert.equal(child(['rev-parse','--show-prefix']).trim(),'');
  assert.ok(readFileSync(path.join(inner,'.git','config')).length);
});
