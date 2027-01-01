import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpStatus,
  Inject,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { desc, eq } from 'drizzle-orm';
import {
  type CreateDroneRequest,
  CreateDroneRequestSchema,
  type Drone,
  type DroneList,
  DroneListSchema,
  DroneSchema,
} from '@drone/shared';
import { CurrentUser, type Principal } from '../auth/decorators.js';
import { PG_FOREIGN_KEY_VIOLATION, PG_UNIQUE_VIOLATION, pgErrorCode } from '../common/errors.js';
import { Errors, Returns } from '../common/returns.decorator.js';
import { type Database, DB } from '../db/database.js';
import { drones } from '../db/schema/index.js';

type DroneRow = typeof drones.$inferSelect;

/** Minimal protected resource for week 2: a user's own drones. Grows in weeks 3–4. */
@ApiTags('drones')
@ApiBearerAuth()
@Errors(HttpStatus.UNAUTHORIZED)
@Controller('drones')
export class DronesController {
  constructor(@Inject(DB) private readonly db: Database) {}

  @Get()
  @Returns(HttpStatus.OK, DroneListSchema, "The caller's drones, newest first")
  async list(@CurrentUser() principal: Principal): Promise<DroneList> {
    const rows = await this.db
      .select()
      .from(drones)
      .where(eq(drones.ownerId, principal.userId))
      .orderBy(desc(drones.createdAt));
    return { items: rows.map(toDroneDto) };
  }

  @Post()
  @Returns(HttpStatus.CREATED, DroneSchema, 'Drone created')
  @Errors(HttpStatus.BAD_REQUEST, HttpStatus.CONFLICT)
  async create(
    @CurrentUser() principal: Principal,
    @Body({ schema: CreateDroneRequestSchema }) body: CreateDroneRequest,
  ): Promise<Drone> {
    try {
      const [row] = await this.db
        .insert(drones)
        .values({ ...body, ownerId: principal.userId })
        .returning();
      if (!row) throw new Error('insert returned no drone');
      return toDroneDto(row);
    } catch (error) {
      if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) {
        throw new ConflictException('You already have a drone with this name');
      }
      // A valid access token can outlive its user (tokens are stateless, up to 15 minutes): the owner FK fails.
      if (pgErrorCode(error) === PG_FOREIGN_KEY_VIOLATION) {
        throw new UnauthorizedException('Invalid or expired access token');
      }
      throw error;
    }
  }
}

function toDroneDto(row: DroneRow): Drone {
  return {
    id: row.id,
    name: row.name,
    model: row.model,
    mavlinkSystemId: row.mavlinkSystemId,
    createdAt: row.createdAt.toISOString(),
  };
}
