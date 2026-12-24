/**
 * The weather on the lighthouse, as the mock draws it: the shapes that its weather.mjs makes, in a
 * box of 40 by 72. They lie on the tower in the order they have here.
 */
export type Layer = "mist" | "ivy" | "moss" | "rust" | "glass" | "light";

interface Shape {
  /** Its color, a class of lighthouse.css. */
  look: string;
  d?: string;
  /** x, y, width, height and the radius of the corners. */
  rect?: [number, number, number, number, number];
  /** The middle and the two radii. */
  ellipse?: [number, number, number, number];
  transform?: string;
}

export interface Piece {
  layer: Layer;
  /** The first stage that has it. */
  from?: 1 | 2 | 3;
  /** The one stage that has it. */
  only?: 1 | 2 | 3;
  /** How it goes: to its root, up, to the side, or it only fades. */
  leaves: "grow" | "drip" | "flake" | "drift" | "fade";
  /** What is higher on the tower goes earlier, ms. */
  delay: number;
  shapes: Shape[];
}

/** On the tower's face, cut to it. */
export const FACE: readonly Piece[] = [
  {
    layer: "rust",
    from: 2,
    leaves: "flake",
    delay: 42,
    shapes: [
      {
        look: "chip",
        d: "M19.2 35.38L18.23 36.27L16.71 36.4L15.7 35.23L16.1 34.19L17.32 33.64L18.6 34.01Z",
      },
    ],
  },
  {
    layer: "rust",
    from: 2,
    leaves: "flake",
    delay: 59,
    shapes: [
      {
        look: "chip",
        d: "M24.28 41.33L23.61 42.09L22.23 42.16L21.37 41.42L21.57 40.23L22.55 39.9L23.75 40.12Z",
      },
    ],
  },
  {
    layer: "rust",
    from: 2,
    leaves: "flake",
    delay: 84,
    shapes: [
      {
        look: "chip",
        d: "M18.18 50.06L17.04 51.37L15.42 51.32L14.79 50.27L14.92 49.47L16.02 48.9L17.45 49.2Z",
      },
    ],
  },
  {
    layer: "rust",
    from: 2,
    leaves: "flake",
    delay: 101,
    shapes: [
      {
        look: "chip",
        d: "M23.65 56.33L22.58 57.25L20.98 57.23L19.78 56.56L20.12 55.29L21.32 54.32L23.44 54.88Z",
      },
    ],
  },
  {
    layer: "rust",
    from: 3,
    leaves: "flake",
    delay: 42,
    shapes: [
      {
        look: "chip",
        d: "M24.81 35.01L23.82 36.6L21.53 36.67L20.58 35.56L20.5 34.15L21.92 33.18L24.16 33.84Z",
      },
    ],
  },
  {
    layer: "rust",
    from: 3,
    leaves: "flake",
    delay: 59,
    shapes: [
      {
        look: "chip",
        d: "M19.2 41.19L18.89 42.38L17.08 42.55L16 41.23L16 39.89L17.76 39.27L19.05 40.08Z",
      },
    ],
  },
  {
    layer: "rust",
    from: 3,
    leaves: "flake",
    delay: 84,
    shapes: [
      {
        look: "chip",
        d: "M25.02 50.09L24.05 51.01L23.1 51.06L22.07 50.21L22.24 49.38L23.49 48.92L24.58 49.3Z",
      },
    ],
  },
  {
    layer: "rust",
    from: 3,
    leaves: "flake",
    delay: 101,
    shapes: [
      {
        look: "chip",
        d: "M19.56 56.07L18.71 57.43L17.25 57.36L16.52 56.21L16.82 55.29L17.87 54.65L19.49 55.06Z",
      },
    ],
  },
  {
    layer: "rust",
    from: 3,
    leaves: "flake",
    delay: 42,
    shapes: [
      {
        look: "chip",
        d: "M21.37 35.15L20.75 35.88L19.51 36.05L18.73 35.32L19.04 34.32L20.1 34.03L21.1 34.17Z",
      },
    ],
  },
  {
    layer: "rust",
    from: 3,
    leaves: "flake",
    delay: 84,
    shapes: [
      {
        look: "chip",
        d: "M21.96 50.11L20.82 51.23L18.99 51.44L17.8 50.73L18.05 48.83L19.9 48.29L21.21 49.21Z",
      },
    ],
  },
  {
    layer: "rust",
    from: 3,
    leaves: "flake",
    delay: 101,
    shapes: [
      {
        look: "chip",
        d: "M26.15 56.29L25.37 57.25L24.28 57.06L23.37 56.45L23.44 55.52L24.52 54.59L25.51 55.19Z",
      },
    ],
  },
  {
    layer: "rust",
    from: 2,
    leaves: "drip",
    delay: 20,
    shapes: [
      {
        look: "rust",
        d: "M14 26.8L26 26.8L26 28.76Q24.97 29.6 23.93 28.77Q23.04 29.74 21.95 29Q20.94 29.52 19.98 28.9Q18.89 29.76 17.87 28.82Q16.85 29.46 15.9 28.72Q14.95 29.25 14 28.7Q13.43 27.75 14 26.8Z",
      },
    ],
  },
  {
    layer: "rust",
    from: 3,
    leaves: "drip",
    delay: 20,
    shapes: [
      {
        look: "rust",
        d: "M14 26.8L26 26.8L26 29.68Q25.02 30.09 24.13 29.52Q23.23 30.25 22.22 29.69Q21.2 30.23 20.2 29.64Q19.06 30.25 18 29.52Q17.05 30.39 16.04 29.59Q14.98 30.36 14 29.5Q12.93 28.15 14 26.8Z",
      },
    ],
  },
  {
    layer: "rust",
    from: 3,
    leaves: "drip",
    delay: 25,
    shapes: [
      {
        look: "rust",
        d: "M16.4 29L18 29C17.84 31.02 17.52 32.6 17.3 33.5C16.88 32.6 16.56 31.02 16.4 29Z",
      },
    ],
  },
  {
    layer: "rust",
    from: 3,
    leaves: "drip",
    delay: 25,
    shapes: [
      {
        look: "rust",
        d: "M22.35 29L24.05 29C23.88 32.6 23.54 35.4 23.3 37C22.86 35.4 22.52 32.6 22.35 29Z",
      },
    ],
  },
  {
    layer: "moss",
    from: 2,
    leaves: "grow",
    delay: 90,
    shapes: [
      {
        look: "moss-d",
        d: "M26.03 46L28.23 46L30.08 66.4L25.63 66.4Q24.95 65.8 25.63 65.2Q23.61 64.14 25.58 63Q24.08 61.93 25.54 60.8Q24.1 59.73 25.49 58.6Q23.63 57.54 25.44 56.4Q23.74 55.34 25.4 54.2Q23.87 53.13 25.35 52Q23.47 50.94 25.31 49.8Q23.42 48.74 25.26 47.6Q24.42 46.21 26.03 46Z",
      },
      {
        look: "moss-m",
        d: "M26.03 46L28.23 46L30.08 66.4L25.63 66.4Q24.95 65.8 25.63 65.2Q23.61 64.14 25.58 63Q24.08 61.93 25.54 60.8Q24.1 59.73 25.49 58.6Q23.63 57.54 25.44 56.4Q23.74 55.34 25.4 54.2Q23.87 53.13 25.35 52Q23.47 50.94 25.31 49.8Q23.42 48.74 25.26 47.6Q24.42 46.21 26.03 46Z",
        transform: "translate(-.4 -.5)",
      },
    ],
  },
  {
    layer: "moss",
    from: 3,
    leaves: "grow",
    delay: 106,
    shapes: [
      {
        look: "moss-d",
        d: "M11.23 52L13.43 52Q15.12 52.17 14.2 53.6Q15.94 54.73 14.15 55.8Q16.04 56.94 14.11 58Q15.53 59.13 14.07 60.2Q15.59 61.33 14.02 62.4Q15.83 63.54 13.98 64.6Q15.47 65.5 13.98 66.4L9.92 66.4L11.23 52Z",
      },
      {
        look: "moss-m",
        d: "M11.23 52L13.43 52Q15.12 52.17 14.2 53.6Q15.94 54.73 14.15 55.8Q16.04 56.94 14.11 58Q15.53 59.13 14.07 60.2Q15.59 61.33 14.02 62.4Q15.83 63.54 13.98 64.6Q15.47 65.5 13.98 66.4L9.92 66.4L11.23 52Z",
        transform: "translate(-.4 -.5)",
      },
    ],
  },
];

