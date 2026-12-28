declare module "better-sqlite3" {
  // Minimal type surface for our tests.
  // WHY: In this project we rebuild better-sqlite3 for Electron, and the official
  // @types package may not always be installed/usable in dev environments.
  class Database {
    constructor(filename: string, options?: unknown);
    close(): void;
    exec(sql: string): void;
    prepare(sql: string): any;
  }

  namespace Database {
    // Matches the `Database.Database` usage in tests.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    export type Database = any;
  }

  export = Database;
}
