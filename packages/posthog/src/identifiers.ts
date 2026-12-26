const randomWords = () => crypto.getRandomValues(new Uint32Array(3));

let lastTime = 0;
let counter = 0;
const counterLimit = 2 ** 42 - 1;

const reseed = () => {
  const [high = 0, low = 0] = randomWords();
  counter = high * 1024 + (low % 1024);
};

/** Create a time-ordered UUID. IDs from one page always sort in creation order. */
export const createId = (now = Date.now()) => {
  if (now > lastTime || now + 10_000 <= lastTime) {
    lastTime = now;
    reseed();
  } else {
    counter += 1;
    if (counter > counterLimit) {
      lastTime += 1;
      reseed();
    }
  }
  const time = lastTime.toString(16).padStart(12, "0");
  const high = Math.trunc(counter / 2 ** 30)
    .toString(16)
    .padStart(3, "0");
  const low = (2 ** 31 + (counter % 2 ** 30)).toString(16);
  const tail = (randomWords()[2] ?? 0).toString(16).padStart(8, "0");
  return `${time.slice(0, 8)}-${time.slice(8)}-7${high}-${low.slice(0, 4)}-${low.slice(4)}${tail}`;
};

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
export const isUuid = (value: string) => uuid.test(value);

/** Read the creation time of a version 7 UUID. */
export const idTime = (id: string) => {
  const digits = id.replaceAll("-", "");
  return digits.length === 32 && digits[12] === "7"
    ? Number.parseInt(digits.slice(0, 12), 16)
    : undefined;
};
