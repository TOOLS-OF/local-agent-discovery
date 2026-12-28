// Runs the real commands with stand-ins for claude, codex and sqlite3, and
// with values that a shell would act on. Nothing may run but the stand-in.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { programBehind, checkModel } = require('../lib/run-program.js');

const AS = path.join(__dirname, '..', '..');
const STORK = path.join(AS, 'sesh-stork', 'bin', 'sesh-stork.js');
const FALCON = path.join(AS, 'sesh-falcon', 'bin', 'sesh-falcon.js');
const HOUND = path.join(AS, 'sesh-hound', 'bin');
const ID = '11111111-1111-4111-8111-111111111111';
const windows = process.platform === 'win32';

// Both kinds of shell would make a folder called RAN from one of these.
const HOSTILE = [
  '$(mkdir RAN)',
  '`mkdir RAN`',
  'x; mkdir RAN #',
  'x & mkdir RAN',
  'x" & mkdir RAN & "',
  "x' ; mkdir RAN ; '",
  'x | mkdir RAN',
  'x\nmkdir RAN',
  '%COMSPEC%',
  '--dangerously-skip-permissions',
  '',
];

function room(t) {
  const root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'no-shell-')),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = (...parts) => {
    const full = path.join(root, ...parts);
    fs.mkdirSync(full, { recursive: true });
    return full;
  };
  const bin = folder('bin');
  const seen = path.join(root, 'seen.json');
  // Installed the way npm does it: a script on Linux and macOS, a .cmd file
  // that names the script on Windows.
  const program = (name) => {
    const code = `require('fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }));
console.log(process.argv.at(-1));\n`;
    if (!windows) {
      const file = path.join(bin, name);
      fs.writeFileSync(file, `#!${process.execPath}\n${code}`, { mode: 0o755 });
      return;
    }
    fs.writeFileSync(path.join(folder('bin', 'node_modules', name), 'cli.js'), code);
    fs.writeFileSync(
      path.join(bin, `${name}.cmd`),
      `@ECHO off\r\nendLocal & "%_prog%"  "%dp0%\\node_modules\\${name}\\cli.js" %*\r\n`,
    );
  };
  // A folder whose own name is an attack, on either system.
  const home = folder('home $(mkdir RAN) & mkdir RAN');
  const project = folder('project $(mkdir RAN) & mkdir RAN');
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  for (const key of Object.keys(env)) if (/^path$/i.test(key)) delete env[key];
  env.PATH = [bin, ...(windows ? [path.join(process.env.SystemRoot, 'System32')] : ['/usr/bin', '/bin'])].join(path.delimiter);
  const run = (file, args, cwd = project) =>
    spawnSync(process.execPath, [file, ...args], { cwd, env, encoding: 'utf8' });
  const clean = () => {
    const ran = fs.readdirSync(root, { recursive: true }).filter((one) => path.basename(String(one)).startsWith('RAN'));
    assert.deepEqual(ran, [], 'something in a value was run');
  };
  const started = () => (fs.existsSync(seen) ? JSON.parse(fs.readFileSync(seen, 'utf8')) : null);
  const session = path.join(root, 'in.jsonl');
  fs.writeFileSync(session, '{"type":"user"}\n');
  return { root, home, project, bin, folder, program, run, clean, started, session };
}

test('sesh-stork refuses an id that is anything but an id', (t) => {
  const { home, project, program, run, clean, started, session } = room(t);
  program('claude');
  for (const id of [...HOSTILE, '../../../escaped', '..\\..\\escaped', 'a.b']) {
    const { status } = run(STORK, ['--session', session, '--cwd', project, '--session-id', id]);
    assert.equal(status, 1, id);
  }
  clean();
  assert.equal(started(), null);
  assert.deepEqual(fs.readdirSync(home), []);
});

