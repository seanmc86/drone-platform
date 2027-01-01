/**
 * Idempotent development seed: a demo user and two drones. Flights arrive from the bridge (week 3).
 * Usage: SEED_DEMO_PASSWORD=... pnpm --filter @drone/api db:seed
 */
import { pathToFileURL } from 'node:url';
import { and, eq, sql } from 'drizzle-orm';
import { NewPasswordSchema } from '@drone/shared';
import { hashPassword, passwordPolicyIssues } from '../auth/password.js';
import { createDatabase, createPool, type Database } from './database.js';
import { drones, users } from './schema/index.js';

export const DEMO_EMAIL = 'demo@example.com';
const DEMO_DRONES = [
  { name: 'Survey quad', model: 'PX4 SIH quadx', mavlinkSystemId: 1 },
  { name: 'Mapping hex', model: 'PX4 SIH hex', mavlinkSystemId: 2 },
];

export async function seed(db: Database, demoPassword: string): Promise<{ userId: string }> {
  const issues = passwordPolicyIssues(demoPassword, {
    email: DEMO_EMAIL,
    displayName: 'Demo Pilot',
  });
  // Same length rules as registration (15–128 code points), so the seeded account could also have signed up.
  if (!NewPasswordSchema.safeParse(demoPassword).success || issues.length) {
    throw new Error('SEED_DEMO_PASSWORD must be 15–128 characters and not common');
  }

  return db.transaction(async (tx) => {
    let [user] = await tx
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${DEMO_EMAIL}`);
    user ??= (
      await tx
        .insert(users)
        .values({
          email: DEMO_EMAIL,
          passwordHash: await hashPassword(demoPassword),
          displayName: 'Demo Pilot',
        })
        .returning()
    )[0];
    if (!user) throw new Error('could not create demo user');

    for (const drone of DEMO_DRONES) {
      const [existing] = await tx
        .select({ id: drones.id })
        .from(drones)
        .where(and(eq(drones.ownerId, user.id), eq(drones.name, drone.name)));
      if (!existing) await tx.insert(drones).values({ ...drone, ownerId: user.id });
    }
    return { userId: user.id };
  });
}

// CLI entry point (not run when imported by tests).
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { DATABASE_URL, SEED_DEMO_PASSWORD, NODE_ENV } = process.env;
  if (NODE_ENV === 'production') throw new Error('Refusing to seed a production database');
  if (!DATABASE_URL || !SEED_DEMO_PASSWORD) {
    throw new Error('DATABASE_URL and SEED_DEMO_PASSWORD are required');
  }
  const pool = createPool({ connectionString: DATABASE_URL, max: 1, statementTimeoutMs: 30_000 });
  try {
    const { userId } = await seed(createDatabase(pool), SEED_DEMO_PASSWORD);
    console.log(`Seeded ${DEMO_EMAIL} (${userId}) with ${String(DEMO_DRONES.length)} drones`);
  } finally {
    await pool.end();
  }
}
