// The commands themselves, started with as little as a person would type. All
// sessions are made up, and the home folder is a new one each time.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readSessionFacts } = require('./session-facts.js');

const TOOLS = path.join(__dirname, '../AS');
const CODEX = '0199a213-81a0-7800-8aa0-bbab2a035a53';
const CLAUDE = '5b0c7a52-6f0e-4b77-9a53-0f8d2f1a9c11';
const at = (n) => `2026-01-05T09:00:0${n}.123Z`;

function rooms(t) {
  const home = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'session-facts-')),
  );
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const work = path.join(home, 'work');
  fs.mkdirSync(work);
  const write = (name, records) => {
    const file = path.join(home, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      records.map((record) => `${JSON.stringify(record)}\n`).join(''),
    );
    return file;
  };
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  delete env.CODEX_HOME;
  delete env.CLAUDE_CONFIG_DIR;
  const run = (tool, ...args) => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [path.join(TOOLS, tool), ...args],
      { cwd: work, env, encoding: 'utf8' },
    );
    return { status, output: stdout + stderr, stdout };
  };
  const codex = (id = CODEX, more = []) =>
    write(
      `.codex/sessions/2026/01/05/rollout-2026-01-05T09-00-00-${id}.jsonl`,
      [
        {
          timestamp: at(0),
          type: 'session_meta',
          payload: {
            id,
            cwd: work,
            base_instructions: { text: 'x'.repeat(9000) },
          },
        },
        {
          timestamp: at(1),
          type: 'turn_context',
          payload: { model: 'old-one' },
        },
        ...[1, 2, 3, 4].map((n) => ({
          timestamp: at(n),
          type: 'response_item',
          payload: { type: 'message', role: 'user', content: [] },
        })),
        {
          timestamp: at(3),
          type: 'compacted',
          payload: { message: '', replacement_history: [] },
        },
        {
          timestamp: at(5),
          type: 'turn_context',
          payload: { model: 'new-one' },
        },
        ...more,
      ],
    );
  const claudeRecords = [1, 2, 3, 4].map((n) => ({
    type: n % 2 ? 'user' : 'assistant',
    sessionId: CLAUDE,
    cwd: work,
    timestamp: at(n),
    message: {
      role: n % 2 ? 'user' : 'assistant',
      model: n % 2 ? undefined : 'made-up-model',
      content:
        n % 2 ? `Question ${n}` : [{ type: 'text', text: `Answer ${n}` }],
    },
  }));
  return { home, work, run, write, codex, claudeRecords };
}

test('a session says its id, folder and last model', (t) => {
  const { work, codex, write, claudeRecords } = rooms(t);
  const facts = (file) => {
    const { file: _, ...rest } = readSessionFacts(file, { model: true });
    return rest;
  };
  assert.deepEqual(facts(codex()), {
    harness: 'codex',
    sessionId: CODEX,
    cwd: work,
    model: 'new-one',
  });
  assert.deepEqual(facts(write('a.jsonl', claudeRecords)), {
    harness: 'claude-code',
    sessionId: CLAUDE,
    cwd: work,
    model: 'made-up-model',
  });
});

test('sesh-stork needs only the file', (t) => {
  const { home, work, run, write, claudeRecords } = rooms(t);
  const file = write('done.jsonl', claudeRecords);
  const { status, stdout, output } = run(
    'sesh-stork/bin/sesh-stork.js',
    file,
    '--no-verify',
    '--json',
  );
  assert.equal(status, 0, output);
  const { destFile, cwd } = JSON.parse(stdout);
  assert.equal(cwd, work);
  assert.equal(path.basename(destFile), `${CLAUDE}.jsonl`);
  assert.ok(destFile.startsWith(path.join(home, '.claude', 'projects')));

  // An id that the file doesn't have would make a session nobody can open.
  const wrong = run(
    'sesh-stork/bin/sesh-stork.js',
    file,
    '--session-id',
    CODEX,
    '--no-verify',
  );
  assert.equal(wrong.status, 1);
  assert.match(wrong.output, /the file says/);
});

test('sesh-stork uses this folder when the named one is not here', (t) => {
  const { home, work, run, write, claudeRecords } = rooms(t);
  const file = write(
    'done.jsonl',
    claudeRecords.map((record) => ({
      ...record,
      cwd: path.join(home, 'on-another-machine'),
    })),
  );
  const { stdout } = run(
    'sesh-stork/bin/sesh-stork.js',
    file,
    '--no-verify',
    '--json',
  );
  assert.equal(JSON.parse(stdout).cwd, work);
});

