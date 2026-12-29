// Says whether text may go to an address now.
//
// Only the address itself counts, and what this machine sees and remembers
// about it. Whatever else a target says about where it came from is no proof:
// it may be old, or written by anybody.
const net = require('node:net');
const network = require('./network.cjs');
const { trustedAs, useUp } = require('./trust.cjs');

// Names like 127.example.com are somewhere else.
const isHere = (host) =>
  host === 'localhost' ||
  host === '[::1]' ||
  (net.isIPv4(host) && host.startsWith('127.'));

// The address of a server that somebody typed, in one spelling.
function baseOf(address) {
  const url = new URL(
    /^https?:\/\//.test(address) ? address : `http://${address}`,
  );
  return `${url.origin}${url.pathname.replace(/\/+$/, '').replace(/\/v1$/, '')}`;
}

// The network a server is on and its hardware address, as they are now.
async function find(host, port) {
  network.forgetNeighbours();
  const on = (await network.networks()).find((one) => network.isOn(one, host));
  if (!on) return null;
  // Any attempt to reach a machine makes this one note its hardware address.
  if (!(await network.neighbours()).has(host))
    await network.answers(host, port, 5000);
  const mac = (await network.neighbours(host)).get(host) || null;
  return { on, server: { host, port, mac } };
}

// Throws unless text may go to this address. Gives a function that uses up
// trust for one job, for when something is really sent.
//
// endpoint: the address that a person typed, which counts as trust in it.
// job: an object that stands for one piece of work, such as a conversation. It
// holds the trust for one job that this work has used up.
async function allowed(address, { endpoint, job = {} } = {}) {
  const url = new URL(address);
  const nothing = () => {};
  if (isHere(url.hostname)) return nothing;
  if (endpoint && baseOf(endpoint) === baseOf(address)) return nothing;
  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
  const found = net.isIPv4(url.hostname) && (await find(url.hostname, port));
  const entry =
    found && trustedAs(found.server, found.on, job.trust ? [job.trust] : []);
  if (!entry)
    throw new Error(
      `${url.host} isn't trusted now, so nothing was sent. To trust it: model-hound trust ${url.hostname}:${port} --once | --for 8h | --always. Or name it with --endpoint`,
    );
  return () => {
    if (!entry.once) return;
    job.trust = entry;
    useUp(found.server, found.on);
  };
}

module.exports = { allowed, baseOf, isHere };