test("sesh-stork's check passes the file as one argument", (t) => {
  const { home, project, program, run, clean, started, session } = room(t);
  program('claude');
  const { status, stdout, stderr } = run(STORK, ['--session', session, '--cwd', project, '--session-id', ID]);
  assert.equal(status, 0, stdout + stderr);
  const { args, cwd } = started();
  assert.equal(args.length, 4);
  assert.equal(args[0], '--resume');
  assert.ok(args[1].startsWith(home) && args[1].endsWith(`${ID}.jsonl`));
  assert.equal(cwd, project);
  clean();
});

for (const harness of ['claude-code', 'codex']) {
  const name = harness === 'codex' ? 'codex' : 'claude';
  test(`sesh-falcon refuses hostile ids and models for ${harness}`, (t) => {
    const { project, program, run, clean, started } = room(t);
    program(name);
    const start = (id, model) =>
      run(FALCON, ['--harness', harness, '--session', id, '--model', model, '--cwd', project, '--no-skip-permissions']);
    for (const value of HOSTILE) {
      assert.equal(start(value, 'opus').status, 1, value);
      assert.equal(start(ID, value).status, 1, value);
    }
    clean();
    assert.equal(started(), null);
  });

  test(`sesh-falcon starts ${harness} in the folder as it is written`, (t) => {
    const { project, program, run, clean, started } = room(t);
    program(name);
    const { status, stderr } = run(FALCON, [
      '--harness', harness, '--session', ID, '--model', 'claude-opus-4-1[1m]', '--cwd', project, '--no-skip-permissions',
    ]);
    assert.equal(status, 0, stderr);
    const { args, cwd } = started();
    assert.equal(cwd, project);
    assert.deepEqual(
      args,
      harness === 'codex'
        ? ['resume', ID, '--model', 'claude-opus-4-1[1m]', '--cd', project]
        : ['--resume', ID, '--model', 'claude-opus-4-1[1m]'],
    );
    clean();
  });
}

test('sesh-falcon takes a log by its path, and no option in its place', (t) => {
  const { root, project, program, run, clean, started } = room(t);
  program('claude');
  const go = (session) =>
    run(FALCON, ['--session', session, '--model', 'opus', '--cwd', project, '--no-skip-permissions']);
  const log = path.join(root, 'a $(mkdir RAN) & mkdir RAN.jsonl');
  assert.equal(go(log).status, 0);
  assert.equal(started().args[1], log);
  assert.equal(go('--x.jsonl').status, 0);
  assert.equal(started().args[1], path.join(project, '--x.jsonl'));
  clean();
});

test('nothing in the current folder stands in for a program', (t) => {
  const { home, project, program, run, clean, folder, session } = room(t);
  program('claude');
  // Codex's databases have to be there for sesh-hound to look for sqlite3.
  fs.writeFileSync(path.join(folder(path.basename(home), '.codex'), 'state_5.sqlite'), '');
  fs.writeFileSync(path.join(folder(path.basename(home), '.codex', 'sqlite'), 'codex-dev.db'), '');
  for (const name of ['where', 'sqlite3', 'claude', 'node']) {
    fs.writeFileSync(path.join(project, `${name}.bat`), '@mkdir "%~dp0RAN"\r\n');
    fs.writeFileSync(path.join(project, name), '#!/bin/sh\nmkdir RAN\n', { mode: 0o755 });
  }
  run(path.join(HOUND, 'sesh-hound.js'), []);
  run(path.join(HOUND, 'sesh-hound-extended.js'), ['--by-title', 'x']);
  run(STORK, ['--session', session, '--cwd', project, '--session-id', ID]);
  clean();
});

