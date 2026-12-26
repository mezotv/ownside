interface Point {
  x: number;
  y: number;
}

const tolerance = 20;
// A long visit would otherwise simplify its whole path at every move.
const longestPath = 500;

const squaredDistance = (point: Point, start: Point, end: Point) => {
  const width = end.x - start.x;
  const height = end.y - start.y;
  const length = width ** 2 + height ** 2;
  const share =
    length === 0
      ? 0
      : ((point.x - start.x) * width + (point.y - start.y) * height) / length;
  const along = Math.min(1, Math.max(0, share));
  return (
    (point.x - start.x - along * width) ** 2 +
    (point.y - start.y - along * height) ** 2
  );
};

/** Drop points that a straight line nearly passes through. */
export const simplifyPath = (points: readonly Point[]): Point[] => {
  const limit = tolerance ** 2;
  const reduce = (path: readonly Point[]): Point[] => {
    const [start] = path;
    const end = path.at(-1);
    if (!start || !end || path.length < 3) {
      return [...path];
    }
    let farthest = 0;
    let distance = limit;
    for (const [index, point] of path.entries()) {
      const next = squaredDistance(point, start, end);
      if (next > distance) {
        farthest = index;
        distance = next;
      }
    }
    return farthest === 0
      ? [start, end]
      : [
          ...reduce(path.slice(0, farthest + 1)),
          ...reduce(path.slice(farthest)).slice(1),
        ];
  };
  const far: Point[] = [];
  for (const point of points) {
    const last = far.at(-1);
    if (!last || (point.x - last.x) ** 2 + (point.y - last.y) ** 2 > limit) {
      far.push(point);
    }
  }
  const end = points.at(-1);
  if (end && far.at(-1) !== end) {
    far.push(end);
  }
  return points.length < 3 ? [...points] : reduce(far);
};

/** Decide which pointer moves change the shape of the path. */
export const createPath = () => {
  let points: Point[] = [];
  let corners = 0;
  return {
    /** Whether this point adds or removes a corner. */
    turnsAt(point: Point) {
      points.push(point);
      const { length } = simplifyPath(points);
      const turns = length !== corners;
      corners = length;
      if (points.length > longestPath) {
        points = [point];
        corners = 1;
      }
      return turns;
    },
  };
};
