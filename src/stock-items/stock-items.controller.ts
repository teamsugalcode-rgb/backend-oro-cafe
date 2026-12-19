import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { MovementType, StockCategory } from '@prisma/client';
import { StockItemsService } from './stock-items.service';
import { RolesGuard } from '../common/guards/roles.guard';
import { Permissions } from '../common/decorators/permissions.decorator';
import { CurrentUser, CurrentUserPayload } from '../common/decorators/current-user.decorator';
import { toPagination } from '../common/pagination';
import {
  AdjustStockDto,
  CreateStockItemDto,
  ReceiveStockDto,
  UpdateStockItemDto,
  WasteStockDto,
} from './dto/stock-item.dto';

@ApiTags('stock-items')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('stock-items')
export class StockItemsController {
  constructor(private service: StockItemsService) {}

  // Readable by menu managers (recipe editor) and baristas (waste logging) too
  @Permissions('inventory.manage', 'menu.manage', 'stock_counts.manage', 'bar.manage')
  @Get()
  findAll(
    @Query('search') search?: string,
    @Query('category') category?: StockCategory,
    @Query('low') low?: string,
    @Query('includeInactive') includeInactive?: string,
  ) {
    return this.service.findAll({ search, category, low, includeInactive });
  }

  @Permissions('inventory.manage')
  @Get('summary')
  summary() {
    return this.service.summary();
  }

  @Permissions('inventory.manage')
  @Get('movements')
  movements(
    @Query('stockItemId') stockItemId?: string,
    @Query('movementType') movementType?: MovementType,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.service.movements({ stockItemId, movementType, from, to }, toPagination(page, pageSize));
  }

  @Permissions('inventory.manage')
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Permissions('inventory.manage')
  @Post()
  create(@Body() dto: CreateStockItemDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.create(dto, user.userId);
  }

  @Permissions('inventory.manage')
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateStockItemDto) {
    return this.service.update(id, dto);
  }

  @Permissions('inventory.manage')
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }

  @Permissions('inventory.manage')
  @Post('receive')
  receive(@Body() dto: ReceiveStockDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.receive(dto, user.userId);
  }

  @Permissions('inventory.manage', 'bar.manage')
  @Post('waste')
  waste(@Body() dto: WasteStockDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.waste(dto, user.userId);
  }

  @Permissions('inventory.manage')
  @Post('adjust')
  adjust(@Body() dto: AdjustStockDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.adjust(dto, user.userId);
  }
}
