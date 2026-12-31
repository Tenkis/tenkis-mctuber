// Makes a WebM out of MediaRecorder one that players can jump about in. The browser writes it
// like a live stream: it says neither how long it is nor where its pictures are. So room is
// left at the front while it is written, and at the end that is filled in, along with a list
// of the places to jump to. Without that, after a crash, it is the plain file it always was.
//
// An element is an id, a size and that many bytes. All bits of a size set: until the next one.
const ID = {
  ebml: 0x1a45dfa3, segment: 0x18538067, info: 0x1549a966, tracks: 0x1654ae6b, cluster: 0x1f43b675,
  cues: 0x1c53bb6b, seekHead: 0x114d9b74, blank: 0xec, time: 0xe7, simple: 0xa3, group: 0xa0, block: 0xa1,
  refers: 0xfb, duration: 0x4489, track: 0xae, number: 0xd7, kind: 0x83,
};
const VIDEO = 1;
const SEEK_ROOM = 80; // bytes at the front for where everything is
const LENGTH_ROOM = 11; // and for the duration
const MOST_HEAD = 65536;

const idBytes = (id) => {
  const bytes = [];
  for (let rest = id; rest; rest = Math.floor(rest / 256)) bytes.unshift(rest % 256);
  return bytes;
};
const number = (value, bytes) => Array.from({ length: bytes }, (_, i) => Math.floor(value / 256 ** (bytes - 1 - i)) % 256);
const sizeBytes = (size) => (size < 127 ? [0x80 | size] : [0x01, ...number(size, 7)]);
const element = (id, content) => [...idBytes(id), ...sizeBytes(content.length), ...content];
const blank = (bytes) => element(ID.blank, new Array(bytes - 2).fill(0));

// The element that begins at `at`: { id, size (null: unknown), body: where its bytes begin },
// or null if not all of its head is there yet.
function elementAt(data, at) {
  const long = (first) => Math.clz32(first) - 23;
  if (at >= data.length) return null;
  const idLong = long(data[at]);
  const sizeAt = at + idLong;
  if (idLong > 4) throw new Error('not a WebM element');
  if (sizeAt >= data.length) return null;
  const sizeLong = long(data[sizeAt]);
  if (sizeLong > 8) throw new Error('not a WebM size');
  if (sizeAt + sizeLong > data.length) return null;
  let id = 0;
  for (let i = at; i < sizeAt; i++) id = id * 256 + data[i];
  let size = data[sizeAt] & (0xff >> sizeLong);
  let open = size === 0xff >> sizeLong;
  for (let i = 1; i < sizeLong; i++) {
    size = size * 256 + data[sizeAt + i];
    open &&= data[sizeAt + i] === 255;
  }
  return { id, size: open ? null : size, body: sizeAt + sizeLong };
}

function* children(data, from, to) {
  for (let at = from; at < to; ) {
    const found = elementAt(data, at);
    if (!found || found.size === null) return;
    yield found;
    at = found.body + found.size;
  }
}
const valueOf = (data, { body, size }) => data.subarray(body, body + size).reduce((sum, byte) => sum * 256 + byte, 0);

class WebmFile {
  constructor() {
    this.rest = Buffer.alloc(0); // bytes that are not understood yet
    this.at = 0; // how much of the file is written
    this.head = null; // places in it, once its beginning was there
    this.plain = false; // something unknown: left as it is
    this.cues = [];
    this.clusters = []; // [where, how long]
    this.last = this.step = 0;
  }

  // Takes the next bytes from the browser and gives those for the file.
  add(bytes) {
    if (this.plain) return bytes;
    let out = bytes;
    try {
      if (!this.head) {
        this.rest = Buffer.concat([this.rest, bytes]);
        out = this.#begin();
        if (!out) return Buffer.alloc(0);
        bytes = this.rest;
        this.rest = Buffer.alloc(0);
      }
      this.#walk(bytes);
      return out;
    } catch {
      this.plain = true;
      return this.head ? out : this.rest;
    }
  }

