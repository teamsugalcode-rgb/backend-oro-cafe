import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const needsPermissions = !!requiredPermissions?.length;
    const needsRoles = !!requiredRoles?.length;
    if (!needsPermissions && !needsRoles) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user;
    if (!user) return false;

    const userRoles = await this.prisma.userRole.findMany({
      where: { userId: user.userId },
      include: {
        role: {
          include: {
            rolePermissions: { include: { permission: true } },
          },
        },
      },
    });

    if (needsPermissions) {
      const permissionCodes = new Set(
        userRoles.flatMap((ur) => ur.role.rolePermissions.map((rp) => rp.permission.code)),
      );
      return requiredPermissions.some((code) => permissionCodes.has(code));
    }

    const roleNames = userRoles.map((ur) => ur.role.name);
    return requiredRoles.some((role) => roleNames.includes(role));
  }
}
