/** How much work a statement is for SQLite, whatever the computer: the steps of its program. */
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";

export interface Statement {
  sql: string;
  params: readonly (string | number | null)[];
}

/** The steps of each of `statements`, run in their order on a copy of the database `file`. */
export async function sqliteSteps(
  file: Uint8Array,
  statements: readonly Statement[],
): Promise<number[]> {
  const sqlite3 = await sqlite3InitModule();
  const { capi, wasm } = sqlite3;
  const db = new sqlite3.oo1.DB(":memory:");
  // A database in WAL mode cannot be opened from memory: its header says rollback instead.
  const copy = file.slice();
  copy.set([1, 1], 18);
  capi.sqlite3_deserialize(
    db.pointer!,
    "main",
    wasm.allocFromTypedArray(copy),
    copy.length,
    copy.length,
    capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE,
  );
  try {
    return statements.map(({ sql, params }) => {
      const statement = db.prepare(sql);
      try {
        if (params.length > 0) statement.bind([...params]);
        while (statement.step());
        return capi.sqlite3_stmt_status(statement.pointer!, capi.SQLITE_STMTSTATUS_VM_STEP, 0);
      } finally {
        statement.finalize();
      }
    });
  } finally {
    db.close();
  }
}