test('sesh-falcon takes session, folder and model from a Codex log', (t) => {
  const { work, run, codex } = rooms(t);
  codex();
  const falcon = 'sesh-falcon/bin/sesh-falcon.js';
  const { status, stdout, output } = run(
    falcon,
    '--no-skip-permissions',
    '--dry-run',
    '--json',
  );
  assert.equal(status, 0, output);
  const { harness, program, args, cwd } = JSON.parse(stdout);
  assert.deepEqual(
    { harness, program, args, cwd },
    {
      harness: 'codex',
      program: 'codex',
      args: ['resume', CODEX, '--model', 'new-one', '--cd', work],
      cwd: work,
    },
  );
  // How much the agent may do is still for the caller to say.
  const unsaid = run(falcon, '--dry-run');
  assert.equal(unsaid.status, 1);
  assert.match(unsaid.output, /skipPermissions/);
});

test('sesh-falcon still asks which model for Claude Code', (t) => {
  const { run, write, claudeRecords } = rooms(t);
  write(`.claude/projects/-work/${CLAUDE}.jsonl`, claudeRecords);
  const falcon = 'sesh-falcon/bin/sesh-falcon.js';
  const unsaid = run(falcon, '--no-skip-permissions', '--dry-run');
  assert.equal(unsaid.status, 1);
  assert.match(unsaid.output, /"model" is required/);
  const said = run(
    falcon,
    '--model',
    'big-one',
    '--no-skip-permissions',
    '--dry-run',
  );
  assert.equal(said.status, 0, said.output);
  assert.match(said.output, new RegExp(`${CLAUDE}\\.jsonl["']? --model big-one`));
});

test('sesh-nautilus finds the original and names the output', (t) => {
  const { run, write, codex, claudeRecords } = rooms(t);
  codex();
  const other = '0199a213-81a0-7800-8aa0-bbab2a035a99';
  write(
    `.codex/sessions/2026/01/06/rollout-2026-01-06T09-00-00-${other}.jsonl`,
    [
      {
        timestamp: '2026-01-06T09:00:00.000Z',
        type: 'session_meta',
        payload: {},
      },
    ],
  );
  const converted = write('converted.jsonl', claudeRecords);
  const nautilus = 'sesh-nautilus/bin/sesh-nautilus.js';
  const { status, stdout, output } = run(nautilus, converted, '--json');
  assert.equal(status, 0, output);
  const result = JSON.parse(stdout);
  assert.equal(result.insertedCount, 1);
  assert.match(result.output, /converted\.chambered\.jsonl$/);
  assert.match(fs.readFileSync(result.output, 'utf8'), /compact_boundary/);
  // A second run doesn't write over the first.
  const again = JSON.parse(run(nautilus, converted, '--json').stdout);
  assert.match(again.output, /converted\.chambered-2\.jsonl$/);
});

test('sesh-nautilus tells two files apart, and says when two originals fit', (t) => {
  const { run, write, codex, claudeRecords } = rooms(t);
  const original = codex();
  const converted = write('converted.jsonl', claudeRecords);
  const nautilus = 'sesh-nautilus/bin/sesh-nautilus.js';
  for (const files of [
    [original, converted],
    [converted, original],
  ])
    assert.equal(
      JSON.parse(run(nautilus, ...files, '--json').stdout).insertedCount,
      1,
    );
  codex('0199a213-81a0-7800-8aa0-bbab2a035a99');
  const unsure = run(nautilus, converted);
  assert.equal(unsure.status, 1);
  assert.match(unsure.output, /More than one Codex session fits/);
});

test('sesh-bee reads what Claude Code writes, and only the file it is given', (t) => {
  const { work, run, write, claudeRecords } = rooms(t);
  const bee = 'sesh-bee/bin/sesh-bee.mjs';
  const file = write(`.claude/projects/-work/${CLAUDE}.jsonl`, claudeRecords);
  for (const args of [[], ['--session', ''], ['--session', 'not-there.jsonl']])
    assert.equal(run(bee, ...args).status, 1);
  assert.deepEqual(fs.readdirSync(work), []);
  const { status, output } = run(bee, '--session', file);
  assert.equal(status, 0, output);
  const text = fs.readFileSync(path.join(work, 'microfiche-output.md'), 'utf8');
  assert.match(text, /4 real dialogue turns/);
  assert.match(text, /Answer 4/);
});

// Values that a file could hold to make a tool do something else.
const HOSTILE = [
  '$(mkdir RAN)',
  '`mkdir RAN`',
  'x; mkdir RAN #',
  'x & mkdir RAN',
  'x" & mkdir RAN & "',
  'x\nmkdir RAN',
  '../../../escaped',
  '..\\..\\escaped',
  '--dangerously-skip-permissions',
  `${CLAUDE}; mkdir RAN`,
  { toString: 'x' },
  ['x'],
  7,
];