/** At the foot and up the sides, over the tower's edge. */
export const FOOT: readonly Piece[] = [
  {
    layer: "moss",
    from: 1,
    leaves: "grow",
    delay: 128,
    shapes: [
      {
        look: "moss-d",
        d: "M24 65.75Q23.28 63.63 25.5 63.33Q25.02 61.39 27 61.71Q28.07 60.52 28.5 62.06Q30.14 61.38 30 63.15Q32.18 62.84 31.5 64.93Q34.51 65.22 33 67.83L30 66.79L27 66.1L24 66.1L24 65.75Z",
      },
      {
        look: "moss-m",
        d: "M24 65.75Q23.28 63.63 25.5 63.33Q25.02 61.39 27 61.71Q28.07 60.52 28.5 62.06Q30.14 61.38 30 63.15Q32.18 62.84 31.5 64.93Q34.51 65.22 33 67.83L30 66.79L27 66.1L24 66.1L24 65.75Z",
        transform: "translate(-.4 -.5)",
      },
    ],
  },
  {
    layer: "moss",
    from: 1,
    leaves: "grow",
    delay: 134,
    shapes: [
      {
        look: "moss-d",
        d: "M7 67.83Q6.11 65.61 8.5 65.45Q7.97 63.41 10 63.99Q10.96 63.11 11.5 64.3Q13.15 64.09 13 65.75L10 66.79L7 68.18L7 67.83Z",
      },
      {
        look: "moss-m",
        d: "M7 67.83Q6.11 65.61 8.5 65.45Q7.97 63.41 10 63.99Q10.96 63.11 11.5 64.3Q13.15 64.09 13 65.75L10 66.79L7 68.18L7 67.83Z",
        transform: "translate(-.4 -.5)",
      },
    ],
  },
  {
    layer: "moss",
    from: 2,
    leaves: "grow",
    delay: 131,
    shapes: [
      {
        look: "moss-d",
        d: "M30.5 66.63Q30.72 64.82 32.13 65.98Q33.56 65.13 33.75 66.78Q35.87 66.2 35.38 68.34Q38.08 67.96 37 70.47L33.75 68.62L30.5 66.98L30.5 66.63Z",
      },
      {
        look: "moss-m",
        d: "M30.5 66.63Q30.72 64.82 32.13 65.98Q33.56 65.13 33.75 66.78Q35.87 66.2 35.38 68.34Q38.08 67.96 37 70.47L33.75 68.62L30.5 66.98L30.5 66.63Z",
        transform: "translate(-.4 -.5)",
      },
    ],
  },
  {
    layer: "ivy",
    from: 3,
    leaves: "grow",
    delay: 73,
    shapes: [
      {
        look: "ivy-d",
        d: "M25.3 38L27.1 38L29.66 66.2L25.06 66.2Q24.47 65.63 25.01 65Q23.85 63.99 24.93 62.9Q23.59 61.9 24.85 60.8Q23.55 59.8 24.77 58.7Q23.52 57.7 24.69 56.6Q23.59 55.59 24.62 54.5Q23.06 53.51 24.54 52.4Q23.52 51.39 24.46 50.3Q23.24 49.29 24.38 48.2Q23.18 47.19 24.3 46.1Q22.9 45.1 24.22 44Q22.66 43.01 24.15 41.9Q22.84 40.9 24.07 39.8Q23.78 38.28 25.3 38Z",
      },
      {
        look: "ivy-m",
        d: "M25.3 38L27.1 38L29.66 66.2L25.06 66.2Q24.47 65.63 25.01 65Q23.85 63.99 24.93 62.9Q23.59 61.9 24.85 60.8Q23.55 59.8 24.77 58.7Q23.52 57.7 24.69 56.6Q23.59 55.59 24.62 54.5Q23.06 53.51 24.54 52.4Q23.52 51.39 24.46 50.3Q23.24 49.29 24.38 48.2Q23.18 47.19 24.3 46.1Q22.9 45.1 24.22 44Q22.66 43.01 24.15 41.9Q22.84 40.9 24.07 39.8Q23.78 38.28 25.3 38Z",
        transform: "translate(-.4 -.5)",
      },
      { look: "stem", d: "M26.1 38.6Q26.9 37.6 26.8 36.4" },
      {
        look: "ivy-l",
        d: "M0 .9C-1.05 .7 -1.1 -.45 0 -.9C1.1 -.45 1.05 .7 0 .9Z",
        transform: "translate(26.7 36.9) rotate(-25) scale(1)",
      },
      {
        look: "ivy-l",
        d: "M0 .9C-1.05 .7 -1.1 -.45 0 -.9C1.1 -.45 1.05 .7 0 .9Z",
        transform: "translate(27.8 38.6) rotate(35) scale(1)",
      },
      {
        look: "ivy-l",
        d: "M0 .9C-1.05 .7 -1.1 -.45 0 -.9C1.1 -.45 1.05 .7 0 .9Z",
        transform: "translate(25.1 39.4) rotate(-40) scale(1)",
      },
      {
        look: "ivy-l",
        d: "M0 .9C-1.05 .7 -1.1 -.45 0 -.9C1.1 -.45 1.05 .7 0 .9Z",
        transform: "translate(27.4 41.4) rotate(20) scale(1)",
      },
    ],
  },
  {
    layer: "ivy",
    from: 3,
    leaves: "grow",
    delay: 95,
    shapes: [
      {
        look: "ivy-d",
        d: "M12.17 46L13.97 46Q15.64 46.17 15.24 47.8Q16.35 48.87 15.21 49.9Q16.37 50.97 15.18 52Q16.37 53.07 15.14 54.1Q16.28 55.17 15.11 56.2Q16.37 57.27 15.08 58.3Q16.39 59.37 15.04 60.4Q16.12 61.47 15.01 62.5Q16.51 63.57 14.98 64.6Q15.9 65.42 14.94 66.2L10.34 66.2L12.17 46Z",
      },
      {
        look: "ivy-m",
        d: "M12.17 46L13.97 46Q15.64 46.17 15.24 47.8Q16.35 48.87 15.21 49.9Q16.37 50.97 15.18 52Q16.37 53.07 15.14 54.1Q16.28 55.17 15.11 56.2Q16.37 57.27 15.08 58.3Q16.39 59.37 15.04 60.4Q16.12 61.47 15.01 62.5Q16.51 63.57 14.98 64.6Q15.9 65.42 14.94 66.2L10.34 66.2L12.17 46Z",
        transform: "translate(-.4 -.5)",
      },
      { look: "stem", d: "M13.17 46.6Q12.37 45.6 12.47 44.4" },
      {
        look: "ivy-l",
        d: "M0 .9C-1.05 .7 -1.1 -.45 0 -.9C1.1 -.45 1.05 .7 0 .9Z",
        transform: "translate(12.57 44.9) rotate(25) scale(1)",
      },
      {
        look: "ivy-l",
        d: "M0 .9C-1.05 .7 -1.1 -.45 0 -.9C1.1 -.45 1.05 .7 0 .9Z",
        transform: "translate(11.47 46.6) rotate(-35) scale(1)",
      },
      {
        look: "ivy-l",
        d: "M0 .9C-1.05 .7 -1.1 -.45 0 -.9C1.1 -.45 1.05 .7 0 .9Z",
        transform: "translate(14.17 47.4) rotate(40) scale(1)",
      },
      {
        look: "ivy-l",
        d: "M0 .9C-1.05 .7 -1.1 -.45 0 -.9C1.1 -.45 1.05 .7 0 .9Z",
        transform: "translate(11.87 49.4) rotate(-20) scale(1)",
      },
    ],
  },
];

