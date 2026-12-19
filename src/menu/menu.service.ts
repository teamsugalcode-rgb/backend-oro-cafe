import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { round2 } from '../common/money';
import { computeUsage, usageCost } from './stock-usage';
import { StorageService } from '../storage/storage.service';
import {
  CreateCategoryDto,
  CreateMenuItemDto,
  SetRecipeDto,
  UpdateCategoryDto,
  UpdateMenuItemDto,
} from './dto/menu.dto';

export const MENU_ITEM_INCLUDE = {
  category: true,
  directStockItem: true,
  recipeLines: { include: { stockItem: true }, orderBy: { stockItem: { name: 'asc' as const } } },
  modifierGroups: {
    include: {
      modifierGroup: {
        include: {
          modifiers: {
            where: { isActive: true },
            orderBy: [{ sortOrder: 'asc' as const }, { name: 'asc' as const }],
            include: { stockRules: { include: { stockItem: true, swapFrom: true } } },
          },
        },
      },
    },
  },
} satisfies Prisma.MenuItemInclude;

export type MenuItemFull = Prisma.MenuItemGetPayload<{ include: typeof MENU_ITEM_INCLUDE }>;

/**
 * Adds stock status (sold out / low / items left), modifier groups in display order,
 * and base-serving cost & food-cost % to a menu item.
 */
export function decorateMenuItem(item: MenuItemFull) {
  const groups = item.modifierGroups
    .map((g) => g.modifierGroup)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

  let left: number | null = null;
  let soldOut = !item.isAvailable;
  let low = false;
  if (item.stockTracking === 'DIRECT' && item.directStockItem) {
    left = Math.max(0, Math.floor(Number(item.directStockItem.onHand)));
    if (left <= 0) soldOut = true;
    const reorder = Number(item.directStockItem.reorderLevel);
    low = left > 0 && reorder > 0 && left <= reorder;
  } else if (item.stockTracking === 'RECIPE') {
    low = item.recipeLines.some(
      (l) =>
        Number(l.stockItem.reorderLevel) > 0 && Number(l.stockItem.onHand) <= Number(l.stockItem.reorderLevel),
    );
  }

  // Base serving = default modifiers of each SINGLE group (e.g. 12oz, Hot, Fresh milk)
  const defaults = groups.flatMap((g) => g.modifiers.filter((m) => m.isDefault));
  const avgCost = new Map<string, number>();
  for (const l of item.recipeLines) avgCost.set(l.stockItemId, Number(l.stockItem.avgCost));
  if (item.directStockItem) avgCost.set(item.directStockItem.id, Number(item.directStockItem.avgCost));
  for (const m of defaults) {
    for (const r of m.stockRules) {
      avgCost.set(r.stockItemId, Number(r.stockItem.avgCost));
      if (r.swapFrom) avgCost.set(r.swapFrom.id, Number(r.swapFrom.avgCost));
    }
  }
  const baseCost = round2(usageCost(computeUsage(item, defaults), avgCost));
  const basePrice = Number(item.basePrice) + defaults.reduce((s, m) => s + Number(m.priceDelta), 0);

  const { modifierGroups, ...rest } = item;
  return {
    ...rest,
    modifierGroups: groups,
    stock: { left, soldOut, low },
    costing: {
      baseCost,
      basePrice: round2(basePrice),
      foodCostPct: basePrice > 0 ? round2((baseCost / basePrice) * 100) : 0,
      grossMargin: round2(basePrice - baseCost),
    },
  };
}

/** Which picture of a menu item: the menu photo or the recipe photo. */
export const IMAGE_KINDS = { menu: 'menu', recipe: 'recipe' } as const;
export type ImageKind = (typeof IMAGE_KINDS)[keyof typeof IMAGE_KINDS];
const IMAGE_FIELD = { menu: 'imageUrl', recipe: 'recipeImageUrl' } as const;

@Injectable()
export class MenuService {
  constructor(
    private prisma: PrismaService,
    private storage: StorageService,
  ) {}

