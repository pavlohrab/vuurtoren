// The little of Node that fakes.ts uses. The Worker itself runs without Node, and so without its types.
declare module "node:fs" {
  export function readFileSync(path: URL, encoding: "utf8"): string;
}
declare module "node:sqlite" {
  export type SQLInputValue = null | number | bigint | string | Uint8Array;
  export class DatabaseSync {
    constructor(path: string);
    exec(sql: string): void;
    prepare(sql: string): {
      get(...values: SQLInputValue[]): unknown;
      all(...values: SQLInputValue[]): unknown[];
      run(...values: SQLInputValue[]): unknown;
    };
  }
}
