import { NewPasswordSchema } from '@drone/shared';
import { eq } from 'drizzle-orm';
import { type Pool } from 'pg';
import { createDatabase, createPool, type Database } from '../../src/db/database.js';
import { drones, users } from '../../src/db/schema/index.js';
import { seed } from '../../src/db/seed.js';
import { createTestDatabase } from '../support/database.js';

let pool: Pool;
let db: Database;

beforeAll(async () => {
  pool = createPool({
    connectionString: await createTestDatabase(),
    max: 2,
    statementTimeoutMs: 10_000,
  });
  db = createDatabase(pool);
});

afterAll(async () => {
  await pool.end();
});

describe('seed', () => {
  it('DB-07 is idempotent: running twice leaves one demo user with two drones', async () => {
    const first = await seed(db, 'quiet meadow lantern 77');
    const second = await seed(db, 'quiet meadow lantern 77');
    expect(second.userId).toBe(first.userId);
    expect(await db.select().from(users)).toHaveLength(1);
    expect(await db.select().from(drones).where(eq(drones.ownerId, first.userId))).toHaveLength(2);
  });

  it('DB-13 refuses a demo password over the 128-character maximum', async () => {
    const tooLong = 'correct horse battery staple '.repeat(5); // 145 characters
    await expect(seed(db, tooLong)).rejects.toThrow(/SEED_DEMO_PASSWORD/);
    await expect(seed(db, '😀'.repeat(129))).rejects.toThrow(/SEED_DEMO_PASSWORD/);
  });

  it('DB-14 refuses a common demo password that is long enough to pass the length check', async () => {
    const common = '1qaz2wsx3edc4rfv'; // 16 characters, on the blocklist
    expect(NewPasswordSchema.safeParse(common).success).toBe(true);
    await expect(seed(db, common)).rejects.toThrow(/SEED_DEMO_PASSWORD/);
  });

  it('DB-14 refuses a short demo password', async () => {
    await expect(seed(db, 'password')).rejects.toThrow(/SEED_DEMO_PASSWORD/);
  });
});
