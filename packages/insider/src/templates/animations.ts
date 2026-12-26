/** The entrance and exit effects that a template can name as a class. */
interface Effect {
  /** The keyframes, as a list of positions and declarations. */
  frames: [at: string, declarations: string][];
  time: string;
}

const flat = "transform:translateZ(0)";
const plain = "transform:scaleZ(1)";
const move = (x: string, y = "0") => `transform:translate3d(${x},${y},0)`;
const scale = (x: number, y = x) => `transform:scale3d(${x},${y},1)`;
const turn = (degrees: number) => `rotate3d(0,0,1,${degrees}deg)`;
const seen = (opacity: number, transform: string) =>
  `opacity:${opacity};${transform}`;
const fade = (
  from: string,
  to: string,
  time: string,
  leaves = false
): Effect => ({
  frames: [
    ["0%", seen(leaves ? 1 : 0, from)],
    ["100%", seen(leaves ? 0 : 1, to)],
  ],
  time,
});

const spring = {
  /** The part of the size that is missing at the start. */
  distance: 0.3,
  /** How fast the movement calms down, for each percent of the time. */
  friction: 0.076,
  steps: 48,
};
/** The size of a damped spring that passes its goal first at `half` percent. */
const springSize = (percent: number, half: number) =>
  1 -
  spring.distance *
    Math.exp(-spring.friction * percent) *
    Math.cos((Math.PI * percent) / (2 * half));
const springFrames = () =>
  Array.from({ length: spring.steps + 1 }, (_, index): [string, string] => {
    const percent = (index * 100) / spring.steps;
    const [x = 1, y = 1] = [12.5, 25 / 3].map((half) =>
      index === spring.steps ? 1 : Number(springSize(percent, half).toFixed(5))
    );
    const opacity = { 0: "opacity:0;", 24: "opacity:1;", 48: "opacity:1;" };
    return [
      `${Number(percent.toFixed(6))}%`,
      `${Object.entries(opacity).find(([step]) => Number(step) === index)?.[1] ?? ""}${scale(x, y)}`,
    ];
  });

/** A bounce that gets lower each time. */
const bounceFrames = (opacities: number[]) =>
  [
    [0, 0],
    [20, 0],
    [40, -30],
    [43, -30],
    [53, 0],
    [70, -15],
    [80, 0],
    [90, -4],
    [100, 0],
  ].map(([at = 0, height = 0], index): [string, string] => [
    `${at}%`,
    seen(opacities[index] ?? 1, move("0", `${height}px`)),
  ]);
const swingFrames = (leaves: boolean): Effect["frames"] =>
  [15, -10, 5, -5, 0].map((degrees, index) => {
    const at = (index + 1) * 20;
    const opacity = { 100: "opacity:0;", 20: "opacity:1;" };
    const extra = leaves
      ? (Object.entries(opacity).find(([time]) => Number(time) === at)?.[1] ??
        "")
      : "";
    return [`${at}%`, `${extra}transform:${turn(degrees)}`];
  });
const shakeFrames = (leaves: boolean): Effect["frames"] => [
  ["0%", leaves ? seen(1, flat) : flat],
  ["10%,30%,50%,70%,90%", move("-20px")],
  ["20%,40%,60%,80%", move("20px")],
  ["100%", leaves ? seen(0, flat) : flat],
];
const tilt = (size: number, degrees: number) =>
  `transform:scale3d(${size},${size},${size}) ${turn(degrees)}`;
const tadaFrames = (leaves: boolean): Effect["frames"] => [
  ["0%", seen(leaves ? 1 : 0, plain)],
  ["10%,20%", `${leaves ? "" : "opacity:1;"}${tilt(0.9, -3)}`],
  ["30%,50%,70%,90%", tilt(1.1, 3)],
  ["40%,60%,80%", tilt(1.1, -3)],
  ["100%", leaves ? seen(0, plain) : plain],
];
const wobbleFrames: Effect["frames"] = [
  ["0%", "transform:none"],
  ...[
    [-25, -5],
    [20, 3],
    [-15, -3],
    [10, 2],
    [-5, -1],
  ].map(([x = 0, degrees = 0], index): [string, string] => [
    `${(index + 1) * 15}%`,
    `${move(`${x}%`)} ${turn(degrees)}`,
  ]),
  ["100%", "transform:none"],
];
const elasticFrames: Effect["frames"] = [
  ["0%", seen(0, plain)],
  ...[
    [30, 1.25, 0.75],
    [40, 0.75, 1.25],
    [50, 1.15, 0.85],
    [65, 0.95, 1.05],
    [75, 1.05, 0.95],
  ].map(([at = 0, x = 1, y = 1]): [string, string] => [
    `${at}%`,
    seen(1, scale(x, y)),
  ]),
  ["100%", seen(1, plain)],
];

