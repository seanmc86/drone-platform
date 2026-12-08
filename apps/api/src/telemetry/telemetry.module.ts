import { Module } from '@nestjs/common';
import { PartitionMaintenanceService } from './partition-maintenance.service.js';

@Module({
  providers: [PartitionMaintenanceService],
  exports: [PartitionMaintenanceService],
})
export class TelemetryModule {}
