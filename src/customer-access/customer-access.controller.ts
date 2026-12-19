import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsInt, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { RolesGuard } from '../common/guards/roles.guard';
import { Permissions } from '../common/decorators/permissions.decorator';
import { CurrentUser, CurrentUserPayload } from '../common/decorators/current-user.decorator';
import { CustomerAccessService } from './customer-access.service';

export class TableCountDto {
  @IsInt()
  @Min(0)
  @Max(200)
  count: number;
}

export class CreateKioskDto {
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name: string;
}

/** Table QR codes. Managing them needs settings.manage. */
@ApiTags('tables')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Permissions('settings.manage')
@Controller('tables')
export class TablesController {
  constructor(private service: CustomerAccessService) {}

  @Get()
  list() {
    return this.service.listTables();
  }

  @Put()
  setCount(@Body() dto: TableCountDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.setTableCount(dto.count, user?.userId);
  }

  /** Replaces every table's QR code; the printed cards must be reprinted. */
  @Post('rotate')
  rotateAll(@CurrentUser() user: CurrentUserPayload) {
    return this.service.rotateTables(undefined, user?.userId);
  }

  @Post(':id/rotate')
  rotate(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: CurrentUserPayload) {
    return this.service.rotateTables(id, user?.userId);
  }
}

/** Paired kiosk tablets. Managing them needs settings.manage. */
@ApiTags('kiosk-devices')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Permissions('settings.manage')
@Controller('kiosk-devices')
export class KioskDevicesController {
  constructor(private service: CustomerAccessService) {}

  @Get()
  list() {
    return this.service.listKiosks();
  }

  /** Returns the device key once: pair the tablet with it straight away. */
  @Post()
  create(@Body() dto: CreateKioskDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.createKiosk(dto.name, user?.userId);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: CurrentUserPayload) {
    return this.service.removeKiosk(id, user?.userId);
  }
}
