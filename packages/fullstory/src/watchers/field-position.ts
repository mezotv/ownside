/** Stands for one part of a path. */
export const one = "*";
/** Stands for any number of parts. */
export const any = "**";

/** The path of a field, such as `user/name`. */
export type Path = string[];

/** How far a value is along the allowed paths: which path, and how many parts of it. */
export class Position {
  readonly #paths: Path[];
  readonly #places: [path: Path, index: number][];

  constructor(paths: Path[], places?: [path: Path, index: number][]) {
    this.#paths = paths;
    this.#places = places ?? paths.map((path) => [path, 0]);
  }

  enter(name: string) {
    const next: [path: Path, index: number][] = [];
    for (const [path, start] of this.#places) {
      // Two stars also stand for nothing, so the part after them can match too.
      for (let index = start; index < path.length; index += 1) {
        const part = path[index];
        if (part === any) {
          next.push([path, index]);
          if (index === path.length - 1) {
            next.push([path, path.length]);
          }
          continue;
        }
        if (part === one || part === name) {
          next.push([path, index + 1]);
        }
        break;
      }
    }
    return new Position(this.#paths, next);
  }

  allows(isRecord: boolean) {
    return isRecord
      ? this.#places.length > 0
      : this.#places.some(([path, index]) => index === path.length);
  }
}
