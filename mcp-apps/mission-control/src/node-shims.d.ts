// Minimal ambient declarations for Node.js >=22 built-in modules used by
// mcp-apps/mission-control so package.json stays strictly within the 6
// HITL-approved dependencies (zero extra @types packages).

declare var process: {
  cwd(): string;
  env: Record<string, string | undefined>;
  argv: string[];
  pid: number;
  platform: string;
  getuid?: () => number;
  exit(code?: number): never;
  stderr: { write(chunk: string): boolean };
  on(event: string, listener: (...args: unknown[]) => void): void;
};

interface BufferStatic {
  from(input: string, encoding?: string): Uint8Array;
  byteLength(input: string, encoding?: string): number;
  concat(list: readonly Uint8Array[]): Uint8Array & { toString(encoding?: string): string };
}

declare var Buffer: BufferStatic;

declare module "node:fs" {
  export interface Stats {
    size: number;
    mode: number;
    uid: number;
    mtimeMs: number;
    isDirectory(): boolean;
    isFile(): boolean;
    isSymbolicLink(): boolean;
  }
  export function existsSync(path: string): boolean;
  export function statSync(path: string): Stats;
  export function lstatSync(path: string): Stats;
  export function realpathSync(path: string): string;
  export function readFileSync(path: string, encoding: "utf8" | "utf-8"): string;
  export function readFileSync(path: string): Uint8Array & { toString(encoding?: string): string };
  export function writeFileSync(path: string, data: string, options?: { encoding?: string; mode?: number }): void;
  export function mkdirSync(path: string, options?: { recursive?: boolean; mode?: number }): void;
  export function mkdtempSync(prefix: string): string;
  export function chmodSync(path: string, mode: number): void;
  export function symlinkSync(target: string, path: string): void;
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  export function openSync(path: string, flags: string | number, mode?: number): number;
  export function readSync(
    fd: number,
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number | null,
  ): number;
  export function closeSync(fd: number): void;
  export const constants: {
    O_RDONLY: number;
    O_NOFOLLOW?: number;
  };
}

declare module "node:path" {
  export const sep: string;
  export function resolve(...paths: string[]): string;
  export function join(...paths: string[]): string;
  export function dirname(p: string): string;
  export function basename(p: string): string;
  export function extname(p: string): string;
  export function relative(from: string, to: string): string;
  export function isAbsolute(p: string): boolean;
  export function normalize(p: string): string;
  export function parse(p: string): { root: string; dir: string; base: string; ext: string; name: string };
}

declare module "node:os" {
  export function tmpdir(): string;
  export function homedir(): string;
  export function userInfo(): { uid: number; gid: number; username: string };
}

declare module "node:crypto" {
  export function randomBytes(size: number): Uint8Array & { toString(encoding: string): string };
  export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
  export function createHash(algorithm: string): {
    update(data: string): { digest(encoding: "hex"): string };
  };
}

declare module "node:url" {
  export function fileURLToPath(url: string | URL): string;
  export function pathToFileURL(path: string): URL;
}

declare module "node:child_process" {
  export interface ChildProcessStream {
    on(event: "data", listener: (chunk: Uint8Array | string) => void): void;
  }
  export interface ChildProcess {
    stdout: ChildProcessStream | null;
    stderr: ChildProcessStream | null;
    killed: boolean;
    kill(signal?: string | number): boolean;
    on(event: "error", listener: (err: Error) => void): void;
    on(event: "close", listener: (code: number | null, signal: string | null) => void): void;
  }
  export interface SpawnOptions {
    cwd?: string;
    env?: Record<string, string | undefined>;
    shell?: boolean;
    stdio?: unknown;
  }
  export function spawn(command: string, args: readonly string[], options?: SpawnOptions): ChildProcess;
  export function execFileSync(
    command: string,
    args?: readonly string[],
    options?: { cwd?: string; env?: Record<string, string | undefined>; encoding?: string },
  ): string;
}
