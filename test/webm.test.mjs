import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const { WebmFile } = createRequire(import.meta.url)('../webm.js');

const OPEN = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
const part = (id, content) => [...id, 0x40 | (content.length >> 8), content.length & 255, ...content];
const HEAD = [
  ...part([0x1a, 0x45, 0xdf, 0xa3], [0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d]),
  ...[0x18, 0x53, 0x80, 0x67], ...OPEN,
  ...part([0x15, 0x49, 0xa9, 0x66], [0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40]),
  ...part([0x16, 0x54, 0xae, 0x6b], [...part([0xae], [0xd7, 0x81, 1, 0x83, 0x81, 2]), ...part([0xae], [0xd7, 0x81, 2, 0x83, 0x81, 1])]), // sound, then pictures
];
const block = (track, time, key) => [0x80 | track, time >> 8, time & 255, key ? 0x80 : 0, ...new Array(200).fill(track)];
const simple = (...args) => part([0xa3], block(...args));
const group = (track, time, key) => part([0xa0], [...part([0xa1], block(track, time, false)), ...(key ? [] : [0xfb, 0x81, 0xdf])]);
const cluster = (time, ...blocks) => [...[0x1f, 0x43, 0xb6, 0x75], ...OPEN, 0xe7, 0x82, time >> 8, time & 255, ...blocks.flat()];
const FILM = Buffer.from([
  ...HEAD,
  ...cluster(0, simple(2, 0, true), simple(1, 5, true), group(2, 40, false)),
  ...cluster(1000, group(2, 0, false), group(2, 40, false)), // nothing to jump to
  ...cluster(2000, simple(1, 0, true), group(2, 10, true), group(2, 50, false)),
]);

// What ends up on the disk if the browser hands it over in pieces of these sizes.
function written(film, sizes, whole) {
  const file = new WebmFile();
  const parts = [];
  for (let at = 0, i = 0; at < film.length; i++) {
    const long = sizes[i % sizes.length];
    parts.push(Buffer.from(file.add(film.subarray(at, at + long))));
    at += long;
  }
  const { tail, patches } = file.finish(whole);
  const all = Buffer.concat([...parts, tail]);
  for (const { at, bytes } of patches) bytes.copy(all, at);
  return all;
}

// The elements of a file: [id, where, content]. Those of unknown size hold nothing.
function elements(data, from = 0, to = data.length) {
  const found = [];
  for (let at = from; at < to; ) {
    const idLong = Math.clz32(data[at]) - 23;
    const sizeLong = Math.clz32(data[at + idLong]) - 23;
    const body = at + idLong + sizeLong;
    const size = data.subarray(at + idLong, body).reduce((sum, n, i) => sum * 256 + (i ? n : n & (0xff >> sizeLong)), 0);
    const id = data.subarray(at, at + idLong).toString('hex');
    const open = data.subarray(at + idLong, body).equals(Buffer.from(OPEN));
    found.push([id, at, data.subarray(body, open ? body : body + size), open]);
    at = open ? body : body + size;
  }
  return found;
}
const numberOf = (bytes) => bytes.reduce((sum, n) => sum * 256 + n, 0);
const inside = (all, id) => all.find(([one]) => one === id);

test('a finished recording says how long it is and where to jump to', () => {
  const film = written(FILM, [500]);
  const [, segment] = elements(film);
  assert.equal(segment[0], '18538067');
  assert.equal(segment[1] + 12 + segment[2].length, film.length, 'the segment ends with the file');
  const start = segment[1] + 12;
  const top = elements(film, start);
  const info = elements(inside(top, '1549a966')[2]);
  assert.equal(inside(info, '4489')[2].readDoubleBE(), 2090); // the last picture is shown for 40 ms as well

  const clusters = top.filter(([id]) => id === '1f43b675');
  assert.equal(clusters.length, 3);
  assert.ok(clusters.every(([, , , open]) => !open), 'clusters say how large they are');
  const cues = elements(inside(top, '1c53bb6b')[2]).map(([, , cue]) => {
    const [time, place] = elements(cue);
    const [track, at] = elements(place[2]);
    return [numberOf(time[2]), numberOf(track[2]), numberOf(at[2]) + start];
  });
  assert.deepEqual(cues, [[0, 2, clusters[0][1]], [2010, 2, clusters[2][1]]]);

  // And the front says where all of that is.
  for (const [, , seek] of elements(inside(top, '114d9b74')[2])) {
    const [id, at] = elements(seek);
    assert.equal(inside(top, id[2].toString('hex'))[1], numberOf(at[2]) + start);
  }
});

test('it makes no difference how a recording is cut into pieces', () => {
  const film = written(FILM, [FILM.length]);
  for (const sizes of [[1], [7, 90, 3], [150], [41, 400]]) assert.ok(written(FILM, sizes).equals(film), `pieces of ${sizes}`);
});

test('a recording that was cut off still says how long it is', () => {
  const film = written(FILM.subarray(0, FILM.length - 100), [500], false);
  const top = elements(film.subarray(0, film.length), elements(film)[1][1] + 12);
  assert.ok(inside(elements(inside(top, '1549a966')[2]), '4489'));
  assert.ok(!inside(top, '1c53bb6b'));
});

test('a file it does not understand stays as it is', () => {
  for (const film of [Buffer.from('this is no video at all, only a sentence'), Buffer.concat([Buffer.from([0]), FILM]), FILM.subarray(0, 30)]) {
    for (const sizes of [[1], [16], [film.length]]) assert.ok(written(film, sizes).equals(film));
  }
});