  // Everything before the first pictures, with room in it. Leaves the pictures in `rest`.
  #begin() {
    const data = this.rest;
    const parts = {};
    let at = 0;
    for (;;) {
      const found = elementAt(data, at);
      if (!found || (found.id !== ID.segment && found.id !== ID.cluster && found.body + found.size > data.length)) {
        if (data.length > MOST_HEAD) throw new Error('no beginning');
        return null;
      }
      if (found.id === ID.cluster) break;
      parts[found.id] = { ...found, from: at };
      at = found.id === ID.segment ? found.body : found.body + found.size;
    }
    const { [ID.segment]: segment, [ID.info]: info, [ID.tracks]: tracks } = parts;
    if (!segment || segment.size !== null || segment.body - segment.from !== 12 || !info || !tracks || tracks.from < info.from) throw new Error('another order');
    for (const track of children(data, tracks.body, tracks.body + tracks.size)) {
      const about = Object.fromEntries([...children(data, track.body, track.body + track.size)].map((part) => [part.id, part]));
      if (about[ID.kind] && valueOf(data, about[ID.kind]) === VIDEO) this.track ??= valueOf(data, about[ID.number]);
    }
    const roomy = Buffer.from(element(ID.info, [...data.subarray(info.body, info.body + info.size), ...blank(LENGTH_ROOM)]));
    const front = Buffer.concat([data.subarray(0, segment.body), Buffer.from(blank(SEEK_ROOM)), data.subarray(segment.body, info.from)]);
    const infoAt = front.length;
    const between = data.subarray(info.body + info.size, tracks.from);
    this.head = {
      segment: segment.body, seek: segment.body,
      info: infoAt, length: infoAt + roomy.length - LENGTH_ROOM, tracks: infoAt + roomy.length + between.length,
    };
    const begun = Buffer.concat([front, roomy, data.subarray(info.body + info.size, at)]);
    this.at = begun.length;
    this.rest = data.subarray(at);
    return Buffer.concat([begun, this.rest]);
  }

  // Looks for clusters and pictures in what is written now. Blocks can be cut anywhere.
  #walk(bytes) {
    const start = this.at - this.rest.length;
    const data = this.rest.length ? Buffer.concat([this.rest, bytes]) : bytes;
    this.at += bytes.length;
    let at = Math.max(0, (this.next ?? start) - start);
    while (at < data.length) {
      const found = elementAt(data, at);
      if (!found) break;
      const { id, size, body } = found;
      if (id === ID.cluster) {
        this.#endCluster(start + at);
        this.cluster = { from: start + at, body: start + body, open: size === null, time: 0, seen: false };
        at = body;
        continue;
      }
      if (size === null) throw new Error('unknown length');
      // Of a block only the beginning is needed, but of a group all of it.
      const needs = id === ID.group ? size : Math.min(size, 12);
      if (body + needs > data.length && [ID.time, ID.simple, ID.group].includes(id)) break;
      if (id === ID.time) this.cluster.time = valueOf(data, found);
      if (id === ID.simple) this.#block(data, body, (data[body + 3] & 0x80) !== 0);
      if (id === ID.group) {
        const parts = [...children(data, body, body + size)];
        const block = parts.find((part) => part.id === ID.block);
        if (block) this.#block(data, block.body, !parts.some((part) => part.id === ID.refers));
      }
      at = body + size;
    }
    this.next = start + at; // may lie behind what is there
    this.rest = Buffer.from(data.subarray(Math.min(at, data.length)));
  }

  #block(data, at, whole) {
    const track = data[at] & 0x7f;
    const time = this.cluster.time + data.readInt16BE(at + 1);
    if (time > this.last && track === this.track) this.step = time - (this.shown ?? 0);
    if (track === this.track) this.shown = time;
    this.last = Math.max(this.last, time);
    if (track !== this.track || this.cluster.seen) return;
    this.cluster.seen = true;
    if (whole) this.cues.push([time, this.cluster.from - this.head.segment]);
  }

  #endCluster(at) {
    if (this.cluster?.open) this.clusters.push([this.cluster.body - 8, at - this.cluster.body]);
    this.cluster = null;
  }

  // What is still to be written once the last bytes are there: `tail` at the end of the file, and
  // `patches`, [{ at, bytes }], over what was left open. `whole`: false if the end is missing.
  finish(whole = true) {
    if (this.plain || !this.head) return { tail: this.plain ? Buffer.alloc(0) : this.rest, patches: [] };
    const { segment, seek, info, length, tracks } = this.head;
    const end = this.at;
    this.#endCluster(end);
    const cue = ([time, at]) => element(0xbb, [...element(0xb3, number(time, 6)), ...element(0xb7, [...element(0xf7, [this.track]), ...element(0xf1, number(at, 7))])]);
    const tail = Buffer.from(this.cues.length ? element(ID.cues, this.cues.flatMap(cue)) : []);
    const duration = Buffer.alloc(8);
    duration.writeDoubleBE(this.last + Math.min(this.step, 1000));
    const long = { at: length, bytes: Buffer.from([...idBytes(ID.duration), 0x88, ...duration]) };
    if (!whole) return { tail: Buffer.alloc(0), patches: [long] };
    const places = [[ID.info, info], [ID.tracks, tracks], ...(tail.length ? [[ID.cues, end]] : [])];
    const list = element(ID.seekHead, places.flatMap(([id, at]) => element(0x4dbb, [...element(0x53ab, idBytes(id)), ...element(0x53ac, number(at - segment, 7))])));
    const patches = [
      ...this.clusters.map(([at, size]) => [at, [0x01, ...number(size, 7)]]),
      [seek, [...list, ...blank(SEEK_ROOM - list.length)]],
      [segment - 8, [0x01, ...number(end + tail.length - segment, 7)]],
    ];
    return { tail, patches: [long, ...patches.map(([at, bytes]) => ({ at, bytes: Buffer.from(bytes) }))] };
  }
}

module.exports = { WebmFile };
