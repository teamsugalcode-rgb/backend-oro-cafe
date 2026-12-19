import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Pagination, toPaginated } from '../common/pagination';

@Injectable()
export class AuditLogService {
  constructor(private prisma: PrismaService) {}

  log(userId: string | undefined, action: string, entityType: string, entityId?: string, metadata?: any) {
    return this.prisma.auditLog.create({
      data: { userId, action, entityType, entityId, metadata },
    });
  }

  async findAll(entityType?: string, pg?: Pagination | null) {
    const where = { entityType };
    const args = {
      where,
      include: { user: { select: { id: true, fullName: true, username: true } } },
      orderBy: { createdAt: 'desc' as const },
    };
    if (!pg) return this.prisma.auditLog.findMany({ ...args, take: 200 });
    const [data, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({ ...args, skip: pg.skip, take: pg.take }),
      this.prisma.auditLog.count({ where }),
    ]);
    return toPaginated(data, total, pg);
  }
}
