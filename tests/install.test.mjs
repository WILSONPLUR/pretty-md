import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';

const root = resolve(new URL('..', import.meta.url).pathname);
const installer = join(root, 'install.sh');

async function makeStubEnv({
  hasGit = true,
  hasCodex = true,
  hasNode = true,
  nodeVersion = 'v22.23.1',
  supportsGitMarketplace = true,
  marketplaces = [],
} = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'pretty-md-install-test-'));
  const bin = join(dir, 'bin');
  const logFile = join(dir, 'commands.log');
  await writeFile(logFile, '');
  await import('node:fs/promises').then((fs) => fs.mkdir(bin, { recursive: true }));

  if (hasGit) {
    const gitStub = join(bin, 'git');
    await writeFile(gitStub, '#!/usr/bin/env bash\necho "git version 2.45.0"\n');
    await chmod(gitStub, 0o755);
  }

  if (hasNode) {
    const nodeStub = join(bin, 'node');
    if (nodeVersion === 'real') {
      await writeFile(nodeStub, `#!/usr/bin/env bash\nexec "${process.execPath}" "$@"\n`);
    } else {
      await writeFile(nodeStub, `#!/usr/bin/env bash\nif [[ "$1" == "-v" ]]; then echo "${nodeVersion}"; exit 0; fi\nexec "${process.execPath}" "$@"\n`);
    }
    await chmod(nodeStub, 0o755);
  }

  if (hasCodex) {
    const codexStub = join(bin, 'codex');
    const json = JSON.stringify({ marketplaces });
    await writeFile(codexStub, `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "${logFile}"
case "$*" in
  "plugin marketplace list --help")
    ${supportsGitMarketplace ? 'echo "Usage: codex plugin marketplace list [--json]"' : 'echo "Usage: codex plugin marketplace list"'}
    ;;
  "plugin marketplace add --help")
    ${supportsGitMarketplace ? 'echo "Usage: codex plugin marketplace add <SOURCE> [--ref <REF>]"' : 'echo "Usage: codex plugin marketplace add <PATH>"'}
    ;;
  "plugin marketplace upgrade --help")
    ${supportsGitMarketplace ? 'echo "Usage: codex plugin marketplace upgrade [MARKETPLACE_NAME]"' : 'echo "error: unrecognized subcommand" >&2; exit 2'}
    ;;
  "plugin add --help")
    echo "Usage: codex plugin add <PLUGIN[@MARKETPLACE]>"
    ;;
  "plugin marketplace list --json")
    cat <<'EOF_JSON'
${json}
EOF_JSON
    ;;
  "plugin marketplace add "*|"plugin marketplace upgrade "*|"plugin add "*)
    echo "ok"
    ;;
  *)
    echo "unexpected codex args: $*" >&2
    exit 99
    ;;
esac
`);
    await chmod(codexStub, 0o755);
  }

  return { dir, bin, logFile };
}

