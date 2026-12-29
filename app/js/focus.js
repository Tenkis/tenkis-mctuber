// In a video with several people, keeps a square window on one of them. The models
// only see that window, so nobody else gets in, and small people look bigger.
const SIZE = 640;
const HEAD_SIZE = 320;
const JOINTS = [0, 7, 8, 11, 12, 23, 24, 25, 26, 27, 28];

// The square around a person, in pixels: [middle x, middle y, side].
export function squareAround(points, width, height) {
  const seen = JOINTS.map((i) => points[i]).filter((p) => p.visibility > 0.4);
  if (seen.length < 3) return null;
  const [xs, ys] = [seen.map((p) => p.x * width), seen.map((p) => p.y * height)];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const middle = [(x0 + x1) / 2, (y0 + y1) / 2];
  // From the chest up there is less to measure, and the arms still need room.
  const shoulders = Math.hypot((points[11].x - points[12].x) * width, (points[11].y - points[12].y) * height);
  return [...middle, isCloseUp(points) ? Math.max(x1 - x0, y1 - y0, shoulders) * 2.4 : Math.max(x1 - x0, y1 - y0) * 1.55];
}

// Somebody at a desk, filmed without their legs.
export const isCloseUp = (points) => ![25, 26].some((i) => points[i].visibility > 0.5 && points[i].y < 1);

// The square around a head, in pixels: [middle x, middle y, side]. It rests until the
// head leaves its middle, because a window that never rests confuses the models.
export function squareAroundHead(points, width, height, before) {
  const [nose, earL, earR, sL, sR, hL, hR] = [0, 7, 8, 11, 12, 23, 24].map((i) => [points[i].x * width, points[i].y * height]);
  const middle = (...all) => [0, 1].map((k) => all.reduce((sum, p) => sum + p[k], 0) / all.length);
  const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const [x, y] = middle(nose, earL, earR);
  const side = Math.max(apart(sL, sR) * 1.3, apart(middle(sL, sR), middle(hL, hR)) * 0.95, 24);
  if (before) {
    const same = side / before[2] < 1.3 && side / before[2] > 0.75;
    if (same && apart([x, y], before) < before[2] * 0.14) return before;
    if (same) return [x, y, before[2]];
  }
  return [x, y, side];
}

// A picture of nothing but the head: from afar a face is too small for its model.
export class HeadWindow {
  constructor(video) {
    this.video = video;
    this.canvas = Object.assign(document.createElement('canvas'), { width: HEAD_SIZE, height: HEAD_SIZE });
    this.ctx = this.canvas.getContext('2d');
    this.square = null;
  }

  // `points`: the body, in the whole picture.
  draw(points) {
    const { videoWidth: width, videoHeight: height } = this.video;
    this.square = squareAroundHead(points, width, height, this.square);
    const [x, y, side] = this.square;
    this.ctx.fillRect(0, 0, HEAD_SIZE, HEAD_SIZE);
    this.ctx.drawImage(this.video, x - side / 2, y - side / 2, side, side, 0, 0, HEAD_SIZE, HEAD_SIZE);
    return this.canvas;
  }

  // Who stands aside or high in the picture is seen from an angle: how far to the
  // right and up, in radians. A camera's usual height of view is 45 degrees.
  get aside() {
    const [x, y] = this.square;
    const { videoWidth: width, videoHeight: height } = this.video;
    return [x - width / 2, height / 2 - y].map((n) => Math.atan((n / height) * 2 * Math.tan(Math.PI / 8)));
  }

  toPicture(points) {
    const [x, y, side] = this.square;
    const { videoWidth: width, videoHeight: height } = this.video;
    return points.map((p) => ({ ...p, x: (x + (p.x - 0.5) * side) / width, y: (y + (p.y - 0.5) * side) / height, z: ((p.z ?? 0) * side) / width }));
  }
}

// Which square: the one nearest to a point in the picture, or else the most
// prominent, which is big and close to the middle.
export function choose(squares, point, width, height) {
  const score = point
    ? ([x, y, side]) => -Math.hypot(x - point[0] * width, y - point[1] * height) / side
    : ([x, , side]) => side * (1 - 0.6 * Math.abs(x / width - 0.5));
  return squares.reduce((best, one) => (!best || score(one) > score(best) ? one : best), null);
}

