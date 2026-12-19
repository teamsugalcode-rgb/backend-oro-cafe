import { PrismaClient, StockCategory, StockTracking, ModifierRuleType, SelectionType } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';

const prisma = new PrismaClient();

// ------------------------------------------------------------------
// Permissions & roles
// ------------------------------------------------------------------
const PERMISSIONS: Record<string, string> = {
  'orders.manage': 'Take orders and payments at the POS',
  'orders.void': 'Void orders (returns stock)',
  'bar.manage': 'Work the barista queue',
  'menu.manage': 'Edit menu items, options and recipes',
  'inventory.manage': 'Manage stock items, receiving and waste',
  'stock_counts.manage': 'Run and post stock counts',
  'reports.view': 'View dashboard and reports',
  'users.manage': 'Manage staff accounts',
  'roles.manage': 'Manage roles and permissions',
  'settings.manage': 'Change shop settings',
  'audit_logs.view': 'View the audit log',
};

const ROLES: Record<string, { description: string; permissions: string[] | 'ALL' }> = {
  ADMIN: { description: 'Full system access', permissions: 'ALL' },
  MANAGER: {
    description: 'Runs the shop: menu, inventory, counts, reports, voids',
    permissions: [
      'orders.manage',
      'orders.void',
      'bar.manage',
      'menu.manage',
      'inventory.manage',
      'stock_counts.manage',
      'reports.view',
      'settings.manage',
      'audit_logs.view',
    ],
  },
  CASHIER: { description: 'POS orders and payments', permissions: ['orders.manage', 'bar.manage'] },
  BARISTA: { description: 'Barista queue and waste logging', permissions: ['bar.manage'] },
};

// ------------------------------------------------------------------
// Stock items (quantities in usage units, cost per usage unit)
// ------------------------------------------------------------------
type StockSeed = {
  name: string;
  category: StockCategory;
  unit: string;
  onHand: number;
  reorder: number;
  cost: number;
  daily?: boolean;
};

const STOCK: StockSeed[] = [
  { name: 'Espresso beans', category: 'COFFEE', unit: 'g', onHand: 1850, reorder: 2000, cost: 1.2, daily: true },
  { name: 'Fresh milk', category: 'DAIRY', unit: 'ml', onHand: 3900, reorder: 6000, cost: 0.095, daily: true },
  { name: 'Oat milk', category: 'DAIRY', unit: 'ml', onHand: 7000, reorder: 3000, cost: 0.18, daily: true },
  { name: 'Almond milk', category: 'DAIRY', unit: 'ml', onHand: 4000, reorder: 2000, cost: 0.2 },
  { name: 'Condensed milk', category: 'DAIRY', unit: 'ml', onHand: 2000, reorder: 800, cost: 0.12 },
  { name: 'Vanilla syrup', category: 'SYRUPS', unit: 'ml', onHand: 820, reorder: 500, cost: 0.5, daily: true },
  { name: 'Caramel syrup', category: 'SYRUPS', unit: 'ml', onHand: 900, reorder: 500, cost: 0.5 },
  { name: 'Chocolate sauce', category: 'SYRUPS', unit: 'ml', onHand: 1500, reorder: 500, cost: 0.4 },
  { name: 'Matcha powder', category: 'PREP', unit: 'g', onHand: 500, reorder: 200, cost: 3 },
  { name: 'Cold brew (batch)', category: 'PREP', unit: 'ml', onHand: 1200, reorder: 2000, cost: 0.15, daily: true },
  { name: '12oz cup', category: 'PACKAGING', unit: 'pc', onHand: 138, reorder: 100, cost: 5.5, daily: true },
  { name: '16oz cup', category: 'PACKAGING', unit: 'pc', onHand: 90, reorder: 100, cost: 6, daily: true },
  { name: 'Lid', category: 'PACKAGING', unit: 'pc', onHand: 230, reorder: 150, cost: 2, daily: true },
  { name: 'Butter croissant', category: 'PASTRIES', unit: 'pc', onHand: 6, reorder: 4, cost: 42, daily: true },
  { name: 'Banana bread', category: 'PASTRIES', unit: 'pc', onHand: 0, reorder: 3, cost: 35, daily: true },
  { name: 'Bottled water 500ml', category: 'RETAIL', unit: 'pc', onHand: 24, reorder: 12, cost: 15 },
  { name: 'Coke in can', category: 'RETAIL', unit: 'pc', onHand: 18, reorder: 12, cost: 30 },
  { name: 'Potato chips', category: 'RETAIL', unit: 'pc', onHand: 3, reorder: 5, cost: 25 },
  { name: 'Bottled iced tea', category: 'RETAIL', unit: 'pc', onHand: 10, reorder: 6, cost: 35 },
];

