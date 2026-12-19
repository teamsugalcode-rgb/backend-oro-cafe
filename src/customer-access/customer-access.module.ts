import { Module } from '@nestjs/common';
import { CustomerAccessService } from './customer-access.service';
import { KioskDevicesController, TablesController } from './customer-access.controller';

@Module({
  controllers: [TablesController, KioskDevicesController],
  providers: [CustomerAccessService],
  exports: [CustomerAccessService],
})
export class CustomerAccessModule {}
