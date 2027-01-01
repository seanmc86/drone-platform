import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Returns } from './returns.decorator.js';

describe('Returns', () => {
  it('accepts object schemas', () => {
    expect(() => Returns(200, z.object({ items: z.array(z.string()) }))).not.toThrow();
  });

  it('rejects top-level array schemas, which Nest would validate element by element', () => {
    expect(() => Returns(200, z.array(z.string()))).toThrow(/wrap lists/);
  });
});
