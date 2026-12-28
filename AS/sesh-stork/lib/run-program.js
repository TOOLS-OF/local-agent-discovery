// Starts another program without a shell, and checks the values handed to it.
// Session files come from other machines, so an id, a model name or a folder
// can hold anything. Each one is passed as an argument of its own.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ID = /^[0-9A-Za-z][0-9A-Za-z_-]{0,127}$/;
const MODEL = /^[0-9A-Za-z][\w.:/@[\]-]{0,199}$/;

// A session id also names a file, so it can't hold a separator or a dot.
function checkSessionId(id) {
  if (typeof id !== 'string' || !ID.test(id)) {
    throw new Error(`Not a session id: ${JSON.stringify(id)}. It can hold letters, digits, - and _`);
  }
  return id;
}

const isModel = (model) => typeof model === 'string' && MODEL.test(model);

function checkModel(model) {
  if (!isModel(model)) {
    throw new Error(`Not a model name: ${JSON.stringify(model)}`);
  }
  return model;
}

// The value typed after an option. An empty one is mostly a script's unset
// variable, so it's never taken for "not given".
function valueOf(option, value) {
  if (!value) throw new Error(`${option} needs a value`);
  return value;
}

// npm installs a command on Windows as a .cmd file, and only a shell can run
// one. The file names the program behind it, which can be started directly.
function programBehind(text, folder) {
  const found = text.match(/"%(?:~dp0|dp0%)\\?([^"%]+)"\s+%\*/i);
  if (!found) return null;
  const target = path.join(folder, ...found[1].split('\\'));
  if (/\.exe$/i.test(target)) return { file: target, first: [] };
  if (/\.[cm]?js$/i.test(target)) return { file: process.execPath, first: [target] };
  return null;
}

// Windows looks in the current folder before PATH, and that folder can be one
// a session file named. So the program is looked up here, in PATH alone.
function findProgram(name, env = process.env, platform = process.platform) {
  if (platform !== 'win32') return { file: name, first: [] };
  const key = Object.keys(env).find((one) => one.toUpperCase() === 'PATH');
  const folders = (env[key] || '').split(path.delimiter)
    .map((one) => one.replace(/^"|"$/g, ''))
    .filter((one) => path.isAbsolute(one));
  for (const folder of folders) {
    const exe = path.join(folder, `${name}.exe`);
    if (fs.existsSync(exe)) return { file: exe, first: [] };
    for (const script of [`${name}.cmd`, `${name}.bat`].map((one) => path.join(folder, one))) {
      if (!fs.existsSync(script)) continue;
      const program = programBehind(fs.readFileSync(script, 'utf8'), folder);
      if (program) return program;
      throw new Error(`${script} doesn't say which program it starts, so it can't be started safely`);
    }
  }
  throw new Error(`${name} isn't in PATH`);
}

function runProgram(name, args, options = {}) {
  const { file, first } = findProgram(name, options.env);
  return spawnSync(file, [...first, ...args], { ...options, shell: false });
}

module.exports = { checkSessionId, isModel, checkModel, valueOf, programBehind, findProgram, runProgram };