// ------------------------------------------------------------------
// Option groups. Rules: [type, stockItem, qty | swapFrom, onlyIfUsed?]
// ------------------------------------------------------------------
type RuleSeed =
  | { type: 'DELTA'; item: string; qty: number; onlyIfUsed?: boolean }
  | { type: 'SWAP'; from: string; to: string };

type GroupSeed = {
  name: string;
  selection: SelectionType;
  required: boolean;
  sortOrder: number;
  options: Array<{ name: string; price?: number; isDefault?: boolean; rules?: RuleSeed[] }>;
};

const GROUPS: GroupSeed[] = [
  {
    name: 'Size',
    selection: 'SINGLE',
    required: true,
    sortOrder: 1,
    options: [
      { name: '12oz', isDefault: true },
      {
        name: '16oz',
        price: 30,
        rules: [
          { type: 'DELTA', item: 'Fresh milk', qty: 80, onlyIfUsed: true },
          { type: 'SWAP', from: '12oz cup', to: '16oz cup' },
        ],
      },
    ],
  },
  {
    name: 'Shots',
    selection: 'SINGLE',
    required: true,
    sortOrder: 2,
    options: [
      { name: 'Single', isDefault: true },
      { name: 'Double', price: 30, rules: [{ type: 'DELTA', item: 'Espresso beans', qty: 9 }] },
    ],
  },
  {
    name: 'Temperature',
    selection: 'SINGLE',
    required: true,
    sortOrder: 3,
    options: [{ name: 'Hot', isDefault: true }, { name: 'Iced' }],
  },
  {
    name: 'Milk',
    selection: 'SINGLE',
    required: true,
    sortOrder: 4,
    options: [
      { name: 'Fresh milk', isDefault: true },
      { name: 'Oat milk', price: 35, rules: [{ type: 'SWAP', from: 'Fresh milk', to: 'Oat milk' }] },
      { name: 'Almond milk', price: 35, rules: [{ type: 'SWAP', from: 'Fresh milk', to: 'Almond milk' }] },
    ],
  },
  {
    name: 'Add-ons',
    selection: 'MULTIPLE',
    required: false,
    sortOrder: 5,
    options: [
      { name: 'Extra shot', price: 40, rules: [{ type: 'DELTA', item: 'Espresso beans', qty: 9 }] },
      { name: 'Vanilla', price: 25, rules: [{ type: 'DELTA', item: 'Vanilla syrup', qty: 15 }] },
      { name: 'Caramel', price: 25, rules: [{ type: 'DELTA', item: 'Caramel syrup', qty: 15 }] },
    ],
  },
  {
    name: 'Sugar level',
    selection: 'SINGLE',
    required: false,
    sortOrder: 6,
    options: [{ name: '100%', isDefault: true }, { name: '75%' }, { name: '50%' }, { name: '0%' }],
  },
  {
    name: 'Pastry',
    selection: 'SINGLE',
    required: false,
    sortOrder: 7,
    options: [{ name: 'As is', isDefault: true }, { name: 'Warmed' }],
  },
];

// ------------------------------------------------------------------
// Menu
// ------------------------------------------------------------------
const CATEGORIES = ['Espresso', 'Non-coffee', 'Cold brew', 'Pastries', 'Grab & go'];

type ItemSeed = {
  name: string;
  description: string;
  category: string;
  price: number;
  tracking?: StockTracking;
  direct?: string;
  needsBar?: boolean;
  groups: string[];
  recipe?: Array<[string, number]>;
};

const CUP_12 = [['12oz cup', 1], ['Lid', 1]] as Array<[string, number]>;
const MILK_DRINK = ['Size', 'Temperature', 'Milk', 'Add-ons', 'Sugar level'];

