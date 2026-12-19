import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { OrderSource, PaymentStatus } from '@prisma/client';
import { OrdersService } from './orders.service';
import { RolesGuard } from '../common/guards/roles.guard';
import { Permissions } from '../common/decorators/permissions.decorator';
import { CurrentUser, CurrentUserPayload } from '../common/decorators/current-user.decorator';
import { toPagination } from '../common/pagination';
import {
  BarStatusDto,
  CreateOrderDto,
  DiscountDto,
  PayOrderDto,
  UpdateOrderDto,
  VoidOrderDto,
} from './dto/order.dto';

@ApiTags('orders')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('orders')
export class OrdersController {
  constructor(private service: OrdersService) {}

  @Permissions('orders.manage', 'reports.view')
  @Get()
  findAll(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('paymentStatus') paymentStatus?: PaymentStatus,
    @Query('source') source?: OrderSource,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.service.findAll({ from, to, paymentStatus, source, search }, toPagination(page, pageSize));
  }

  @Permissions('orders.manage')
  @Get('open')
  open() {
    return this.service.openOrders();
  }

  @Permissions('bar.manage', 'orders.manage')
  @Get('queue')
  queue() {
    return this.service.queue();
  }

  @Permissions('orders.manage', 'bar.manage', 'reports.view')
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Permissions('orders.manage')
  @Post()
  create(@Body() dto: CreateOrderDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.create(dto, user.userId, 'POS');
  }

  @Permissions('orders.manage')
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateOrderDto) {
    return this.service.update(id, dto);
  }

  @Permissions('orders.manage')
  @Post(':id/discount')
  discount(@Param('id') id: string, @Body() dto: DiscountDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.applyDiscount(id, dto, user.userId);
  }

  @Permissions('orders.manage')
  @Post(':id/pay')
  pay(@Param('id') id: string, @Body() dto: PayOrderDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.pay(id, dto, user.userId);
  }

  @Permissions('bar.manage', 'orders.manage')
  @Post(':id/bar-status')
  barStatus(@Param('id') id: string, @Body() dto: BarStatusDto) {
    return this.service.setBarStatus(id, dto);
  }

  @Permissions('orders.void')
  @Post(':id/void')
  void(@Param('id') id: string, @Body() dto: VoidOrderDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.void(id, dto.reason, user.userId);
  }

  @Permissions('orders.manage')
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}
