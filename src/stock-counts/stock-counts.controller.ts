import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { StockCountsService } from './stock-counts.service';
import { RolesGuard } from '../common/guards/roles.guard';
import { Permissions } from '../common/decorators/permissions.decorator';
import { CurrentUser, CurrentUserPayload } from '../common/decorators/current-user.decorator';
import { CreateStockCountDto, UpdateStockCountDto } from './dto/stock-count.dto';

@ApiTags('stock-counts')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Permissions('stock_counts.manage')
@Controller('stock-counts')
export class StockCountsController {
  constructor(private service: StockCountsService) {}

  @Get()
  findAll() {
    return this.service.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Post()
  create(@Body() dto: CreateStockCountDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.create(dto, user.userId);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateStockCountDto) {
    return this.service.update(id, dto);
  }

  @Post(':id/post')
  post(@Param('id') id: string, @CurrentUser() user: CurrentUserPayload) {
    return this.service.post(id, user.userId);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}
