import { Injectable, ConflictException, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { Pagination, toPaginated } from '../common/pagination';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  private sanitize(user: any) {
    const { passwordHash, refreshToken, ...rest } = user;
    return rest;
  }

  async findAll(pg?: Pagination | null) {
    const args = {
      include: { userRoles: { include: { role: true } } },
      orderBy: { createdAt: 'desc' as const },
    };
    if (!pg) {
      const users = await this.prisma.user.findMany(args);
      return users.map((u) => this.sanitize(u));
    }
    const [users, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({ ...args, skip: pg.skip, take: pg.take }),
      this.prisma.user.count(),
    ]);
    return toPaginated(users.map((u) => this.sanitize(u)), total, pg);
  }

  async findOne(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: { userRoles: { include: { role: true } } },
    });
    if (!user) throw new NotFoundException('User not found');
    return this.sanitize(user);
  }

  async create(dto: CreateUserDto) {
    const exists = await this.prisma.user.findFirst({
      where: { OR: [{ email: dto.email }, { username: dto.username }] },
    });
    if (exists) throw new ConflictException('Username or email already in use');

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const user = await this.prisma.user.create({
      data: {
        username: dto.username,
        email: dto.email,
        fullName: dto.fullName,
        passwordHash,
        userRoles: dto.roleIds
          ? { create: dto.roleIds.map((roleId) => ({ roleId })) }
          : undefined,
      },
      include: { userRoles: { include: { role: true } } },
    });
    return this.sanitize(user);
  }

  async update(id: string, dto: UpdateUserDto) {
    await this.findOne(id);

    if (dto.email || dto.username) {
      const conflict = await this.prisma.user.findFirst({
        where: {
          id: { not: id },
          OR: [
            ...(dto.email ? [{ email: dto.email }] : []),
            ...(dto.username ? [{ username: dto.username }] : []),
          ],
        },
      });
      if (conflict) throw new ConflictException('Username or email already in use');
    }

    if (dto.roleIds) {
      await this.prisma.userRole.deleteMany({ where: { userId: id } });
    }

    const user = await this.prisma.user.update({
      where: { id },
      data: {
        username: dto.username,
        email: dto.email,
        fullName: dto.fullName,
        isActive: dto.isActive,
        // Drop refresh session when deactivating so the user cannot stay signed in
        ...(dto.isActive === false ? { refreshToken: null } : {}),
        ...(dto.password
          ? { passwordHash: await bcrypt.hash(dto.password, 10), refreshToken: null }
          : {}),
        userRoles: dto.roleIds
          ? { create: dto.roleIds.map((roleId) => ({ roleId })) }
          : undefined,
      },
      include: { userRoles: { include: { role: true } } },
    });
    return this.sanitize(user);
  }

  async remove(id: string) {
    await this.findOne(id);
    // Soft-guard: keep users referenced by transactions / audit history
    const counts = await Promise.all([
      this.prisma.stockMovement.count({ where: { createdById: id } }),
      this.prisma.order.count({ where: { createdById: id } }),
      this.prisma.payment.count({ where: { receivedById: id } }),
      this.prisma.stockCount.count({ where: { createdById: id } }),
      this.prisma.auditLog.count({ where: { userId: id } }),
    ]);
    if (counts.some((c) => c > 0)) {
      await this.prisma.user.update({
        where: { id },
        data: { isActive: false, refreshToken: null },
      });
      return { success: true, deactivated: true };
    }
    await this.prisma.user.delete({ where: { id } });
    return { success: true, deactivated: false };
  }
}
