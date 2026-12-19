import { Module } from '@nestjs/common';
import { PublicController } from './public.controller';
import { PublicService } from './public.service';
import { MenuModule } from '../menu/menu.module';
import { OrdersModule } from '../orders/orders.module';
import { CustomerAccessModule } from '../customer-access/customer-access.module';

@Module({
  imports: [MenuModule, OrdersModule, CustomerAccessModule],
  controllers: [PublicController],
  providers: [PublicService],
})
export class PublicModule {}
