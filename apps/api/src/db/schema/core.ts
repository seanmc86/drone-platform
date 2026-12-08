import { sql } from 'drizzle-orm';
import { check, index, pgTable, smallint, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, tstz, updatedAt } from './columns.js';

export const USER_ROLES = ['user', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const FLIGHT_STATUSES = ['active', 'completed', 'aborted'] as const;
export type FlightStatus = (typeof FLIGHT_STATUSES)[number];

export const users = pgTable(
  'users',
  {
    id: id(),
    /** Normalised (trimmed, lower-cased) by the app before storage. */
    email: text('email').notNull(),
    /** Argon2id PHC string: algorithm, parameters, salt and hash in one value. */
    passwordHash: text('password_hash').notNull(),
    displayName: text('display_name').notNull(),
    role: text('role').$type<UserRole>().notNull().default('user'),
    /** Sessions created before this instant are invalid. */
    passwordChangedAt: tstz('password_changed_at').notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Enforced in the database too, so a script or bug bypassing normalisation can't create duplicates.
    uniqueIndex('users_email_lower_uq').on(sql`lower(${t.email})`),
    check('users_role_ck', sql`${t.role} IN ('user', 'admin')`),
  ],
);

export const drones = pgTable(
  'drones',
  {
    id: id(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    model: text('model').notNull(),
    /** MAVLink system ID (1–255); the bridge maps incoming traffic to a drone with it. */
    mavlinkSystemId: smallint('mavlink_system_id').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('drones_owner_name_uq').on(t.ownerId, t.name),
    check('drones_mavlink_system_id_ck', sql`${t.mavlinkSystemId} BETWEEN 1 AND 255`),
  ],
);

export const flights = pgTable(
  'flights',
  {
    id: id(),
    droneId: uuid('drone_id')
      .notNull()
      .references(() => drones.id, { onDelete: 'cascade' }),
    status: text('status').$type<FlightStatus>().notNull().default('active'),
    startedAt: tstz('started_at').notNull(),
    endedAt: tstz('ended_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('flights_drone_started_idx').on(t.droneId, t.startedAt.desc()),
    check('flights_status_ck', sql`${t.status} IN ('active', 'completed', 'aborted')`),
    check(
      'flights_ended_after_started_ck',
      sql`${t.endedAt} IS NULL OR ${t.endedAt} >= ${t.startedAt}`,
    ),
  ],
);
