import { execFileSync } from "node:child_process";

// git init follows an inherited GIT_DIR even when given a temporary working
// directory. Use the same isolated environment for setup and subsequent reads.
export function initFixtureRepo(cwd, inherited = process.env) {
  const env = Object.fromEntries(Object.entries(inherited).filter(([key]) => !/^GIT_/i.test(key)));
  const git = (args, input) => execFileSync("git", args, {
    cwd, env, input, encoding: "utf8", windowsHide: true,
  });
  git(["init", "--quiet", "--template="]);
  return git;
}
