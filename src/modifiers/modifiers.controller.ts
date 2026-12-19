import { Body, Controller, Delete, Get, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ModifiersService } from './modifiers.service';
import { RolesGuard } from '../common/guards/roles.guard';
import { Permissions } from '../common/decorators/permissions.decorator';
import {
  CreateModifierDto,
  CreateModifierGroupDto,
  SetModifierRulesDto,
  UpdateModifierDto,
  UpdateModifierGroupDto,
} from './dto/modifier.dto';

@ApiTags('modifiers')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('modifiers')
export class ModifiersController {
  constructor(private service: ModifiersService) {}

  @Get('groups')
  listGroups() {
    return this.service.listGroups();
  }

  @Permissions('menu.manage')
  @Post('groups')
  createGroup(@Body() dto: CreateModifierGroupDto) {
    return this.service.createGroup(dto);
  }

  @Permissions('menu.manage')
  @Patch('groups/:id')
  updateGroup(@Param('id') id: string, @Body() dto: UpdateModifierGroupDto) {
    return this.service.updateGroup(id, dto);
  }

  @Permissions('menu.manage')
  @Delete('groups/:id')
  removeGroup(@Param('id') id: string) {
    return this.service.removeGroup(id);
  }

  @Permissions('menu.manage')
  @Post()
  createModifier(@Body() dto: CreateModifierDto) {
    return this.service.createModifier(dto);
  }

  @Permissions('menu.manage')
  @Patch(':id')
  updateModifier(@Param('id') id: string, @Body() dto: UpdateModifierDto) {
    return this.service.updateModifier(id, dto);
  }

  @Permissions('menu.manage')
  @Delete(':id')
  removeModifier(@Param('id') id: string) {
    return this.service.removeModifier(id);
  }

  @Permissions('menu.manage')
  @Put(':id/rules')
  setRules(@Param('id') id: string, @Body() dto: SetModifierRulesDto) {
    return this.service.setRules(id, dto);
  }
}