test('an id, a model or a folder of the wrong form is left out', (t) => {
  const { work, write, codex } = rooms(t);
  const read = (records) =>
    readSessionFacts(write('one.jsonl', records), { model: true });
  for (const value of HOSTILE) {
    assert.equal(
      read([{ type: 'user', sessionId: value, cwd: work }]).sessionId,
      null,
    );
    assert.equal(
      read([{ type: 'session_meta', payload: { id: value, cwd: work } }])
        .sessionId,
      null,
    );
    assert.equal(
      read([{ type: 'user', sessionId: CLAUDE, cwd: value }]).cwd,
      null,
    );
    const file = codex(CODEX, [
      { type: 'turn_context', payload: { model: value } },
    ]);
    assert.equal(readSessionFacts(file, { model: true }).model, null);
  }
  // Folders on another computer, which Windows would sign in to.
  for (const cwd of ['\\\\host\\share', '//host/share', '/\\host/share', 'here', '/a\u0007'])
    assert.equal(read([{ type: 'user', sessionId: CLAUDE, cwd }]).cwd, null);
  for (const [cwd, taken] of [
    ['C:\\work', 'C:\\work'],
    ['\\\\?\\C:\\work', 'C:\\work'],
    ['/home/me/my project', '/home/me/my project'],
  ])
    assert.equal(read([{ type: 'user', sessionId: CLAUDE, cwd }]).cwd, taken);
});

test('a hostile file starts nothing and is delivered nowhere', (t) => {
  const { home, work, run, write } = rooms(t);
  for (const value of HOSTILE) {
    const claude = write('a.jsonl', [
      { type: 'user', sessionId: value, cwd: work },
    ]);
    assert.equal(run('sesh-stork/bin/sesh-stork.js', claude).status, 1);
    const falcon = (...records) =>
      run(
        'sesh-falcon/bin/sesh-falcon.js',
        '--session',
        write('b.jsonl', records),
        '--no-skip-permissions',
      );
    const meta = (id) => ({ type: 'session_meta', payload: { id, cwd: work } });
    const model = (name) => ({ type: 'turn_context', payload: { model: name } });
    assert.equal(falcon(meta(value), model('new-one')).status, 1);
    assert.equal(falcon(meta(CODEX), model(value)).status, 1);
  }
  assert.deepEqual(fs.readdirSync(work), []);
  assert.deepEqual(fs.readdirSync(home).sort(), ['a.jsonl', 'b.jsonl', 'work']);
});

test('sesh-stork starts nothing in a folder that only the file names', (t) => {
  const { home, run, write, claudeRecords } = rooms(t);
  const elsewhere = path.join(home, 'elsewhere');
  fs.mkdirSync(elsewhere);
  const file = write(
    'done.jsonl',
    claudeRecords.map((record) => ({ ...record, cwd: elsewhere })),
  );
  const { status, stdout, output } = run(
    'sesh-stork/bin/sesh-stork.js',
    file,
    '--json',
  );
  assert.equal(status, 0, output);
  assert.equal(JSON.parse(stdout).bootResult, null);
  assert.match(output, /only the file names that folder/);
});

test('an empty name, part of an id and a missing terminal pick no session', (t) => {
  const { run, codex, write } = rooms(t);
  const file = codex();
  const falcon = (...args) =>
    run('sesh-falcon/bin/sesh-falcon.js', '--no-skip-permissions', ...args);
  const empty = falcon('--session', '');
  assert.equal(empty.status, 1);
  assert.match(empty.output, /--session needs a value/);
  const nobody = falcon();
  assert.equal(nobody.status, 1);
  assert.match(nobody.output, /Name the session/);
  for (const part of ['2026-01', CODEX.slice(0, 8)]) {
    const { output } = falcon('--session', part, '--model', 'm', '--cwd', '.', '--dry-run');
    assert.doesNotMatch(output, new RegExp(CODEX));
  }
  const whole = falcon('--session', CODEX.toUpperCase(), '--dry-run');
  assert.equal(whole.status, 0, whole.output);
  // The same id twice: neither is picked.
  write(
    `.codex/sessions/2026/01/07/rollout-2026-01-07T09-00-00-${CODEX}.jsonl`,
    [JSON.parse(fs.readFileSync(file, 'utf8').split('\n')[0])],
  );
  const twice = falcon('--session', CODEX, '--dry-run');
  assert.equal(twice.status, 1);
  assert.match(twice.output, /More than one session/);
});

test(
  "sesh-bee's .bat starter takes node from PATH, not from this folder",
  { skip: process.platform !== 'win32' && 'only on Windows' },
  (t) => {
    const { work } = rooms(t);
    for (const name of ['node.bat', 'node.cmd'])
      fs.writeFileSync(path.join(work, name), '@mkdir "%~dp0RAN"\r\n');
    const { status, stdout, stderr } = spawnSync(
      path.join(process.env.SystemRoot, 'System32', 'cmd.exe'),
      ['/d', '/c', path.join(TOOLS, 'sesh-bee', 'bin', 'sesh-bee.bat'), '--help'],
      { cwd: work, encoding: 'utf8' },
    );
    assert.equal(status, 0, stderr);
    assert.match(stdout, /Usage/);
    assert.ok(!fs.existsSync(path.join(work, 'RAN')));
  },
);
