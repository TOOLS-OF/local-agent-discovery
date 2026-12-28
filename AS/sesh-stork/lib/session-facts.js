// What a session file says about itself: which agent wrote it, its id, the
// folder it worked in and the model it last used. A command that can read
// these doesn't have to ask for them. The file can come from anywhere, so each
// value is taken only in the form it should have, and otherwise left out.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isModel } = require('./run-program.js');

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i;
const idIn = (name) => name.match(UUID)?.[0].toLowerCase();

const asId = (id) =>
  typeof id === 'string' && id.length === 36 && UUID.test(id) ? id : null;

// A full path. Two separators in front name another computer on Windows, and
// only looking at such a path already signs in there.
const asFolder = (folder) => {
  if (typeof folder !== 'string') return null;
  // Codex can put \\?\ in front of a drive on Windows.
  const short = folder.replace(/^\\\\\?\\(?=[A-Za-z]:\\)/, '');
  return /^(?:[A-Za-z]:[\\/]|\/(?![\\/]))/.test(short) && !/\p{Cc}/u.test(short)
    ? short
    : null;
};

// Runs through the lines of a file of any size. `each` returns true to stop.
function eachLine(file, each) {
  const handle = fs.openSync(file, 'r');
  try {
    const part = Buffer.alloc(1 << 20);
    let rest = Buffer.alloc(0);
    for (let size; (size = fs.readSync(handle, part)) > 0;) {
      let text = Buffer.concat([rest, part.subarray(0, size)]);
      for (
        let end;
        (end = text.indexOf(10)) >= 0;
        text = text.subarray(end + 1)
      )
        if (each(text.toString('utf8', 0, end))) return;
      rest = Buffer.from(text);
    }
    if (rest.length) each(rest.toString('utf8'));
  } finally {
    fs.closeSync(handle);
  }
}

const parse = (line) => {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
};

// Takes from one record what isn't known yet. True once id and folder are.
function take(facts, record) {
  if (!record) return false;
  if (record.type === 'session_meta') {
    facts.harness = 'codex';
    facts.sessionId ||= asId(record.payload?.id);
    facts.cwd ||= asFolder(record.payload?.cwd);
  } else if (record.sessionId) {
    facts.harness ||= 'claude-code';
    if (facts.harness === 'claude-code') {
      facts.sessionId ||= asId(record.sessionId);
      facts.cwd ||= asFolder(record.cwd);
    }
  }
  return Boolean(facts.sessionId && facts.cwd);
}

function readSessionFacts(file, { model = false } = {}) {
  const facts = {
    file,
    harness: null,
    sessionId: null,
    cwd: null,
    model: null,
  };
  let known = false;
  eachLine(file, (line) => {
    if (!known) known = take(facts, parse(line));
    if (!model) return known;
    // Only the last model counts, so the rest of the file is read as well.
    if (line.includes('"turn_context"') || line.includes('"assistant"')) {
      const record = parse(line);
      const used =
        record?.type === 'turn_context'
          ? record.payload?.model
          : record?.type === 'assistant' && record.message?.model;
      if (used && used !== '<synthetic>')
        facts.model = isModel(used) ? used : null;
    }
    return false;
  });
  return facts;
}

const home = () => process.env.USERPROFILE || process.env.HOME || os.homedir();

const roots = {
  'claude-code': () =>
    path.join(
      process.env.CLAUDE_CONFIG_DIR || path.join(home(), '.claude'),
      'projects',
    ),
  codex: () =>
    path.join(
      process.env.CODEX_HOME || path.join(home(), '.codex'),
      'sessions',
    ),
};

function files(folder) {
  let entries = [];
  try {
    entries = fs.readdirSync(folder, { withFileTypes: true });
  } catch {
    // An agent that was never used here has no folder.
  }
  return entries.flatMap((entry) => {
    const full = path.join(folder, entry.name);
    // Claude Code keeps the logs of subagents in a folder of that name.
    if (entry.isDirectory())
      return entry.name === 'subagents' ? [] : files(full);
    return entry.name.endsWith('.jsonl') && UUID.test(entry.name) ? [full] : [];
  });
}

const plain = (folder) => {
  let full = path.resolve(folder);
  try {
    full = fs.realpathSync.native(full);
  } catch {
    // A folder that is gone can still be compared by name.
  }
  return process.platform === 'win32' ? full.toLowerCase() : full;
};

// The sessions from a folder, newest first. It reads no further than it's
// asked to.
function* sessionsFrom(folder, harnesses = Object.keys(roots)) {
  const wanted = plain(folder);
  const found = harnesses
    .flatMap((harness) => files(roots[harness]()))
    .map((file) => ({ file, at: fs.statSync(file).mtimeMs }))
    .sort((a, b) => b.at - a.at);
  for (const { file } of found) {
    const facts = readSessionFacts(file);
    if (facts.cwd && plain(facts.cwd) === wanted) yield facts;
  }
}

// The session that was named by file or whole id, or the newest from the folder
// when none was named.
function findSession(named, folder, harnesses = Object.keys(roots)) {
  if (named === '') throw new Error('The name of the session is empty');
  if (named && fs.existsSync(named) && fs.statSync(named).isFile())
    return readSessionFacts(path.resolve(named));
  if (named) {
    const id = asId(named)?.toLowerCase();
    if (!id) return null;
    const found = harnesses
      .flatMap((harness) => files(roots[harness]()))
      .filter((one) => idIn(path.basename(one)) === id);
    if (found.length > 1)
      throw new Error(
        `More than one session has the id ${id}. Name the file:\n${found.map((one) => `  ${one}`).join('\n')}`,
      );
    return found.length ? readSessionFacts(found[0]) : null;
  }
  return sessionsFrom(folder, harnesses).next().value || null;
}

module.exports = { asFolder, asId, eachLine, findSession, readSessionFacts, sessionsFrom };
