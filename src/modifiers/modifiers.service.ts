import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateModifierDto,
  CreateModifierGroupDto,
  SetModifierRulesDto,
  UpdateModifierDto,
  UpdateModifierGroupDto,
} from './dto/modifier.dto';

const groupInclude = {
  modifiers: {
    orderBy: [{ sortOrder: 'asc' as const }, { name: 'asc' as const }],
    include: {
      stockRules: {
        include: {
          stockItem: { select: { id: true, name: true, unit: true, avgCost: true } },
          swapFrom: { select: { id: true, name: true, unit: true, avgCost: true } },
        },
      },
    },
  },
  _count: { select: { menuItems: true } },
};

@Injectable()
export class ModifiersService {
  constructor(private prisma: PrismaService) {}

  listGroups() {
    return this.prisma.modifierGroup.findMany({
      include: groupInclude,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async getGroup(id: string) {
    const group = await this.prisma.modifierGroup.findUnique({ where: { id }, include: groupInclude });
    if (!group) throw new NotFoundException('Option group not found');
    return group;
  }

  async createGroup(dto: CreateModifierGroupDto) {
    const exists = await this.prisma.modifierGroup.findUnique({ where: { name: dto.name.trim() } });
    if (exists) throw new ConflictException('An option group with this name already exists');
    const group = await this.prisma.modifierGroup.create({
      data: {
        name: dto.name.trim(),
        selection: dto.selection ?? 'SINGLE',
        required: dto.required ?? false,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
    return this.getGroup(group.id);
  }

  async updateGroup(id: string, dto: UpdateModifierGroupDto) {
    await this.getGroup(id);
    await this.prisma.modifierGroup.update({
      where: { id },
      data: { name: dto.name?.trim(), selection: dto.selection, required: dto.required, sortOrder: dto.sortOrder },
    });
    return this.getGroup(id);
  }

  async removeGroup(id: string) {
    await this.getGroup(id);
    // Order items keep a JSON snapshot of modifiers, so history is unaffected.
    await this.prisma.modifierGroup.delete({ where: { id } });
    return { success: true };
  }

  private async ensureSingleDefault(groupId: string, modifierId: string) {
    const group = await this.prisma.modifierGroup.findUnique({ where: { id: groupId } });
    if (group?.selection === 'SINGLE') {
      await this.prisma.modifier.updateMany({
        where: { groupId, id: { not: modifierId } },
        data: { isDefault: false },
      });
    }
  }

  async createModifier(dto: CreateModifierDto) {
    await this.getGroup(dto.groupId);
    const clash = await this.prisma.modifier.findUnique({
      where: { groupId_name: { groupId: dto.groupId, name: dto.name.trim() } },
    });
    if (clash) throw new ConflictException('This option already exists in the group');
    const modifier = await this.prisma.modifier.create({
      data: {
        groupId: dto.groupId,
        name: dto.name.trim(),
        priceDelta: dto.priceDelta ?? 0,
        isDefault: dto.isDefault ?? false,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
    if (modifier.isDefault) await this.ensureSingleDefault(modifier.groupId, modifier.id);
    return this.getGroup(dto.groupId);
  }

  async updateModifier(id: string, dto: UpdateModifierDto) {
    const current = await this.prisma.modifier.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Option not found');
    const modifier = await this.prisma.modifier.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        priceDelta: dto.priceDelta,
        isDefault: dto.isDefault,
        sortOrder: dto.sortOrder,
        isActive: dto.isActive,
      },
    });
    if (dto.isDefault) await this.ensureSingleDefault(modifier.groupId, modifier.id);
    return this.getGroup(modifier.groupId);
  }

  async removeModifier(id: string) {
    const current = await this.prisma.modifier.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Option not found');
    await this.prisma.modifier.delete({ where: { id } });
    return this.getGroup(current.groupId);
  }

  /** Replaces all stock rules of a modifier. Rules apply to every menu item offering it. */
  async setRules(id: string, dto: SetModifierRulesDto) {
    const modifier = await this.prisma.modifier.findUnique({ where: { id } });
    if (!modifier) throw new NotFoundException('Option not found');

    for (const r of dto.rules) {
      if (r.type === 'DELTA' && !r.quantity) throw new BadRequestException('Add/remove rules need a quantity');
      if (r.type === 'SWAP' && !r.swapFromItemId) throw new BadRequestException('Swap rules need the item to replace');
      if (r.type === 'SWAP' && r.swapFromItemId === r.stockItemId) {
        throw new BadRequestException('Swap to a different item');
      }
    }
    const ids = [...new Set(dto.rules.flatMap((r) => [r.stockItemId, r.swapFromItemId].filter(Boolean) as string[]))];
    const found = await this.prisma.stockItem.count({ where: { id: { in: ids } } });
    if (found !== ids.length) throw new BadRequestException('Unknown stock item in rules');

    await this.prisma.$transaction([
      this.prisma.modifierStockRule.deleteMany({ where: { modifierId: id } }),
      this.prisma.modifierStockRule.createMany({
        data: dto.rules.map((r) => ({
          modifierId: id,
          type: r.type,
          stockItemId: r.stockItemId,
          quantity: r.type === 'DELTA' ? r.quantity! : 0,
          onlyIfUsed: r.type === 'DELTA' ? !!r.onlyIfUsed : false,
          swapFromItemId: r.type === 'SWAP' ? r.swapFromItemId : null,
        })),
      }),
    ]);
    return this.getGroup(modifier.groupId);
  }
}