/** On the glass of the lantern. */
export const LANTERN: readonly Piece[] = [
  {
    layer: "glass",
    from: 1,
    leaves: "fade",
    delay: 0,
    shapes: [{ look: "fog", rect: [15.4, 12.6, 9.2, 8.6, 0] }],
  },
  {
    layer: "light",
    from: 1,
    leaves: "fade",
    delay: 0,
    shapes: [{ look: "flick", rect: [15.4, 12.6, 9.2, 8.6, 0] }],
  },
  {
    layer: "glass",
    from: 3,
    leaves: "fade",
    delay: 0,
    shapes: [{ look: "pane", rect: [15.4, 12.6, 3.1, 8.6, 0] }],
  },
  {
    layer: "glass",
    from: 3,
    leaves: "fade",
    delay: 0,
    shapes: [{ look: "crack", d: "M15.9 13.2L18 20.6" }],
  },
  {
    layer: "glass",
    only: 3,
    leaves: "fade",
    delay: 0,
    shapes: [{ look: "ember", ellipse: [20, 20.2, 1.8, 0.8] }],
  },
];

/** In front of the rock. */
export const MIST: readonly Piece[] = [
  {
    layer: "mist",
    from: 3,
    leaves: "drift",
    delay: 135,
    shapes: [{ look: "bank", rect: [4, 68.2, 22, 1.8, 0.9] }],
  },
  {
    layer: "mist",
    from: 3,
    leaves: "drift",
    delay: 140,
    shapes: [{ look: "bank", rect: [15, 70.4, 22, 1.4, 0.7] }],
  },
];
