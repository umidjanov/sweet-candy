---
name: code-review
description: >-
  Reviews TypeScript code for bugs, type-safety gaps, security issues, and clean
  code violations. Use this skill when the user asks to review, audit, or check
  TypeScript files, pull requests, or git changes for errors and code quality.
---

# TypeScript Code Review

Perform a structured review of TypeScript (`*.ts`, `*.tsx`) code covering correctness, type safety, security, and clean code principles. Report findings without modifying code unless the user explicitly asks to apply fixes.

## 1. Determine Review Scope

Identify which files to review:
- If the user names specific files or directories, review those.
- Otherwise, inspect uncommitted or recent changes via `git status` and `git diff` (staged and unstaged).
- Skip generated output (`dist/`, `.next/`, `node_modules/`, `*.tsbuildinfo`).

## 2. Run Automated Checks

Run static checks relevant to the changed workspace(s) before or alongside reading the code:

- **API (`apps/api`)**:
  - Type check: `npx tsc -p apps/api/tsconfig.json --noEmit`
  - Tests (when API logic changed): `npm test --workspace=apps/api`
- **Web (`apps/web`)**:
  - Type check: `npx tsc -p apps/web/tsconfig.json --noEmit`
  - Lint: `npm run lint --workspace=apps/web`

Note any failures verbatim with file and line numbers. Do not claim checks passed if they were skipped or failed.

## 3. Check for Bugs & Type-Safety Issues

Inspect every target file for:

1. **Type Safety**:
   - Implicit or explicit `any`, overly broad `unknown` without narrowing, or `Function` / `{}` types.
   - Unsafe type assertions (`as SomeType`, `as unknown as ...`) and non-null assertions (`!`) that bypass compiler checks.
   - Missing exhaustive checks on discriminated unions (e.g., `switch` without `never` exhaustiveness guard).
2. **Runtime & Logic Bugs**:
   - Unhandled `null` / `undefined` values, optional chaining masking required data, or unsafe array indexing.
   - Unhandled Promises (`await` missing, floating promises, missing `try/catch` or `.catch` on async operations).
   - Off-by-one errors, incorrect boundary conditions, timezone/date pitfalls, or floating-point precision issues in monetary/quantity math.
   - React/Next.js issues (in `.tsx`): missing or stale `useEffect` dependencies, mutating state directly, missing cleanup functions, unkeyed or index-keyed dynamic lists, server/client boundary mismatches.
3. **Validation & Security**:
   - Missing runtime validation (e.g., Zod) at API boundaries, query params, or external responses.
   - Missing auth/authorization checks, leaked internal errors/stack traces in API responses, hardcoded secrets, or SQL/XSS injection vectors.

## 4. Check Clean Code Rules

Evaluate maintainability and structure:

1. **Single Responsibility & Complexity**:
   - Functions or components doing too much; keep functions focused with shallow nesting and early returns instead of deep `if/else` chains.
   - Complex boolean expressions that should be extracted into well-named predicates.
2. **DRY & Reuse**:
   - Duplicated logic within a file or across modules that should be extracted into a shared helper or parameterized.
   - Reimplementing existing project utilities (`apps/web/lib/`, `apps/api/src/utils/`).
3. **Architecture & Separation of Concerns**:
   - In `apps/api`: keep HTTP handling in routes/controllers, validation in `validators/`, and business/DB logic in `services/`.
   - In `apps/web`: keep data fetching, state helpers, and UI presentation cleanly separated.
4. **Naming & Readability**:
   - Ambiguous names (`data`, `item`, `temp`, `handleThing`); booleans should read naturally (`isLoading`, `hasAccess`, `shouldRetry`).
   - Magic numbers or repeated string literals that belong in named constants or enums.
5. **Hygiene**:
   - Dead code, unused imports/variables, leftover `console.log` debugging statements, or commented-out blocks.
   - Comments should explain *why* (invariants, workarounds, edge cases), not restate *what* the code does.

## 5. Report Format

Present the review in the user's language, organized by severity. Only report issues directly observed in files you read or tool output:

- **Summary**: Overall status, automated check results (`tsc`, `lint`, `test`), and scope reviewed.
- **Critical (Bugs / Security / Type-Safety)**: Issues that can cause runtime failures, data corruption, or vulnerabilities.
- **Warning (Maintainability / Clean Code)**: Structural, duplication, error-handling, or complexity issues that hurt reliability.
- **Suggestion (Minor Polish)**: Small readability, naming, or style improvements.

For each finding, include:
1. File path and line number(s).
2. What the issue is and why it matters.
3. A concise fix example or concrete recommendation.
