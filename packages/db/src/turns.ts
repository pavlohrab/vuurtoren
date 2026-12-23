/**
 * The order of the repository's calls. A driver is one connection, so one call runs at a time.
 * The reads of the plan of the day go first when a screen waits for it, and what nobody waits for
 * goes last.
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

export function createTurns(): Turns {
  const waiting: Waiting[] = [];
  let working = false;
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

  async function work(): Promise<void> {
    let before = RANK.later;
    while (waiting.length > 0) {
      // The plan and the screens read in steps. The next step is asked right after this one ends.
      if (RANK[waiting[next()]!.turn()] < before) await afterThis();
      const [call] = waiting.splice(next(), 1);
      before = RANK[call!.turn()];
      await call!.run();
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
        if (working) return;
        working = true;
        // Not at once: what is asked together is put in order together.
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
