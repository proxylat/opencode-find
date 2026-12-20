declare module "solid-js" {
  export function createSignal<T>(value: T): [() => T, (next: T | ((prev: T) => T)) => T]
  export function For<T>(props: { each: readonly T[] | undefined; children: (item: T, index: () => number) => any }): any
  export function Show<T>(props: { when: T | undefined | null | false; fallback?: any; children: any }): any
}

declare module "@opentui/core" {
  export const TextAttributes: Record<string, number>
}

declare module "@opentui/solid/jsx-runtime" {
  export namespace JSX {
    interface IntrinsicElements {
      [elemName: string]: any
    }
    interface ElementChildrenAttribute {
      children: {}
    }
    type Element = any
  }
}

declare module "node:fs" {
  export function mkdirSync(path: string, options?: { recursive?: boolean }): string | undefined
  export function readFileSync(path: string, encoding: string): string
  export function writeFileSync(path: string, data: string, encoding?: string): void
}

declare module "node:os" {
  export function homedir(): string
}

declare module "node:path" {
  export function dirname(p: string): string
  export function isAbsolute(p: string): boolean
  export function join(...paths: string[]): string
}

declare module "node:test" {
  export function describe(name: string, fn: () => void | Promise<void>): void
  export function it(name: string, fn: () => void | Promise<void>): void
}

declare module "node:assert/strict" {
  export function equal<T>(actual: unknown, expected: T, message?: string): asserts actual is T
  export function deepEqual<T>(actual: unknown, expected: T, message?: string): asserts actual is T
  export function ok(value: unknown, message?: string): asserts value
  export function throws(fn: () => unknown, error?: RegExp | Error | ((err: unknown) => boolean), message?: string): void
}

declare const process: {
  cwd(): string
  env: Record<string, string | undefined>
}

declare const console: {
  log(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
}

declare function setTimeout(handler: () => void, timeout?: number): unknown
declare function clearTimeout(id: unknown): void