const ITEMS: ItemSeed[] = [
  { name: 'Espresso', description: 'A straight shot', category: 'Espresso', price: 110, groups: ['Shots'], recipe: [['Espresso beans', 9]] },
  {
    name: 'Americano',
    description: 'Espresso and hot water',
    category: 'Espresso',
    price: 120,
    groups: ['Size', 'Temperature', 'Add-ons', 'Sugar level'],
    recipe: [['Espresso beans', 18], ...CUP_12],
  },
  {
    name: 'Cappuccino',
    description: 'Espresso, milk and foam',
    category: 'Espresso',
    price: 150,
    groups: ['Size', 'Milk', 'Add-ons', 'Sugar level'],
    recipe: [['Espresso beans', 18], ['Fresh milk', 180], ...CUP_12],
  },
  {
    name: 'Latte',
    description: 'Espresso with steamed milk',
    category: 'Espresso',
    price: 150,
    groups: MILK_DRINK,
    recipe: [['Espresso beans', 18], ['Fresh milk', 220], ...CUP_12],
  },
  {
    name: 'Spanish Latte',
    description: 'Sweetened with condensed milk',
    category: 'Espresso',
    price: 165,
    groups: MILK_DRINK,
    recipe: [['Espresso beans', 18], ['Fresh milk', 180], ['Condensed milk', 30], ...CUP_12],
  },
  {
    name: 'Caramel Macchiato',
    description: 'Vanilla, milk, caramel drizzle',
    category: 'Espresso',
    price: 175,
    groups: MILK_DRINK,
    recipe: [['Espresso beans', 18], ['Fresh milk', 200], ['Vanilla syrup', 15], ['Caramel syrup', 15], ...CUP_12],
  },
  {
    name: 'Mocha',
    description: 'Espresso, chocolate, milk',
    category: 'Espresso',
    price: 170,
    groups: MILK_DRINK,
    recipe: [['Espresso beans', 18], ['Fresh milk', 180], ['Chocolate sauce', 30], ...CUP_12],
  },
  {
    name: 'Matcha Latte',
    description: 'Stone-ground matcha with milk',
    category: 'Non-coffee',
    price: 170,
    groups: ['Size', 'Temperature', 'Milk', 'Sugar level'],
    recipe: [['Matcha powder', 5], ['Fresh milk', 220], ...CUP_12],
  },
  {
    name: 'Chocolate',
    description: 'Rich chocolate with milk',
    category: 'Non-coffee',
    price: 140,
    groups: ['Size', 'Temperature', 'Milk', 'Sugar level'],
    recipe: [['Chocolate sauce', 40], ['Fresh milk', 220], ...CUP_12],
  },
  {
    name: 'Cold Brew',
    description: 'Steeped 18 hours, served over ice',
    category: 'Cold brew',
    price: 160,
    groups: ['Add-ons', 'Sugar level'],
    recipe: [['Cold brew (batch)', 250], ['16oz cup', 1], ['Lid', 1]],
  },
  { name: 'Butter Croissant', description: 'Flaky, all-butter', category: 'Pastries', price: 95, tracking: 'DIRECT', direct: 'Butter croissant', groups: ['Pastry'] },
  { name: 'Banana Bread', description: 'Moist loaf slice', category: 'Pastries', price: 85, tracking: 'DIRECT', direct: 'Banana bread', groups: ['Pastry'] },
  { name: 'Bottled Water 500ml', description: '', category: 'Grab & go', price: 35, tracking: 'DIRECT', direct: 'Bottled water 500ml', needsBar: false, groups: [] },
  { name: 'Coke in Can', description: '', category: 'Grab & go', price: 55, tracking: 'DIRECT', direct: 'Coke in can', needsBar: false, groups: [] },
  { name: 'Potato Chips', description: '', category: 'Grab & go', price: 45, tracking: 'DIRECT', direct: 'Potato chips', needsBar: false, groups: [] },
  { name: 'Bottled Iced Tea', description: '', category: 'Grab & go', price: 65, tracking: 'DIRECT', direct: 'Bottled iced tea', needsBar: false, groups: [] },
];

