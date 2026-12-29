// Asks one address which model server it is and what its models are.
//
// Every model gets the same fields. null means the server doesn't say:
//   id, name   what to send as "model", and the name to show
//   type       chat | embedding | other | null
//   loaded     in memory now
//   context    tokens it takes in as it's set up now
//   contextMax tokens it could take in
//   tools      can call tools
//   billions   parameters, in billions
//   quant, bytes
//   cloud      the server passes requests on to another company or machine
const { inTurns, request } = require('./http.cjs');

const EMBEDDING = /embed|(^|[-_/])(bge|gte|e5|minilm)[-_]/i;
const NOT_CHAT = /rerank|whisper|(^|[-_/])tts|stable-diffusion|flux/i;

// Any program can answer, with anything in its list.
const objects = (list) =>
  Array.isArray(list)
    ? list.filter((one) => one && typeof one === 'object')
    : [];

// Nobody has this many models. A longer list would only hold everything up, so
// of such a list the loaded ones are read, then the first.
const MOST = 500;
const few = (list, isLoaded = () => false) =>
  list.length > MOST
    ? [
        ...list.filter((one) => isLoaded(one)),
        ...list.filter((one) => !isLoaded(one)),
      ].slice(0, MOST)
    : list;

const number = (value) =>
  Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null;

// "8B", "26B-A4B", "360M" or a name that holds one, such as "qwen3-8b".
function billionsFrom(text) {
  const match = /(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)\s?([bm])(?![a-z0-9])/i.exec(
    text || '',
  );
  if (!match) return null;
  return match[2].toLowerCase() === 'm'
    ? Number(match[1]) / 1000
    : Number(match[1]);
}

const typeFromName = (name) => {
  if (EMBEDDING.test(name)) return 'embedding';
  return NOT_CHAT.test(name) ? 'other' : null;
};

const model = (fields) => ({
  name: fields.id,
  type: null,
  loaded: null,
  context: null,
  contextMax: null,
  tools: null,
  billions: billionsFrom(fields.id),
  quant: null,
  bytes: null,
  cloud: false,
  ...fields,
});

// LM Studio 0.4 and later: GET /api/v1/models. Its documentation doesn't say
// whether a model that was loaded by hand in the app is listed there as an
// instance. The older list has a state for every model, so a model without an
// instance counts as loaded when the older list says so.
function fromLmStudio(list, older = []) {
  const byHand = new Map(
    older.filter((one) => one.state === 'loaded').map((one) => [one.id, one]),
  );
  const isLoaded = (entry) =>
    Boolean(entry.loaded_instances?.length) || byHand.has(entry.key);
  return few(list, isLoaded).map((entry) => {
    const other = byHand.get(entry.key);
    const instances = entry.loaded_instances?.length
      ? entry.loaded_instances
      : other
        ? [{ config: { context_length: other.loaded_context_length } }]
        : [];
    const [instance] = [...instances].sort(
      (a, b) =>
        (b.config?.context_length || 0) - (a.config?.context_length || 0),
    );
    const types = { llm: 'chat', embedding: 'embedding' };
    return model({
      id: instance?.id || entry.key,
      key: entry.key,
      name: entry.display_name || entry.key,
      type: types[entry.type] || 'other',
      loaded: Boolean(instance),
      context: number(instance?.config?.context_length),
      contextMax: number(entry.max_context_length),
      tools: entry.capabilities?.trained_for_tool_use ?? null,
      billions: billionsFrom(entry.params_string) ?? billionsFrom(entry.key),
      quant: entry.quantization?.name ?? null,
      bytes: number(entry.size_bytes),
    });
  });
}

// Earlier LM Studio: GET /api/v0/models.
function fromOldLmStudio(list) {
  const types = { llm: 'chat', vlm: 'chat', embeddings: 'embedding' };
  return few(list, (entry) => entry.state === 'loaded').map((entry) =>
    model({
      id: entry.id,
      type: types[entry.type] || 'other',
      loaded: entry.state === 'loaded',
      context: number(entry.loaded_context_length),
      contextMax: number(entry.max_context_length),
      tools: Array.isArray(entry.capabilities)
        ? entry.capabilities.includes('tool_use')
        : null,
      quant: entry.quantization ?? null,
    }),
  );
}

async function ollamaRunning(base, options) {
  const { json } = await request(`${base}/api/ps`, options);
  if (!Array.isArray(json?.models)) return null;
  return new Map(
    objects(json?.models).map((one) => [one.model || one.name, one]),
  );
}

// How many models Ollama is asked about at the same time, and for how many
// times the wait for one answer. The rest is shown without the details.
const AT_ONCE = 8;
const PATIENCE = 4;

