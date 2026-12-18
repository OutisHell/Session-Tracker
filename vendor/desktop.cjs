// Adapted from Moyf/orca-session-deck-plus v0.2.8 (MIT, see LICENSE.txt).
// Only read tabs and sidebar thumbnails, show a workspace/pane, select a tab or cancel one chosen turn.
// Narrow desktop adapter for the installed Orca local runtime. Mirrors Orca's
// runtime-rpc-socket-metadata, runtime-bootstrap and CLI connection/transport.
// This adapter never opens a network socket, launches a shell, or exposes an RPC
// dispatcher to the panel. Existing authenticated desktop owner session only.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createConnection } = require('node:net');
const { randomUUID, createHash } = require('node:crypto');
const pathKey = p => process.platform === 'win32' ? p.toLowerCase() : p;
const equal = (a,b) => pathKey(a) === pathKey(b);
const localAbsolute = p => typeof p === 'string' && path.isAbsolute(p) && !/^[/\\]{2}/.test(p);
function safePath(p) {
  if (!localAbsolute(p) || !equal(fs.realpathSync.native(p),path.resolve(p))) return false;
  return !fs.lstatSync(p).isSymbolicLink();
}


const reads = new Set(['session.tabs.list', 'sidebarInputs.repoIcons']);
const writes = new Set(['session.tabs.activate', 'agentSession.cancel', 'terminal.reveal']);
const fail = (stage = 'guard') => Object.assign(new Error('Local Orca session unavailable.'), { code: 'local_unavailable', stage });
function endpointFor(meta, platform = process.platform, profile = process.env.ORCA_USER_DATA_PATH) {
  if (!meta || typeof meta.runtimeId !== 'string' || !/^[\w-]{4,128}$/.test(meta.runtimeId) ||
      !Number.isSafeInteger(meta.pid) || meta.pid < 1 || typeof meta.authToken !== 'string' ||
      !meta.authToken.length || meta.authToken.length > 4096) throw fail();
  if (!['win32', 'darwin'].includes(platform)) throw fail();
  const pipes = (Array.isArray(meta.transports) ? meta.transports : [meta.transport]).filter(t => t?.kind === (platform === 'win32' ? 'named-pipe' : 'unix'));
  let expected = '\\\\.\\pipe\\orca-' + meta.pid + '-' + meta.runtimeId.slice(0, 4);
  if (platform === 'darwin') {
    if (!localAbsolute(profile) || !safePath(profile) || typeof process.getuid !== 'function') throw fail();
    const name = `o-${meta.pid}-${meta.runtimeId.slice(0, 4)}.sock`;
    const local = path.join(profile, name);
    // Orca relocates Unix sockets whose UTF-8 path exceeds Darwin's 103-byte limit.
    const short = `/tmp/.orca-daemon-${process.getuid()}/${createHash('sha256').update(profile).digest('hex').slice(0, 12)}`;
    expected = Buffer.byteLength(local) <= 103 ? local : path.join(short, name);
    const dirs = [profile, ...(expected === local ? [] : [path.dirname(short), short])];
    for (const dir of dirs) {
      const st = fs.lstatSync(dir);
      if (!st.isDirectory() || st.uid !== process.getuid() || (st.mode & 0o077)) throw fail();
    }
    const st = fs.lstatSync(expected);
    if (!st.isSocket() || st.uid !== process.getuid() || (st.mode & 0o077)) throw fail();
  }
  if (pipes.length !== 1 || pipes[0].endpoint !== expected) throw fail();
  return expected;
}
function readOwnerSession() {
  const profile = process.env.ORCA_USER_DATA_PATH;
  const desktop = process.platform === 'win32' ? /^orca\.exe$/i.test(path.basename(process.execPath))
    : process.platform === 'darwin' && /\/Contents\/(?:MacOS\/Orca|Frameworks\/Orca Helper\.app\/Contents\/MacOS\/Orca Helper)$/.test(process.execPath) && safePath(process.execPath);
  if (!desktop || !localAbsolute(profile) || !safePath(profile)) throw fail();
  const file = path.join(profile, 'orca-runtime.json');
  if (!safePath(file)) throw fail();
  const fd = fs.openSync(file, 'r');
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size < 1 || st.size > 65536) throw fail();
    const buf = Buffer.alloc(st.size + 1);
    try {
      if (fs.readSync(fd, buf, 0, buf.length, 0) !== st.size || !safePath(file)) throw fail();
      const meta = JSON.parse(buf.subarray(0, st.size).toString('utf8'));
      const endpoint = endpointFor(meta);
      return { runtimeId: meta.runtimeId, endpoint, authToken: meta.authToken };
    } finally { buf.fill(0); }
  } finally { fs.closeSync(fd); }
}
function exchange(owner, method, params, timeout, signal) {
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const socket = createConnection(owner.endpoint);
    let size = 0, tail = '', settled = false;
    const finish = (ok, value, stage = 'transport') => {
      if (settled) return;
      settled = true; signal?.removeEventListener('abort', abort); clearTimeout(timer); socket.destroy(); tail = '';
      if (ok) resolve(value); else reject(fail(stage)); // never expose raw IPC errors or payloads
    };
    const timer = setTimeout(() => finish(false, null, 'timeout'), Math.max(1, Math.min(timeout, 15000)));
    const abort = () => finish(false, null, 'cancelled');
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort, { once: true });
    socket.once('error', () => finish(false));
    socket.once('close', () => finish(false));
    socket.once('connect', () => {
      if (signal?.aborted) return abort();
      socket.write(JSON.stringify({ id, method, params, authToken: owner.authToken }) + '\n');
    });
    socket.setEncoding('utf8');
    socket.on('data', chunk => {
      size += Buffer.byteLength(chunk);
      if (size > 16 * 1024 * 1024) return finish(false);
      tail += chunk;
      let nl;
      while (!settled && (nl = tail.indexOf('\n')) !== -1) {
        const line = tail.slice(0, nl); tail = tail.slice(nl + 1);
        if (!line.trim()) continue;
        try {
          const frame = JSON.parse(line);
          if (frame?._keepalive === true) continue;
          if (frame?.id !== id || frame._meta?.runtimeId !== owner.runtimeId) return finish(false, null, 'response_identity');
          if (frame.ok !== true) {
            const category = ['invalid_argument', 'permission_denied', 'timeout', 'not_found', 'method_not_found'].includes(frame.error?.code)
              ? frame.error.code : 'rpc_error';
            return finish(false, null, category);
          }
          finish(true, frame.result);
        } catch { finish(false); }
      }
    });
  });
}
async function connectLocal(authorize) {
  if (!authorize || !await authorize(false)) throw fail();
  const owner = readOwnerSession();
  return { metadata: { runtimeId: owner.runtimeId },
    async read(method, params, timeout = 15000, signal) {
      const write = writes.has(method);
      if (method === 'terminal.reveal' && (!/^runtime:[\w-]{1,160}$/.test(params?.executionHostId) ||
          !params.worktreeId || !params.tabId || [params.worktreeId, params.tabId, params.leafId ?? ''].some(
            value => typeof value !== 'string' || value.length > 8192 || /[\x00-\x1f]/.test(value)) ||
          Object.keys(params).some(key => !['executionHostId','worktreeId','tabId','leafId'].includes(key)))) throw fail();
      if (method === 'sidebarInputs.repoIcons' && (!Array.isArray(params?.ids) ||
          params.ids.length > 16 || !params.ids.every(id=>typeof id==='string' && /^[\w-]{1,64}$/.test(id)))) throw fail();
      if (method === 'agentSession.cancel' && (!params?.turnId || !params.envelope?.sessionId ||
          params.scope || params.prompt || params.taskId)) throw fail();
      if ((!write && !reads.has(method)) || !await authorize(write)) throw fail();
      const current = readOwnerSession();
      if (current.runtimeId !== owner.runtimeId || current.endpoint !== owner.endpoint || current.authToken !== owner.authToken) throw fail();
      if (signal?.aborted) throw fail();
      const result = await exchange(current, method, params, timeout, signal);
      if (readOwnerSession().runtimeId !== owner.runtimeId) throw fail();
      return result;
    }
  };
}
module.exports = { connectLocal };
