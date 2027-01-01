import { z } from 'zod';

/** Length in Unicode code points, so an emoji counts as 1 (`string.length` counts UTF-16 units, where it is 2). */
export const codePointLength = (value: string): number => Array.from(value).length;

/**
 * A string whose length is limited in code points, which is what JSON Schema's `minLength`/`maxLength` count, so
 * the documented limit and the enforced one agree.
 *
 * Every code point is 1 or 2 UTF-16 units, so Zod's unit-based `min` and `max * 2` are cheap loose bounds that abort
 * first (one issue, worded with the real limit); the refinements then enforce the exact code-point limits.
 */
export function boundedText(min: number, max: number, options: { trim?: boolean } = {}) {
  const tooShort = `Must be at least ${String(min)} characters`;
  const tooLong = `Must be at most ${String(max)} characters`;
  const base = options.trim ? z.string().trim() : z.string();
  return (
    base
      .min(min, { error: tooShort, abort: true })
      .max(max * 2, { error: tooLong, abort: true })
      // The generated OpenAPI should state the real limit, not the loose one.
      .meta({ maxLength: max })
      .refine((value) => min <= 1 || codePointLength(value) >= min, { error: tooShort })
      .refine((value) => codePointLength(value) <= max, { error: tooLong })
  );
}

/** Postgres text can't store NUL (U+0000): it would surface as a 500 at insert time, so reject it up front. */
export const noNul = (value: string) => !value.includes('\0');

/** A trimmed, non-empty display string of at most 100 code points that Postgres can store. */
export const labelSchema = () =>
  boundedText(1, 100, { trim: true }).refine(noNul, { error: 'Must not contain NUL characters' });