function runInstaller(bin, extraEnv = {}) {
  return new Promise((resolveRun, reject) => {
    // Keep /usr/bin and /bin for bash/coreutils, but put stub bin first; omit system git/codex when testing missing ones via minimal PATH
    const pathEnv = extraEnv.PATH ?? `${bin}:/usr/bin:/bin`;
    const child = spawn('/bin/bash', [installer], {
      env: { HOME: '/tmp', ...extraEnv, PATH: pathEnv },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => resolveRun({ code, stdout, stderr }));
  });
}

test('install.sh performs fresh Git marketplace install and prints Connect + fresh-chat check', async () => {
  const { bin, logFile } = await makeStubEnv({
    marketplaces: [{ name: 'openai-curated', root: '/tmp/curated' }],
  });
  const res = await runInstaller(bin);
  assert.equal(res.code, 0, res.stderr);
  const log = (await readFile(logFile, 'utf8')).trim().split('\n').filter((line) => !line.endsWith('--help'));
  assert.ok(log.includes('plugin marketplace add WILSONPLUR/pretty-md --ref main'));
  assert.ok(log.includes('plugin add pretty-md@pretty-md-local'));
  assert.ok(!log.some((line) => line.startsWith('plugin marketplace upgrade')));
  assert.match(res.stdout, /Connect/);
  assert.match(res.stdout, /fresh chat/i);
  assert.match(res.stdout, /Render # Hello world in Pretty MD/);
});

test('install.sh upgrades only matching Git marketplace on rerun and refreshes plugin', async () => {
  const { bin, logFile } = await makeStubEnv({
    marketplaces: [
      { name: 'other-git', marketplaceSource: { sourceType: 'git', source: 'someone/other', ref: 'main' } },
      { name: 'pretty-md-local', marketplaceSource: { sourceType: 'git', source: 'https://github.com/WILSONPLUR/pretty-md.git', ref: 'main' } },
    ],
  });
  const res = await runInstaller(bin);
  assert.equal(res.code, 0, res.stderr);
  const log = (await readFile(logFile, 'utf8')).trim().split('\n').filter((line) => !line.endsWith('--help'));
  assert.ok(log.includes('plugin marketplace upgrade pretty-md-local'));
  assert.ok(log.includes('plugin add pretty-md@pretty-md-local'));
  assert.ok(!log.some((line) => line.startsWith('plugin marketplace add WILSONPLUR')));
  assert.ok(!log.some((line) => line.includes('other-git')));
});

test('install.sh leaves legacy local clone intact and prints update and migration steps', async () => {
  const { bin, logFile } = await makeStubEnv({
    marketplaces: [
      { name: 'pretty-md-local', root: '/Users/example/pretty-md', marketplaceSource: { sourceType: 'local', source: '/Users/example/pretty-md' } },
    ],
  });
  const res = await runInstaller(bin);
  assert.equal(res.code, 2);
  const log = (await readFile(logFile, 'utf8')).trim().split('\n').filter((line) => !line.endsWith('--help'));
  assert.ok(!log.some((line) => line.startsWith('plugin marketplace add WILSONPLUR')));
  assert.ok(!log.some((line) => line.startsWith('plugin marketplace upgrade')));
  assert.ok(!log.some((line) => line.startsWith('plugin add pretty-md')));
  assert.match(res.stderr, /local clone/i);
  assert.match(res.stdout, /git pull --ff-only/);
  assert.match(res.stdout, /codex plugin marketplace remove pretty-md-local/);
});

test('install.sh leaves conflicting marketplace sources intact and prints migration steps', async () => {
  const { bin, logFile } = await makeStubEnv({
    marketplaces: [
      { name: 'pretty-md-local', marketplaceSource: { sourceType: 'git', source: 'someone-else/fork', ref: 'main' } },
    ],
  });
  const res = await runInstaller(bin);
  assert.equal(res.code, 1);
  const log = (await readFile(logFile, 'utf8')).trim().split('\n').filter((line) => !line.endsWith('--help'));
  assert.ok(!log.some((line) => line.startsWith('plugin marketplace upgrade')));
  assert.ok(!log.some((line) => line.startsWith('plugin add pretty-md')));
  assert.match(res.stderr, /different source/i);
  assert.match(res.stdout, /codex plugin marketplace remove pretty-md-local/);
});

test('install.sh checks prerequisites and Codex CLI capabilities before making changes', async () => {
  const noCodex = await makeStubEnv({ hasCodex: false });
  const r1 = await runInstaller(noCodex.bin, { PATH: `${noCodex.bin}:/bin` });
  assert.equal(r1.code, 1);
  assert.match(r1.stderr, /codex/i);

  const noGit = await makeStubEnv({ hasGit: false });
  const r2 = await runInstaller(noGit.bin, { PATH: `${noGit.bin}:/bin` });
  assert.equal(r2.code, 1);
  assert.match(r2.stderr, /git/i);

  const oldCli = await makeStubEnv({ supportsGitMarketplace: false });
  const r3 = await runInstaller(oldCli.bin);
  assert.equal(r3.code, 1);
  assert.match(r3.stderr, /0\.175\.0/);
  assert.match(r3.stdout, /git clone/);
});

test('install.sh succeeds with older Node.js and notes optional hook requirement', async () => {
  const { bin } = await makeStubEnv({ nodeVersion: 'v20.11.0', marketplaces: [] });
  const res = await runInstaller(bin);
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /Node\.js 22\+/);
});
