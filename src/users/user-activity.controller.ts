import { Controller, Post, Body, UseGuards, Get, ForbiddenException } from '@nestjs/common';
import JwtTwoFactorGuard from 'src/common/guard/jwt-two-factor.guard';
import { UserHistoryService } from './services/user-history.service';
import { HistoryActionType } from './entities/user.history.entity';
import { UsersService } from './users.service';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { GetUser } from 'src/common/decorators/get-user.decorator';
import { UserEntity } from 'src/auth/entity/user.entity';
import { Logger } from '@nestjs/common';

@ApiTags('activity')
@Controller('users/activity')
@ApiBearerAuth()
@UseGuards(JwtTwoFactorGuard)
export class UserActivityController {
  constructor(
    private readonly userHistoryService: UserHistoryService,
    private readonly usersService: UsersService,
  ) {}

  @Get('test')
  testActivityEndpoint() {
    Logger.log('Test activity endpoint called');
    return { success: true, message: 'Activity test endpoint is working' };
  }

  @Post('track')
  async trackUserActivity(
    @GetUser() currentUser: UserEntity,
    @Body() activityData: { userId?: string; timestamp?: string },
  ) {
    const roleName = String(currentUser?.role?.name || '').toLowerCase();
    const isPrivileged = roleName === 'superuser' || roleName === 'administrator';
    const targetUserId = isPrivileged && activityData?.userId ? activityData.userId : currentUser.id;
    
    try {
      let timestamp: Date;
      try {
        timestamp = activityData?.timestamp ? new Date(activityData.timestamp) : new Date();
        if (isNaN(timestamp.getTime())) {
          timestamp = new Date();
        }
      } catch {
        timestamp = new Date();
      }

      const result = await this.usersService.updateLastActive(targetUserId, timestamp);
      
      if (!result.success) {
        return { 
          success: false,
          message: result.message || 'Failed to track activity, but continuing session'
        };
      }
      
      return { 
        success: true, 
        message: 'User activity tracked successfully',
        timestamp: timestamp.toISOString()
      };
    } catch (error) {
      Logger.error(`Failed to track user activity: ${error.message}`, error.stack);
      return { 
        success: false, 
        message: 'Activity tracking encountered an error, but continuing session'
      };
    }
  }

  @Post('track-authenticated')
  async trackActivity(
    @GetUser() currentUser: UserEntity,
    @Body() body: { userId?: string; timestamp?: string },
  ) {
    const targetUserId = body?.userId || currentUser.id;
    const roleName = String(currentUser?.role?.name || '').toLowerCase();
    const isPrivileged = roleName === 'superuser' || roleName === 'administrator';

    if (targetUserId !== currentUser.id && !isPrivileged) {
      throw new ForbiddenException("Unauthorized to track other users' activity");
    }
    const ts = body?.timestamp || new Date().toISOString();
    await this.usersService.updateLastActive(targetUserId, new Date(ts));
    
    try {
      const user = await this.usersService.findOne(targetUserId);
      
      await this.userHistoryService.createHistoryRecord(
        user,
        currentUser,
        HistoryActionType.OTHER,
        'lastActiveAt',
        null,
        ts,
        'User activity detected'
      );
    } catch (error) {
      Logger.warn(`Failed to record user activity history: ${error?.message || error}`);
    }

    return { success: true, timestamp: ts };
  }
}