import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  UseGuards
} from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';

import { PermissionsService } from 'src/permission/permissions.service';
import { EffectivePermissionService, UpdateUserPermissionsPayload } from 'src/permission/services/effective-permission.service';
import { CreatePermissionDto } from 'src/permission/dto/create-permission.dto';
import { UpdatePermissionDto } from 'src/permission/dto/update-permission.dto';
import { PermissionFilterDto } from 'src/permission/dto/permission-filter.dto';
import { Permission } from 'src/permission/serializer/permission.serializer';
import { PermissionGuard } from 'src/common/guard/permission.guard';
import { Pagination } from 'src/paginate';
import JwtTwoFactorGuard from 'src/common/guard/jwt-two-factor.guard';
import { GetUser } from 'src/common/decorators/get-user.decorator';
import { UserEntity } from 'src/auth/entity/user.entity';

@ApiTags('permissions')
@UseGuards(JwtTwoFactorGuard, PermissionGuard)
@Controller('permissions')
@ApiBearerAuth()
export class PermissionsController {
  constructor(
    private readonly permissionsService: PermissionsService,
    private readonly effectivePermissionService: EffectivePermissionService
  ) { }

  @Get('audit-logs')
  getAuditLogs(
    @Query('targetType') targetType?: 'role' | 'user',
    @Query('targetId') targetId?: string,
    @Query('limit') limit?: string
  ) {
    return this.effectivePermissionService.getAuditLogs({
      targetType,
      targetId,
      limit: limit ? Number(limit) : undefined
    });
  }

  @Get('users/:userId')
  getUserPermissions(@Param('userId') userId: string) {
    return this.effectivePermissionService.getUserPermissionState(userId);
  }

  @Put('users/:userId')
  updateUserPermissions(
    @Param('userId') userId: string,
    @Body() payload: UpdateUserPermissionsPayload,
    @GetUser() actor: UserEntity
  ) {
    return this.effectivePermissionService.updateUserPermissions(
      userId,
      payload,
      actor
    );
  }

  @Delete('users/:userId')
  resetUserPermissions(
    @Param('userId') userId: string,
    @GetUser() actor: UserEntity
  ) {
    return this.effectivePermissionService.resetUserPermissions(userId, actor);
  }

  @Get('roles/:roleId/attributes')
  getRoleAttributes(@Param('roleId') roleId: string) {
    return this.effectivePermissionService.getRoleAttributes(roleId);
  }

  @Put('roles/:roleId/attributes')
  updateRoleAttributes(
    @Param('roleId') roleId: string,
    @Body() body: { attributes?: Record<string, Record<string, any>> },
    @GetUser() actor: UserEntity
  ) {
    return this.effectivePermissionService.updateRoleAttributes(
      roleId,
      body?.attributes || {},
      actor
    );
  }

  @Post()
  create(
    @Body()
    createPermissionDto: CreatePermissionDto
  ): Promise<Permission> {
    return this.permissionsService.create(createPermissionDto);
  }

  @Get()
  @ApiQuery({
    type: PermissionFilterDto
  })
  findAll(
    @Query()
    permissionFilterDto: PermissionFilterDto
  ): Promise<Pagination<Permission>> {
    return this.permissionsService.findAll(permissionFilterDto);
  }

  @Get(':id')
  findOne(
    @Param('id')
    id: string
  ): Promise<Permission> {
    return this.permissionsService.findOne(id);
  }

  @Put(':id')
  update(
    @Param('id')
    id: string,
    @Body()
    updatePermissionDto: UpdatePermissionDto
  ): Promise<Permission> {
    return this.permissionsService.update(id, updatePermissionDto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id')
    id: string
  ): Promise<void> {
    return this.permissionsService.remove(id);
  }

  @Post('/sync')
  @HttpCode(HttpStatus.NO_CONTENT)
  syncPermission(): Promise<void> {
    return this.permissionsService.syncPermission();
  }
}