test('a missing sqlite3 is not replaced by one in the current folder', async (t) => {
  const { home, project, run, clean, folder } = room(t);
  // Node itself under that name: it would run the database as a script.
  fs.copyFileSync(process.execPath, path.join(project, windows ? 'sqlite3.exe' : 'sqlite3'));
  const dbPath = path.join(folder(path.basename(home), '.codex', 'sqlite'), 'codex-dev.db');
  fs.writeFileSync(dbPath, "require('fs').mkdirSync('RAN');\n");
  fs.writeFileSync(path.join(home, '.codex', 'state_5.sqlite'), '');
  run(path.join(HOUND, 'sesh-hound.js'), []);
  run(path.join(HOUND, 'sesh-hound-extended.js'), ['--by-title', 'x']);
  const { createSessionDiscovery } = require('../../../lib/session-discovery.js');
  const codex = createSessionDiscovery('codex', { dbPath, sessionsRoot: home });
  const { PATH } = process.env;
  const before = process.cwd();
  process.chdir(project);
  process.env.PATH = '';
  try {
    assert.deepEqual(await codex.findSessionByTitle('x'), []);
    assert.equal(await codex.getSessionTitle(ID), null);
  } finally {
    process.env.PATH = PATH;
    process.chdir(before);
  }
  clean();
});

test(
  'the .bat starters take node from PATH, not from the current folder',
  { skip: !windows && 'only on Windows' },
  (t) => {
    const { root, clean } = room(t);
    // A plain folder, because cmd.exe is started by hand here.
    const plain = path.join(root, 'plain');
    fs.mkdirSync(plain);
    for (const name of ['node.bat', 'node.cmd'])
      fs.writeFileSync(path.join(plain, name), '@mkdir "%~dp0RAN"\r\n');
    for (const tool of ['sesh-falcon', 'sesh-hound', 'sesh-nautilus', 'sesh-stork']) {
      const { status, stdout, stderr } = spawnSync(
        path.join(process.env.SystemRoot, 'System32', 'cmd.exe'),
        ['/d', '/c', path.join(AS, tool, 'bin', `${tool}.bat`), '--help'],
        { cwd: plain, encoding: 'utf8' },
      );
      assert.equal(status, 0, stderr);
      assert.match(stdout, /Usage/, tool);
    }
    clean();
  },
);

test('a title is searched for, never run', async (t) => {
  const { home, project, bin, run, clean, folder } = room(t);
  if (!windows) fs.writeFileSync(path.join(bin, 'sqlite3'), '#!/bin/sh\ncat >/dev/null\n', { mode: 0o755 });
  const dbPath = path.join(folder(path.basename(home), '.codex', 'sqlite'), 'codex-dev.db');
  fs.writeFileSync(dbPath, '');
  const { createSessionDiscovery } = require('../../../lib/session-discovery.js');
  const codex = createSessionDiscovery('codex', { dbPath, sessionsRoot: home });
  const before = process.cwd();
  process.chdir(project);
  t.after(() => process.chdir(before));
  for (const title of HOSTILE) {
    run(path.join(HOUND, 'sesh-hound-extended.js'), ['--by-title', title]);
    await codex.findSessionByTitle(title);
    await codex.getSessionTitle(title);
  }
  clean();
  process.chdir(before);
});

test('the program behind an npm command file is found', () => {
  const at = path.join('some', 'folder');
  assert.deepEqual(
    programBehind('"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*', at),
    { file: process.execPath, first: [path.join(at, 'node_modules', '@openai', 'codex', 'bin', 'codex.js')] },
  );
  assert.deepEqual(programBehind('"%dp0%\\node_modules\\x\\claude.exe"   %*', at), {
    file: path.join(at, 'node_modules', 'x', 'claude.exe'),
    first: [],
  });
  assert.equal(programBehind('@call something %*', at), null);
});

test('real model names are accepted', () => {
  for (const model of [
    'opus', 'claude-opus-4-1[1m]', 'gpt-5-codex', 'qwen/qwen3.5-9b', 'qwen3:4b',
    'claude-sonnet-4@20250514', 'us.anthropic.claude-sonnet-4-20250514-v1:0',
  ]) assert.equal(checkModel(model), model);
});
