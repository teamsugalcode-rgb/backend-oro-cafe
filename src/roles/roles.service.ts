import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRoleDto } from './dto/create-role.dto';
import { UpdateRoleDto } from './dto/update-role.dto';

@Injectable()
export class RolesService {
  constructor(private prisma: PrismaService) {}

  findAll() {
    return this.prisma.role.findMany({
      include: { rolePermissions: { include: { permission: true } } },
      orderBy: { name: 'asc' },
    });
  }

  findAllPermissions() {
    return this.prisma.permission.findMany({ orderBy: { code: 'asc' } });
  }

  async findOne(id: string) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      include: { rolePermissions: { include: { permission: true } } },
    });
    if (!role) throw new NotFoundException('Role not found');
    return role;
  }

  create(dto: CreateRoleDto) {
    return this.prisma.role
      .create({
        data: {
          name: dto.name.trim().toUpperCase(),
          description: dto.description,
          rolePermissions: dto.permissionIds
            ? { create: dto.permissionIds.map((permissionId) => ({ permissionId })) }
            : undefined,
        },
        include: { rolePermissions: { include: { permission: true } } },
      })
      .catch((err) => {
        if (err?.code === 'P2002') {
          throw new BadRequestException('A group with this name already exists');
        }
        throw err;
      });
  }

  async update(id: string, dto: UpdateRoleDto) {
    await this.findOne(id);
    if (dto.permissionIds) {
      await this.prisma.rolePermission.deleteMany({ where: { roleId: id } });
    }
    return this.prisma.role.update({
      where: { id },
      data: {
        name: dto.name,
        description: dto.description,
        rolePermissions: dto.permissionIds
          ? { create: dto.permissionIds.map((permissionId) => ({ permissionId })) }
          : undefined,
      },
      include: { rolePermissions: { include: { permission: true } } },
    });
  }

  async remove(id: string) {
    await this.findOne(id);
    const assignedCount = await this.prisma.userRole.count({ where: { roleId: id } });
    if (assignedCount > 0) {
      throw new BadRequestException('Role is assigned to users and cannot be removed');
    }
    await this.prisma.role.delete({ where: { id } });
    return { success: true };
  }
}