const firm = "cubic-bezier(.6,0,.4,1)";
const quick = "cubic-bezier(.7,0,.3,1)";
const spun = "transform:scale(0) rotate(720deg)";
const upright = "transform:scale(1) rotate(0)";
const edge = "transform:translateZ(-250px) rotateY(89deg)";
const front = "transform:translateZ(0) rotateY(0)";
const stretched = (height: number) =>
  `${move("-400px")} ${scale(1.4, height).replace("transform:", "")}`;
const still = `${flat} scaleZ(1)`;
const shrink = (size: number, time = ".5s ease"): Effect => ({
  frames: [
    ["0%", "opacity:1"],
    ["100%", seen(0, scale(size))],
  ],
  time,
});

const effects = {
  annie: fade(move("0", "50px"), flat, ".5s ease"),
  "annie-close": fade(flat, move("0", "50px"), ".5s ease", true),
  bounce: {
    frames: bounceFrames([0]),
    time: ".5s cubic-bezier(.215,.61,.355,1)",
  },
  "bounce-close": {
    frames: bounceFrames([1, 1, 1, 0.6, 0.5, 0.4, 0.3, 0.2, 0]),
    time: ".5s ease",
  },
  cathy: fade(move("0", "-400px"), flat, `.5s ${quick}`),
  "cathy-close": fade(flat, move("0", "100px"), ".5s ease", true),
  don: { frames: springFrames(), time: "1s linear" },
  "don-close": shrink(0.8, ".5s ease-out"),
  donna: fade(stretched(0.5), still, `.5s ${quick}`),
  "donna-close": {
    frames: [
      ["0%,20%", seen(1, still)],
      ["100%", seen(0, stretched(0))],
    ],
    time: ".5s ease-out",
  },
  elastic: { frames: elasticFrames, time: `.7s ${firm}` },
  "elastic-close": shrink(0.8, ".5s ease-out"),
  newspaper: fade(spun, upright, `.5s ${quick}`),
  "newspaper-close": fade(upright, spun, ".5s ease", true),
  sally: fade(scale(0), plain, `.5s ${firm}`),
  "sally-close": shrink(0.5),
  sandra: fade(scale(1.1), plain, ".5s ease"),
  "sandra-close": shrink(0.9),
  shake: { frames: shakeFrames(false), time: `.7s ${firm}` },
  "shake-close": { frames: shakeFrames(true), time: ".7s ease" },
  slit: {
    frames: [
      ["50%", seen(0.5, edge)],
      ["100%", seen(1, front)],
    ],
    time: ".7s ease-in",
  },
  "slit-close": {
    frames: [
      ["50%", seen(1, front)],
      ["100%", seen(0, edge)],
    ],
    time: ".7s ease-in",
  },
  swing: { frames: swingFrames(false), time: `.7s ${firm}` },
  "swing-close": { frames: swingFrames(true), time: ".5s ease" },
  tada: { frames: tadaFrames(false), time: ".7s ease" },
  "tada-close": { frames: tadaFrames(true), time: ".7s ease" },
  val: {
    frames: [
      ["0%", seen(0, move("calc(-100vw - 50%)"))],
      ["50%", seen(0.5, move("100px"))],
      ["100%", seen(1, flat)],
    ],
    time: ".5s ease-out",
  },
  "val-close": {
    frames: [
      ["0%", seen(0, flat)],
      ["50%", seen(0.5, `${move("-100px")} scale3d(1.1,1.1,1)`)],
      ["100%", seen(1, move("calc(100vw + 50%)"))],
    ],
    time: ".5s ease-out",
  },
  wobble: { frames: wobbleFrames, time: ".7s ease" },
  "wobble-close": shrink(0.9),
} satisfies Record<string, Effect>;

const place = (opacity: number, x: number, size: number) =>
  seen(opacity, `transform:translate(${x}px) scale(${size})`);
/** A picture that blinks to one side. The account's own rules use these names. */
const alphaFrames = (side: number): Effect["frames"] => [
  ["0%", place(1, 0, 1)],
  ["5%", place(0, -10 * side, 0.9)],
  ["6%", place(0, 10 * side, 0.9)],
  ["10%", place(1, 0, 1)],
  ["15%", place(1, 0, 1)],
];
const helpers = {
  bounceAlphaOnLeft: alphaFrames(-1),
  bounceAlphaOnRight: alphaFrames(1),
  shimmer: [
    ["0%", "background-position:-4rem top"],
    ["70%,100%", "background-position:15rem top"],
  ],
  spin: [
    ["0%", "transform:rotate(0)"],
    ["100%", "transform:rotate(360deg)"],
  ],
} satisfies Record<string, Effect["frames"]>;

const keyframes = (name: string, frames: Effect["frames"]) =>
  `@keyframes ${name}{${frames.map(([at, rules]) => `${at}{${rules}}`).join("")}}`;

export const animationRules = () =>
  [
    ...Object.entries(helpers).map(([name, frames]) => keyframes(name, frames)),
    ...Object.entries(effects).flatMap(([name, { frames, time }]) => [
      keyframes(name, frames),
      `.${name}{animation:${name} ${time} forwards}`,
    ]),
  ].join("");
