declare module "pg" {
  export const types: {
    setTypeParser(oid: number, parseFn: (value: string) => unknown): void;
  };
  export class Pool {
    constructor(config: Record<string, unknown>);
    query(
      text: string,
      values?: unknown[],
    ): Promise<{
      rows: Array<Record<string, unknown>>;
      rowCount: number | null;
    }>;
  }
}
