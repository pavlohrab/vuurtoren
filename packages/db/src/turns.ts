/**
 * The order of the repository's calls. A driver is one connection, so a write runs alone. Reads of
 * one turn can run together, so that the way to the database is not waited for once a read.
 * The reads of the plan of the day go first when a screen waits for it, and what nobody waits for
 * goes last, one read at a time: a screen that asks meanwhile waits for one of them at most.
 */

/** `first`: a screen waits for the plan of the day. `later`: nobody waits for it. */
export type Turn = "first" | "normal" | "later";

const RANK: Record<Turn, number> = { first: 2, normal: 1, later: 0 };

interface Waiting {
  run: () => Promise<void>;
  /** Asked when a call can start: a call that waits gets another turn when a screen opens. */
  turn: () => Turn;
  kind: "read" | "write";
}

export interface Turns {
  /** Run `fn` when it is its turn. A write keeps its place: no call asked after it passes it. */
  queue<T>(fn: () => Promise<T>, kind: Waiting["kind"]): Promise<T>;
  /** The calls that `ask` queues before it returns get this turn. */
  inTurn<T>(turn: () => Turn, ask: () => T): T;
}

/** After everything that is ready to run now, so also after the next read of the same work. */
function afterThis(): Promise<void> {
  return new Promise((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      done();
    };
    port2.postMessage(null);
  });
}

/** `atOnce`: how many reads of one turn may run together. Those of `later` never do. */
export function createTurns(atOnce = 1): Turns {
  const waiting: Waiting[] = [];
  let working = false;
  /** Starts what may run beside the reads under way. Only there while reads run together. */
  let fill: (() => void) | undefined;
  let asked: () => Turn = () => "normal";

  /**
   * The call that goes now. A read passes the reads of a lower turn, and so does a write of the
   * plan of the day. Nothing passes a write, so each call reads what was written before it was asked.
   */
  function next(): number {
    let best = 0;
    let rank = -1;
    for (const [i, w] of waiting.entries()) {
      const own = RANK[w.turn()];
      if (own > rank && (i === 0 || w.kind === "read" || own === RANK.first)) {
        best = i;
        rank = own;
      }
      if (w.kind === "write") break;
    }
    return best;
  }

  /**
   * Run a read, and beside it the reads of the same turn, also those that are asked meanwhile. Ends
   * when none is under way. The one that goes next can be a write or of another turn: then no more
   * start, and it has the database to itself soon.
   */
  function together(first: Waiting, rank: number): Promise<void> {
    return new Promise((done) => {
      let running = 0;
      const start = (call: Waiting): void => {
        running += 1;
        void call.run().then(() => {
          running -= 1;
          fill?.();
          if (running > 0) return;
          fill = undefined;
          done();
        });
      };
      fill = () => {
        while (running < atOnce && waiting.length > 0) {
          const at = next();
          const call = waiting[at]!;
          if (call.kind === "write" || RANK[call.turn()] !== rank) return;
          waiting.splice(at, 1);
          start(call);
        }
      };
      start(first);
      fill();
    });
  }

  async function work(): Promise<void> {
    let before = RANK.later;
    while (waiting.length > 0) {
      // The plan and the screens read in steps. The next step is asked right after this one ends.
      if (RANK[waiting[next()]!.turn()] < before) await afterThis();
      const [call] = waiting.splice(next(), 1);
      before = RANK[call!.turn()];
      const alone = atOnce === 1 || call!.kind === "write" || before === RANK.later;
      await (alone ? call!.run() : together(call!, before));
    }
    working = false;
  }

  return {
    queue: (fn, kind) =>
      new Promise((resolve, reject) => {
        const run = async () => {
          try {
            resolve(await fn());
          } catch (e) {
            reject(e);
          }
        };
        waiting.push({ run, turn: asked, kind });
        // Not at once: what is asked together is put in order together.
        if (working) {
          if (fill) void Promise.resolve().then(() => fill?.());
          return;
        }
        working = true;
        void Promise.resolve().then(work);
      }),
    inTurn(turn, ask) {
      const outer = asked;
      asked = turn;
      try {
        return ask();
      } finally {
        asked = outer;
      }
    },
  };
}

/** `repo` with every call in this turn. */
export function takeTurn<R extends Pick<Turns, "inTurn">>(repo: R, turn: () => Turn): R {
  return new Proxy(repo, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) =>
        target.inTurn(turn, () => (value as (...a: unknown[]) => unknown).apply(target, args));
    },
  });
}
