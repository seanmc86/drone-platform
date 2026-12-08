import { Module } from '@nestjs/common';
import { DronesController } from './drones.controller.js';

@Module({ controllers: [DronesController] })
export class DronesModule {}