  // ---------- Categories ----------
  listCategories() {
    return this.prisma.menuCategory.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { items: { where: { isActive: true } } } } },
    });
  }

  async createCategory(dto: CreateCategoryDto) {
    const exists = await this.prisma.menuCategory.findUnique({ where: { name: dto.name.trim() } });
    if (exists) throw new ConflictException('Category already exists');
    return this.prisma.menuCategory.create({ data: { name: dto.name.trim(), sortOrder: dto.sortOrder ?? 0 } });
  }

  async updateCategory(id: string, dto: UpdateCategoryDto) {
    await this.prisma.menuCategory.findUniqueOrThrow({ where: { id } }).catch(() => {
      throw new NotFoundException('Category not found');
    });
    return this.prisma.menuCategory.update({
      where: { id },
      data: { name: dto.name?.trim(), sortOrder: dto.sortOrder },
    });
  }

  async removeCategory(id: string) {
    const count = await this.prisma.menuItem.count({ where: { categoryId: id } });
    if (count) throw new BadRequestException('Move or delete the menu items in this category first');
    await this.prisma.menuCategory.delete({ where: { id } });
    return { success: true };
  }

  // ---------- Items ----------
  async listItems(query: { categoryId?: string; search?: string; includeInactive?: string }) {
    const items = await this.prisma.menuItem.findMany({
      where: {
        isActive: query.includeInactive === 'true' ? undefined : true,
        categoryId: query.categoryId,
        name: query.search ? { contains: query.search, mode: 'insensitive' } : undefined,
      },
      include: MENU_ITEM_INCLUDE,
      orderBy: [{ category: { sortOrder: 'asc' } }, { sortOrder: 'asc' }, { name: 'asc' }],
    });
    return items.map(decorateMenuItem);
  }

  async getItem(id: string) {
    const item = await this.prisma.menuItem.findUnique({ where: { id }, include: MENU_ITEM_INCLUDE });
    if (!item) throw new NotFoundException('Menu item not found');
    return decorateMenuItem(item);
  }

  private async validateItem(dto: CreateMenuItemDto | UpdateMenuItemDto, current?: { stockTracking: string; directStockItemId: string | null }) {
    const tracking = dto.stockTracking ?? current?.stockTracking ?? 'RECIPE';
    const direct = dto.directStockItemId !== undefined ? dto.directStockItemId : current?.directStockItemId;
    if (tracking === 'DIRECT' && !direct) {
      throw new BadRequestException('Choose the stock item this menu item deducts');
    }
    if (dto.categoryId) {
      const cat = await this.prisma.menuCategory.findUnique({ where: { id: dto.categoryId } });
      if (!cat) throw new BadRequestException('Category not found');
    }
  }

  async createItem(dto: CreateMenuItemDto) {
    await this.validateItem(dto);
    const item = await this.prisma.menuItem.create({
      data: {
        name: dto.name.trim(),
        description: dto.description,
        categoryId: dto.categoryId,
        basePrice: dto.basePrice,
        stockTracking: dto.stockTracking ?? 'RECIPE',
        directStockItemId: dto.stockTracking === 'DIRECT' ? dto.directStockItemId : null,
        needsBar: dto.needsBar ?? true,
        isAvailable: dto.isAvailable ?? true,
        sortOrder: dto.sortOrder ?? 0,
        modifierGroups: dto.modifierGroupIds?.length
          ? { create: dto.modifierGroupIds.map((modifierGroupId) => ({ modifierGroupId })) }
          : undefined,
      },
    });
    return this.getItem(item.id);
  }

  async updateItem(id: string, dto: UpdateMenuItemDto) {
    const current = await this.prisma.menuItem.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Menu item not found');
    await this.validateItem(dto, current);

    const tracking = dto.stockTracking ?? current.stockTracking;
    await this.prisma.$transaction(async (tx) => {
      if (dto.modifierGroupIds) {
        await tx.menuItemModifierGroup.deleteMany({ where: { menuItemId: id } });
      }
      await tx.menuItem.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          description: dto.description,
          categoryId: dto.categoryId,
          basePrice: dto.basePrice,
          stockTracking: dto.stockTracking,
          directStockItemId:
            tracking === 'DIRECT' ? (dto.directStockItemId ?? current.directStockItemId) : null,
          needsBar: dto.needsBar,
          isAvailable: dto.isAvailable,
          isActive: dto.isActive,
          sortOrder: dto.sortOrder,
          modifierGroups: dto.modifierGroupIds?.length
            ? { create: dto.modifierGroupIds.map((modifierGroupId) => ({ modifierGroupId })) }
            : undefined,
        },
      });
    });
    return this.getItem(id);
  }

  async setRecipe(id: string, dto: SetRecipeDto) {
    await this.getItem(id);
    const ids = dto.lines.map((l) => l.stockItemId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Each ingredient can appear only once');
    const found = await this.prisma.stockItem.count({ where: { id: { in: ids } } });
    if (found !== ids.length) throw new BadRequestException('Unknown stock item in recipe');

    await this.prisma.$transaction([
      this.prisma.recipeLine.deleteMany({ where: { menuItemId: id } }),
      this.prisma.recipeLine.createMany({
        data: dto.lines.map((l) => ({ menuItemId: id, stockItemId: l.stockItemId, quantity: l.quantity })),
      }),
    ]);
    return this.getItem(id);
  }

  // ---------- Images ----------
  /** Uploads a menu or recipe photo (saved as an 800px WebP) and replaces the previous one. */
  async setImage(id: string, kind: ImageKind, file: Buffer) {
    const field = IMAGE_FIELD[kind];
    const current = await this.prisma.menuItem.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Menu item not found');

    const uploaded = await this.storage.uploadImage(`menu-items/${id}/${kind}`, file);
    await this.prisma.menuItem.update({ where: { id }, data: { [field]: uploaded.url } });
    await this.storage.removeByUrl(current[field]);
    return { item: await this.getItem(id), resized: uploaded.resized, bytes: uploaded.bytes };
  }

  async removeImage(id: string, kind: ImageKind) {
    const field = IMAGE_FIELD[kind];
    const current = await this.prisma.menuItem.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Menu item not found');
    await this.prisma.menuItem.update({ where: { id }, data: { [field]: null } });
    await this.storage.removeByUrl(current[field]);
    return this.getItem(id);
  }

  async removeItem(id: string) {
    const item = await this.getItem(id);
    const sold = await this.prisma.orderItem.count({ where: { menuItemId: id } });
    if (sold) {
      await this.prisma.menuItem.update({ where: { id }, data: { isActive: false } });
      return { success: true, deactivated: true };
    }
    await this.prisma.menuItem.delete({ where: { id } });
    await Promise.all([this.storage.removeByUrl(item.imageUrl), this.storage.removeByUrl(item.recipeImageUrl)]);
    return { success: true, deactivated: false };
  }
}
