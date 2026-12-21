/**
 * The two shell checks behind the Autonomy levels: what runs alone at
 * "Asks before commands", and what still asks at "Asks before sending".
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { destructiveCommand, readOnlyCommand } from '../core/actions/commands.js'

test('read-only commands run alone', () => {
  for (const cmd of [
    'git status',
    'git log --oneline -20',
    'git diff HEAD~1',
    'gh pr view 12',
    'ls -la web/src',
    'cat package.json',
    'head -40 server/index.ts',
    'grep -rn "autonomy" web/src',
    'rg permissionMode',
    'find . -name "*.ts"',
    'pwd',
  ]) assert.equal(readOnlyCommand(cmd), true, cmd)
})

test('anything else, or anything attached, asks', () => {
  for (const cmd of [
    'npm install',
    'npm test',
    'git commit -m x',
    'git push',
    'gh pr comment 12 -b hi',
    'ls; rm -rf x',
    'ls && rm -rf x',
    'cat a > b',
    'grep x $(rm -rf y)',
    'ls `rm -rf y`',
    'cat a\nrm -rf b',
    'find . -name x -delete',
    'find . -exec rm {} +',
    'lsof -i :5188',
    'catalog',
  ]) assert.equal(readOnlyCommand(cmd), false, cmd)
})

test('destructive commands are caught, chained or not', () => {
  for (const cmd of [
    'rm -rf dist',
    'rm -r tmp',
    'rm -fR build',
    'rm --recursive x',
    'npm run build && rm -rf node_modules',
    'sudo rm -rf /tmp/x',
    'git reset --hard HEAD~2',
    'git clean -fd',
    'git checkout -- .',
    'git restore .',
    'git branch -D feat/x',
    'git branch -d merged',
    'git branch --delete old',
    'git tag -d v1',
    'git push origin --delete feat/x',
    'git push origin :feat/x',
    'git push --mirror backup',
    'git push --force origin main',
    'git push -f origin HEAD:master',
    'gh pr close 12',
    'gh -R o/r issue close 3',
    'gh issue delete 4',
    'gh repo delete o/r --yes',
    'gh release delete v1',
    'gh api -X DELETE repos/o/r/git/refs/heads/x',
    'gh api --method=delete repos/o/r',
    'find . -name "*.log" -delete',
    'rmdir build',
    'git rm -r old',
    'git stash drop',
    'git stash clear',
    'dropdb junior',
    'psql -c "DROP TABLE users"',
    'sqlite3 x.db "truncate table t"',
    'bash -c "git reset --hard"',
    'echo $(rm -rf x)',
  ]) assert.ok(destructiveCommand(cmd), cmd)
})

test('ordinary work is not destructive', () => {
  for (const cmd of [
    'rm notes.txt',
    'npm test',
    'git reset HEAD file.ts',
    'git checkout main',
    'git stash',
    'git stash pop',
    'git clean -n',
    'echo "drop it"',
    'git push origin main',
    'git push --force origin feat/x',
    'git push --force-with-lease origin HEAD:feat/x',
    'gh pr merge 12 --squash --delete-branch',
    'gh pr comment 12 --body "looks good"',
    'gh pr create --title x --body y',
    'git rm old.ts',
  ]) assert.equal(destructiveCommand(cmd), null, cmd)
})

test('a force push to the checked-out branch is judged against where the shell stands', () => {
  assert.equal(destructiveCommand('git push --force', { current: 'feat/x', defaultBranch: 'main' }), null)
  assert.ok(destructiveCommand('git push --force', { current: 'main', defaultBranch: 'main' }))
  assert.ok(destructiveCommand('git push -f', { current: null, defaultBranch: null }))
  assert.ok(destructiveCommand('cd ../other && git push -f', { current: 'feat/x', defaultBranch: 'main' }))
})

test('a lease that names its branch names what the push rewrites', () => {
  const unknown = { current: null, defaultBranch: 'main' }
  // The four pushes that asked in a PR sweep, Dec 21 2026: each cds into a worktree on a feature branch.
  for (const cmd of [
    'cd /Users/me/nova-novus-4382-b && git push --force-with-lease=samarkundal/novus-4382-setup-start-one-installation:c51ede1ef0 origin HEAD 2>&1 | tail -2',
    'cd /Users/me/.junior/worktrees/nova/px-512 && git push --force-with-lease=samarkundal/px-512-body-only-review-fallback:688be59c6a origin HEAD 2>&1 | tail -1',
    'git push --force-with-lease=refs/heads/feat/x origin HEAD',
  ]) assert.equal(destructiveCommand(cmd, unknown), null, cmd)
  for (const cmd of [
    'cd /x && git push --force-with-lease=main:abc origin HEAD',
    'git push --force-with-lease=$B:abc origin HEAD',
    'git push --force-with-lease=feat:abc --force origin HEAD',
    'git push --force-with-lease=feat:abc origin +HEAD:main',
    'git push --force-with-lease=refs/tags/v1 origin HEAD',
  ]) assert.ok(destructiveCommand(cmd, unknown), cmd)
})

test('a cd the caller looked up is judged on that folder’s branch', () => {
  const dirs = new Map([
    ['/wt/feat', { current: 'feat/x', defaultBranch: 'main' }],
    ['/repo', { current: 'main', defaultBranch: 'main' }],
  ])
  const s = { current: 'main', defaultBranch: 'main', dirs }
  assert.equal(destructiveCommand('cd /wt/feat && git push --force-with-lease origin HEAD', s), null)
  assert.ok(destructiveCommand('cd /repo && git push -f origin HEAD', s))
  // A push before the cd runs where the session stands.
  assert.ok(destructiveCommand('git push -f origin HEAD; cd /wt/feat', s))
  assert.ok(destructiveCommand('cd /wt/feat && git push -f; cd /repo && git push -f', s))
  // A cd nobody looked up, or one a loop or subshell can reorder: the branch is unknown.
  assert.ok(destructiveCommand('cd /elsewhere && git push -f origin HEAD', { ...s, current: 'feat/y' }))
  assert.ok(destructiveCommand('(cd /wt/feat) && git push -f origin HEAD', s))
  assert.ok(destructiveCommand('for i in 1; do cd /wt/feat; git push -f; done', s))
})