export class Focus {
  constructor(video) {
    this.video = video;
    this.canvas = Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE });
    this.ctx = this.canvas.getContext('2d');
    this.path = new Map(); // where the person was, by half seconds of the video
    this.found = false; // is somebody being followed?
    this.closeUp = true;
    this.square = null; // null while following: the whole picture is theirs
    this.wanted = null;
    this.crowd = false; // several people in this video?
    this.missed = 0;
  }

  get #slot() {
    return Math.round(this.video.currentTime * 2);
  }

  // Picks somebody. `detect` finds the people in a picture, `point` is where the
  // user clicked. Without one, whoever was followed before comes first.
  pick(detect, point) {
    const { videoWidth: width, videoHeight: height } = this.video;
    const before = this.square;
    const target = point ?? this.wanted;
    const at = target && [target[0] * width, target[1] * height];
    const around = (people) => people.map((points) => squareAround(points, width, height));
    const there = ([x, y, side]) => Math.max(Math.abs(at[0] - x), Math.abs(at[1] - y)) < side / 2;

    let people = detect(this.video);
    let squares = around(people);
    this.crowd ||= people.length > 1;
    if (at && !squares.some((square) => square && there(square))) {
      // The model overlooks people when there are several. Look again, closer.
      this.fresh = false;
      for (const part of [0.9, 0.45]) {
        this.square = [...at, height * part];
        const found = detect(this.draw()).map((points) => this.toPicture(points));
        const near = around(found);
        if (!near.some((square) => square && there(square))) continue;
        [people, squares, this.crowd] = [found, near, true];
        break;
      }
      this.square = before;
      if (!squares.some((square) => square && there(square))) {
        // Nobody at the click: stay. Somebody who left may come back.
        if (point || (this.crowd && ++this.missed < 3)) return false;
        this.wanted = null;
      }
    }
    const square = choose(squares.filter(Boolean), point ?? this.wanted, width, height);
    if (!square) return false;
    if (point) this.path.clear();
    this.missed = 0;
    this.found = true;
    this.closeUp = isCloseUp(people[squares.indexOf(square)]);
    // Alone at a desk: nobody to keep out, nothing to enlarge.
    const alone = !this.crowd && this.closeUp;
    this.square = alone ? null : square;
    if (alone) this.wanted = null;
    else this.#remember();
    this.fresh = true;
    return true;
  }

  #remember() {
    const [x, y] = this.square;
    this.wanted = [x / this.video.videoWidth, y / this.video.videoHeight];
    this.path.set(this.#slot, this.wanted);
  }

  // The person is out of the window, or the video jumped somewhere else.
  lose() {
    this.found = false;
    this.square = null;
    this.wanted = this.path.get(this.#slot) ?? this.wanted;
  }

  // The picture for the models.
  draw() {
    if (!this.square) return this.video;
    const [x, y, side] = this.square;
    this.ctx.fillRect(0, 0, SIZE, SIZE);
    // One black picture makes the models forget whom they were following.
    if (!this.fresh) this.ctx.drawImage(this.video, x - side / 2, y - side / 2, side, side, 0, 0, SIZE, SIZE);
    this.fresh = false;
    return this.canvas;
  }

  // Points in the window -> points in the whole picture.
  toPicture(points) {
    if (!this.square) return points;
    const [x, y, side] = this.square;
    const { videoWidth: width, videoHeight: height } = this.video;
    return points.map((p) => ({ ...p, x: (x + (p.x - 0.5) * side) / width, y: (y + (p.y - 0.5) * side) / height, z: ((p.z ?? 0) * side) / width }));
  }

  // Width of the window, compared to the whole picture.
  get share() {
    return this.square ? this.square[2] / this.video.videoWidth : 1;
  }

  // Moves the window along, in steps: a window that never rests confuses the models.
  follow(points) {
    if (!this.square) return;
    const next = squareAround(points, this.video.videoWidth, this.video.videoHeight);
    if (!next) return;
    const [x, y, side] = this.square;
    const moved = Math.hypot(next[0] - x, next[1] - y) / side > 0.08;
    const resized = next[2] / side > 1.2 || next[2] / side < 0.7;
    if (moved || resized) this.square = [next[0], next[1], resized ? next[2] : side];
    this.#remember();
  }
}