async function main() {
  // --- Permissions & roles ---
  const permissions = await Promise.all(
    Object.entries(PERMISSIONS).map(([code, description]) =>
      prisma.permission.upsert({ where: { code }, update: { description }, create: { code, description } }),
    ),
  );
  const roleIds: Record<string, string> = {};
  for (const [name, def] of Object.entries(ROLES)) {
    const role = await prisma.role.upsert({
      where: { name },
      update: {},
      create: { name, description: def.description },
    });
    roleIds[name] = role.id;
    const codes = def.permissions === 'ALL' ? Object.keys(PERMISSIONS) : def.permissions;
    for (const perm of permissions.filter((p) => codes.includes(p.code))) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
        update: {},
        create: { roleId: role.id, permissionId: perm.id },
      });
    }
  }

  // --- Admin user ---
  const adminEmail = process.env.SEED_ADMIN_EMAIL || 'admin@jojocoffee.local';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || 'Admin@12345';
  const admin = await prisma.user.upsert({
    where: { email: adminEmail },
    update: {},
    create: {
      username: 'admin',
      email: adminEmail,
      passwordHash: await bcrypt.hash(adminPassword, 10),
      fullName: 'Shop Administrator',
    },
  });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: admin.id, roleId: roleIds.ADMIN } },
    update: {},
    create: { userId: admin.id, roleId: roleIds.ADMIN },
  });

  // --- Settings ---
  await prisma.setting.upsert({
    where: { key: 'shop_name' },
    update: {},
    create: { key: 'shop_name', value: 'ORO Cafe Kitchen' },
  });

  // --- Tables 1-8, each with its own QR token (only on a fresh database) ---
  if ((await prisma.diningTable.count()) === 0) {
    await prisma.diningTable.createMany({
      data: Array.from({ length: 8 }, (_, i) => ({ label: String(i + 1), token: randomBytes(16).toString('base64url') })),
    });
  }

  // --- Stock items (opening balance posted to the ledger once) ---
  const stock: Record<string, string> = {};
  for (const s of STOCK) {
    const existing = await prisma.stockItem.findUnique({ where: { name: s.name } });
    if (existing) {
      stock[s.name] = existing.id;
      continue;
    }
    const item = await prisma.stockItem.create({
      data: {
        name: s.name,
        category: s.category,
        unit: s.unit,
        onHand: s.onHand,
        reorderLevel: s.reorder,
        avgCost: s.cost,
        countDaily: !!s.daily,
        expiresAt: s.category === 'PASTRIES' && s.onHand > 0 ? new Date(Date.now() + 12 * 60 * 60 * 1000) : null,
      },
    });
    stock[s.name] = item.id;
    if (s.onHand > 0) {
      await prisma.stockMovement.create({
        data: {
          stockItemId: item.id,
          movementType: 'ADJUSTMENT',
          quantity: s.onHand,
          unitCost: s.cost,
          referenceType: 'MANUAL',
          remarks: 'Opening balance',
          createdById: admin.id,
        },
      });
    }
  }

  // --- Option groups, options and stock rules ---
  const groupIds: Record<string, string> = {};
  for (const g of GROUPS) {
    const group = await prisma.modifierGroup.upsert({
      where: { name: g.name },
      update: {},
      create: { name: g.name, selection: g.selection, required: g.required, sortOrder: g.sortOrder },
    });
    groupIds[g.name] = group.id;
    for (const [idx, o] of g.options.entries()) {
      const existing = await prisma.modifier.findUnique({
        where: { groupId_name: { groupId: group.id, name: o.name } },
      });
      if (existing) continue;
      const mod = await prisma.modifier.create({
        data: { groupId: group.id, name: o.name, priceDelta: o.price ?? 0, isDefault: !!o.isDefault, sortOrder: idx },
      });
      for (const r of o.rules ?? []) {
        await prisma.modifierStockRule.create({
          data:
            r.type === 'DELTA'
              ? {
                  modifierId: mod.id,
                  type: ModifierRuleType.DELTA,
                  stockItemId: stock[r.item],
                  quantity: r.qty,
                  onlyIfUsed: !!r.onlyIfUsed,
                }
              : {
                  modifierId: mod.id,
                  type: ModifierRuleType.SWAP,
                  stockItemId: stock[r.to],
                  swapFromItemId: stock[r.from],
                },
        });
      }
    }
  }

  // --- Menu ---
  const categoryIds: Record<string, string> = {};
  for (const [idx, name] of CATEGORIES.entries()) {
    const c = await prisma.menuCategory.upsert({ where: { name }, update: {}, create: { name, sortOrder: idx } });
    categoryIds[name] = c.id;
  }

  for (const [idx, it] of ITEMS.entries()) {
    const existing = await prisma.menuItem.findFirst({ where: { name: it.name } });
    if (existing) continue;
    await prisma.menuItem.create({
      data: {
        name: it.name,
        description: it.description || null,
        categoryId: categoryIds[it.category],
        basePrice: it.price,
        stockTracking: it.tracking ?? 'RECIPE',
        directStockItemId: it.direct ? stock[it.direct] : null,
        needsBar: it.needsBar ?? true,
        sortOrder: idx,
        recipeLines: it.recipe
          ? { create: it.recipe.map(([name, quantity]) => ({ stockItemId: stock[name], quantity })) }
          : undefined,
        modifierGroups: { create: it.groups.map((g) => ({ modifierGroupId: groupIds[g] })) },
      },
    });
  }

  // eslint-disable-next-line no-console
  console.log(`Seed complete. Admin login: ${adminEmail} (password from SEED_ADMIN_PASSWORD, default Admin@12345)`);
}

main()
  .catch((e) => {
    // eslint-disable-next-line no-console
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
