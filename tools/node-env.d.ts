/**
 * Minimal ambient Node.js built-in declarations for `tools/*.mjs` typechecking
 * without adding external `@types/node` dependencies.
 */

declare module "node:fs" {
  const fs: {
    openSync(path: string, flags: string): number;
    fstatSync(fd: number): { isFile(): boolean; size: number };
    readSync(
      fd: number,
      buffer: Uint8Array,
      offset: number,
      length: number,
      position: number | null,
    ): number;
    closeSync(fd: number): void;
    readFileSync(path: string): Uint8Array;
    mkdirSync(path: string, options?: { recursive?: boolean }): void;
    writeFileSync(path: string, data: string, encoding?: string): void;
  };
  export default fs;
}

declare module "node:path" {
  const path: {
    basename(p: string): string;
    join(...paths: string[]): string;
  };
  export default path;
}

declare var process: {
  argv: string[];
  exitCode?: number;
  stdout: { write(chunk: string): boolean };
  stderr: { write(chunk: string): boolean };
};