async function fromOllama(base, tags, options) {
  const running = (await ollamaRunning(base, options)) || new Map();
  const until = performance.now() + (options.timeout || 1500) * PATIENCE;
  const nameOf = (entry) => entry.model || entry.name;
  return inTurns(
    few(tags, (entry) => running.has(nameOf(entry))),
    AT_ONCE,
    async (entry) => {
      const id = nameOf(entry);
      const left = Math.min(options.timeout || 1500, until - performance.now());
      const { json: more } =
        left > 0
          ? await request(`${base}/api/show`, {
              ...options,
              timeout: left,
              body: { model: id },
            })
          : {};
      const can = Array.isArray(more?.capabilities) ? more.capabilities : null;
      const live = running.get(id);
      const longest = Object.entries(more?.model_info || {}).find(([name]) =>
        name.endsWith('.context_length'),
      );
      const set = /^num_ctx\s+(\d+)/m.exec(more?.parameters || '');
      const cloud = Boolean(
        entry.remote_host || entry.remote_model || more?.remote_host,
      );
      let type = typeFromName(id);
      if (can) {
        type = 'other';
        if (can.includes('embedding')) type = 'embedding';
        if (can.includes('completion')) type = 'chat';
      }
      return model({
        id,
        type,
        loaded: Boolean(live),
        context: number(live?.context_length) ?? number(set?.[1]),
        contextMax: number(longest?.[1]),
        tools: can ? can.includes('tools') : null,
        billions:
          billionsFrom(entry.details?.parameter_size) ?? billionsFrom(id),
        quant: entry.details?.quantization_level || null,
        bytes: cloud ? null : number(entry.size),
        cloud,
      });
    },
  );
}

function fromLlamaCpp(list, props) {
  return few(list, (entry) => entry.status?.value === 'loaded').map((entry) =>
    model({
      id: entry.id,
      type: typeFromName(entry.id) || 'chat',
      // A router lists models that it hasn't started yet.
      loaded: entry.status ? entry.status.value === 'loaded' : true,
      context: number(entry.meta?.n_ctx),
      contextMax: number(entry.meta?.n_ctx_train),
      tools: props?.chat_template_caps?.supports_tools ?? null,
      billions:
        (number(entry.meta?.n_params) || 0) / 1e9 || billionsFrom(entry.id),
      quant: entry.meta?.ftype || null,
      bytes: number(entry.meta?.size),
    }),
  );
}

// vLLM loads its models at the start. It doesn't say whether it was started
// with tool calling, which is off by default.
const fromVllm = (list) =>
  few(list).map((entry) =>
    model({
      id: entry.id,
      type: typeFromName(entry.id),
      loaded: true,
      context: number(entry.max_model_len),
      contextMax: number(entry.max_model_len),
    }),
  );

const plain = (list) =>
  few(list).map((entry) =>
    model({ id: entry.id, type: typeFromName(entry.id) }),
  );

// Resolves to null when nothing there answers like a model server. With
// tellLate, a server that didn't answer in time comes back as { late: true }.
async function ask(base, { timeout, tellLate } = {}) {
  const options = { timeout };
  const get = async (path) => (await request(`${base}${path}`, options)).json;
  const first = await request(`${base}/v1/models`, options);
  if (first.late && tellLate) return { url: base, late: true, models: [] };
  if (first.status === 401 || first.status === 403)
    return { url: base, kind: null, version: null, locked: true, models: [] };
  const list = first.json?.data;
  // Ollama has sent null in place of an empty list.
  if (first.json?.object !== 'list' || !(Array.isArray(list) || list === null))
    return null;
  const entries = objects(list).filter(({ id }) => typeof id === 'string');
  const found = (kind, models, version = null, listed = entries) => ({
    url: base,
    kind,
    version,
    locked: false,
    models,
    ...(listed.length > MOST && { unread: listed.length - MOST }),
  });
  const owner = entries[0]?.owned_by;
  if (owner === 'llamacpp') {
    const props = await get('/props');
    return found(
      'llama.cpp',
      fromLlamaCpp(entries, props),
      props?.build_info || null,
    );
  }
  if (owner === 'vllm')
    return found('vLLM', fromVllm(entries), (await get('/version'))?.version);
  const [studio, tags] = await Promise.all([
    get('/api/v1/models'),
    get('/api/tags'),
  ]);
  const keyed = objects(studio?.models).filter(({ key }) => key);
  if (keyed.length || studio?.models?.length === 0) {
    const older = await request(`${base}/api/v0/models`, options);
    return {
      ...found(
        'LM Studio',
        fromLmStudio(keyed, objects(older.json?.data)),
        null,
        keyed,
      ),
      // Without the older list, a model could be loaded and not show it.
      ...(!older.status && { unsure: true }),
    };
  }
  if (Array.isArray(tags?.models)) {
    const tagged = objects(tags.models).filter(
      (one) => typeof (one.model || one.name) === 'string',
    );
    return found(
      'Ollama',
      await fromOllama(base, tagged, options),
      (await get('/api/version'))?.version,
      tagged,
    );
  }
  const old = objects((await get('/api/v0/models'))?.data);
  if (old.length && old.every((one) => one.state))
    return found('LM Studio', fromOldLmStudio(old), null, old);
  return found('unknown', plain(entries));
}

// Names come from whatever answered. One with control characters in it could
// change what a terminal shows, so such a model is left out.
const isShowable = (text) =>
  typeof text === 'string' && text.length <= 300 && !/\p{C}/u.test(text);

// A server whose answers make no sense is left out, and the others still count.
async function identify(base, options) {
  const server = await ask(base, options).catch(() => null);
  return (
    server && {
      ...server,
      models: server.models.filter(
        ({ id, key = id, name = id }) =>
          isShowable(id) && isShowable(key) && isShowable(name),
      ),
    }
  );
}

const unlisted = (id) => model({ id });

module.exports = {
  billionsFrom,
  identify,
  isShowable,
  ollamaRunning,
  unlisted,
};
