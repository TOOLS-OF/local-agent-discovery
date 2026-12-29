// Stands between Codex and the model server for as long as Codex runs.
//
// Before every request to the model it looks whether the model is still
// loaded, because LM Studio and Ollama unload a model that nobody uses and load
// it again when something is sent. When it's gone, Codex gets the reason and
// the server gets nothing.
//
// Where the model's template needs it, the relay also changes instructions that
// come after the start. Codex sends those as messages from a "developer": its own texts about
// permissions, and what a person's hooks add. Which ones differs by version
// and settings. Some chat templates, Qwen 3.5's among them, then refuse the
// whole request.
const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');

const INSTRUCTING = new Set(['developer', 'system']);

const textOf = (content) =>
  typeof content === 'string'
    ? content
    : (content || []).map((part) => part.text || '').join('\n');

// They stay where they are, so that the server can go on using what it has
// read before, but come from the user. Codex sends a project's AGENTS.md the
// same way.
function settle(body) {
  if (!Array.isArray(body.input)) return body;
  const input = body.input.map((item) =>
    INSTRUCTING.has(item.role)
      ? {
          type: 'message',
          role: 'user',
          content: [
            {
              type: 'input_text',
              text: `<instructions>\n${textOf(item.content)}\n</instructions>`,
            },
          ],
        }
      : item,
  );
  return { ...body, input };
}

// model: the name the model goes by now, when that's known.
function rewrite(bytes, { model, settles }) {
  try {
    const body = JSON.parse(bytes);
    const named = model ? { ...body, model } : body;
    return Buffer.from(JSON.stringify(settles ? settle(named) : named));
  } catch {
    return bytes; // Not something this knows, so it goes on as it came.
  }
}

// Only this machine can reach it, and only at an address with a secret in it.
// look: gives the model's name now, and throws when nothing may be sent. settles: whether instructions that
// come late are changed.
function startRelay(server, { look = async () => {}, settles = true } = {}) {
  const secret = `/${crypto.randomUUID()}`;
  const client = server.startsWith('https:') ? https : http;
  const relay = http.createServer((request, response) => {
    if (!request.url.startsWith(`${secret}/`)) {
      response.writeHead(404);
      return response.end();
    }
    const path = request.url.slice(secret.length);
    const parts = [];
    request.on('data', (part) => parts.push(part));
    request.on('end', async () => {
      const asks = request.method === 'POST' && /\/responses(\?|$)/.test(path);
      let model;
      try {
        if (asks) model = await look();
      } catch (error) {
        response.writeHead(400, { 'content-type': 'application/json' });
        return response.end(
          JSON.stringify({ error: { message: error.message } }),
        );
      }
      if (response.destroyed) return undefined;
      const given = Buffer.concat(parts);
      const bytes = asks ? rewrite(given, { model, settles }) : given;
      const {
        host: _host,
        connection: _connection,
        'transfer-encoding': _encoding,
        'content-length': _length,
        ...headers
      } = request.headers;
      const onward = client.request(
        `${server}${path}`,
        {
          method: request.method,
          headers: {
            ...headers,
            ...(bytes.length && { 'content-length': bytes.length }),
          },
        },
        (answer) => {
          response.writeHead(answer.statusCode, answer.headers);
          answer.on('error', () => response.destroy());
          answer.pipe(response);
        },
      );
      onward.on('error', () => response.destroy());
      // When Codex gives up, the model must stop writing too.
      response.on('close', () => onward.destroy());
      onward.end(bytes);
      return undefined;
    });
  });
  return new Promise((resolve, reject) => {
    relay.on('error', reject);
    relay.listen(0, '127.0.0.1', () =>
      resolve({
        url: `http://127.0.0.1:${relay.address().port}${secret}`,
        stop: () => {
          relay.close();
          relay.closeAllConnections();
        },
      }),
    );
  });
}

module.exports = { settle, startRelay };
