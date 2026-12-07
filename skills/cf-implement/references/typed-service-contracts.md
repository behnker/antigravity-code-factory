<!-- vendored-from: google-labs-code/design.md@db977b3c1d1f309269f43d5d17ae828d54bd6ae3:.agents/skills/typed-service-contracts/SKILL.md | license: Apache-2.0 | adapted: 2026-12-06 -->

> **Adapted for Code Factory:** On-demand reference (not a skill; no front matter). Changes from upstream: aligned the examples with **Zod v4** (`error` param, `z.strictObject`, `z.discriminatedUnion`, `z.treeifyError`), tied the pattern to **Security Invariant §3.2** in [`rules/AGENTS.md`](../../../rules/AGENTS.md) ("validate all external boundary inputs at runtime"), and added a section on zero-dependency plugin scripts. Licensed under Apache-2.0; see the upstream `LICENSE`.

# Typed Service Contracts (Spec & Handler Pattern)

A **vertical slice** backed by **Design by Contract**. Each unit of work **parses** its inputs (it doesn't just validate them) and returns errors as **values** (the Result pattern) instead of throwing.

## When to Use
- **Any external boundary** (REST/RPC params, webhooks, CLI argv, JSON content bundles, hook payloads). This is how Security Invariant §3.2 gets implemented.
- **Inputs that need transformation** before use, e.g. a string that must be a safe workspace-relative path.
- **High-reliability handlers** where an unhandled exception is a defect, and every failure mode must be handled exhaustively.
- **Testing:** contract (schema) tests stay separate from logic (handler) tests.

## Components
1. **Spec (`spec.ts`): the *what*.** Input schema (parses raw input into a DTO), output schema, an exhaustive error-code enum, a `Success | Failure` discriminated union, and the capability interface.
2. **Handler (`handler.ts`): the *how*.** It implements the interface and owns the side effects (fs, network). It **never throws**: internal errors are caught and mapped onto the Result.

## Step 1: Contract (`spec.ts`, Zod v4)
```typescript
import { z } from 'zod';

// Reusable refinement: v4 uses the `error` param (string or fn) instead of `message`/`errorMap`
export const SafePathSchema = z.string().min(1)
  .refine((p) => !p.split(/[\\/]/).includes('..'), { error: 'No traversal allowed' });

// INPUT: "parse, don't validate". strictObject rejects unknown keys (hallucinated fields)
export const MyTaskInputSchema = z.strictObject({
  path: SafePathSchema,
  force: z.boolean().default(false), // v4: default applies to the *output* type
});
export type MyTaskInput = z.infer<typeof MyTaskInputSchema>;

// ERROR CODES: exhaustive, never a generic string
export const MyTaskErrorCode = z.enum(['FILE_NOT_FOUND', 'PERMISSION_DENIED', 'UNKNOWN_ERROR']);

// RESULT: a discriminated union on `success`
export const MyTaskResultSchema = z.discriminatedUnion('success', [
  z.object({ success: z.literal(true), data: z.string() }),
  z.object({
    success: z.literal(false),
    error: z.object({
      code: MyTaskErrorCode,
      message: z.string(),
      suggestion: z.string().optional(),
      recoverable: z.boolean(),
    }),
  }),
]);
export type MyTaskResult = z.infer<typeof MyTaskResultSchema>;

// INTERFACE: the capability
export interface MyTaskSpec {
  execute(input: MyTaskInput): Promise<MyTaskResult>;
}

// BOUNDARY ADAPTER: the only place raw `unknown` input is accepted
export function parseMyTaskInput(raw: unknown):
  | { ok: true; input: MyTaskInput }
  | { ok: false; issues: ReturnType<typeof z.treeifyError> } {
  const r = MyTaskInputSchema.safeParse(raw);
  return r.success ? { ok: true, input: r.data } : { ok: false, issues: z.treeifyError(r.error) };
}
```

## Step 2: Handler (`handler.ts`)
```typescript
import * as fs from 'node:fs/promises';
import type { MyTaskSpec, MyTaskInput, MyTaskResult } from './spec.js';

export class MyTaskHandler implements MyTaskSpec {
  async execute(input: MyTaskInput): Promise<MyTaskResult> {
    try {
      await fs.access(input.path);
      return { success: true, data: 'Operation complete' };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        return { success: false, error: { code: 'FILE_NOT_FOUND', message: `Path does not exist: ${input.path}`, recoverable: true } };
      }
      if (code === 'EACCES') {
        return { success: false, error: { code: 'PERMISSION_DENIED', message: `No access: ${input.path}`, recoverable: false } };
      }
      // Safety net: unknown runtime errors become values, never exceptions
      return { success: false, error: { code: 'UNKNOWN_ERROR', message: error instanceof Error ? error.message : String(error), recoverable: false } };
    }
  }
}
```

## Step 3: Split the Tests
Following the Code Factory testing invariants (§6), mock only external I/O and keep assertions deterministic.

**A. Contract tests (the bouncer).** Table-driven tests on edge cases and refinements. Invalid data must never reach the handler.
```typescript
import { MyTaskInputSchema } from './spec';
test.each([
  { raw: { path: '../etc/passwd' } },
  { raw: { path: '' } },
  { raw: { path: 'ok.txt', extra: 1 } }, // unknown key rejected by strictObject
])('rejects %j', ({ raw }) => {
  expect(MyTaskInputSchema.safeParse(raw).success).toBe(false);
});
```

**B. Logic tests (the chef).** Mock fs/network and assert on the **Result object**, not on thrown errors.
```typescript
import { vi } from 'vitest';
import * as fs from 'node:fs/promises';
import { MyTaskHandler } from './handler';
vi.mock('node:fs/promises');

test('maps ENOENT to FILE_NOT_FOUND', async () => {
  vi.mocked(fs.access).mockRejectedValue(Object.assign(new Error('x'), { code: 'ENOENT' }));
  const result = await new MyTaskHandler().execute({ path: '/fake', force: false });
  expect(result.success).toBe(false);
  if (!result.success) expect(result.error.code).toBe('FILE_NOT_FOUND');
});
```

## Code Factory Notes
- **Zero-dependency plugin scripts** (`skills/*/scripts/*.mjs`, `hooks/*.py`) use the same contract without Zod: a hand-written `parseArgs` (unknown flag → exit `2`), a stable error-code set (`{code, message}` JSON on stderr), and exit codes `0 PASS / 1 FAIL / 2 CONFIG_ERROR`. `designmd-adapter.mjs` and `design-bridge.mjs` are the reference examples.
- **Specs own the contract.** Put the input/output/error schemas in `plans/<feature>-spec.md` §3 before you implement (`cf-plan`). Handlers must not invent new error codes silently; that counts as spec drift in the `cf-eval` Trajectory axis.
- **Never `as`-cast boundary input.** `cf-qa-review` and `cf-eval` (Axis 1, "Contract & Schema Integrity") flag raw `as` assertions on external payloads.
