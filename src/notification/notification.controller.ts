import { Public } from 'src/common/decorators/public.decorator';
import { SavePushSubscriptionDto } from './dto/push-subscription.dto';
import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
  Request,
  UseGuards,
  ForbiddenException,
} from '@nestjs/common';
import { NotificationService } from './notification.service';
import { CreateNotificationDto } from './dto/create-notification.dto';
import { NotificationType } from './enums/notification-type.enum';
import JwtTwoFactorGuard from 'src/common/guard/jwt-two-factor.guard';

@Controller('notification')
@UseGuards(JwtTwoFactorGuard)
export class NotificationController {
  constructor(private readonly notificationService: NotificationService) {}

  private assertOwnerOrAdmin(req: any, targetUserId: string): void {
    const currentUser = req?.user;
    if (!currentUser) {
      throw new ForbiddenException('Authentication required');
    }
    const roleName = String(currentUser?.role?.name || '').toLowerCase();
    const isAdmin = roleName === 'superuser' || roleName === 'administrator';
    if (!isAdmin && currentUser.id !== targetUserId) {
      throw new ForbiddenException('Cannot access another user notifications');
    }
  }

  private assertAdmin(req: any): void {
    const roleName = String(req?.user?.role?.name || '').toLowerCase();
    if (roleName !== 'superuser' && roleName !== 'administrator') {
      throw new ForbiddenException('Admin access required');
    }
  }

  // Create notification (to all or selected users)
  @Post()
  create(@Body() createNotificationDto: CreateNotificationDto) {
    return this.notificationService.create(createNotificationDto);
  }

  // Get statistics on read notifications eligible for cleanup (e.g. older than 15 days)
  @Get('cleanup/stats')
  getCleanupStats(@Query('days') days?: number) {
    const retentionDays = days ? Number(days) : 15;
    return this.notificationService.getCleanupStats(retentionDays);
  }

  // Trigger cleanup of read notifications older than X days (default 15 days)
  @Post('cleanup')
  cleanupOldNotifications(
    @Query('days') days?: number,
    @Request() req?: any,
  ) {
    const retentionDays = days ? Number(days) : 15;
    const performedBy = req?.user?.id || 'MANUAL_TRIGGER';
    const performedByName = req?.user?.name || req?.user?.email || 'Admin User';
    return this.notificationService.cleanupReadNotifications(
      retentionDays,
      performedBy,
      performedByName,
    );
  }

  // Get notifications for a user with optional type filter
  @Get('user/:userId')
  getUserNotifications(
    @Param('userId') userId: string,
    @Query('type') type?: NotificationType,
    @Request() req?: any,
  ) {
    this.assertOwnerOrAdmin(req, userId);
    return this.notificationService.getUserNotifications(userId, type);
  }

  // Mark notification as read for a user
  @Patch('read/:userId/:notificationId')
  markAsRead(
    @Param('userId') userId: string,
    @Param('notificationId') notificationId: string,
    @Request() req?: any,
  ) {
    this.assertOwnerOrAdmin(req, userId);
    return this.notificationService.markAsRead(userId, notificationId);
  }

  // Mark all notifications of a specific type as read for a user
  @Patch('read-all/:userId/:type')
  markAllAsReadByType(
    @Param('userId') userId: string,
    @Param('type') type: NotificationType,
    @Request() req?: any,
  ) {
    this.assertOwnerOrAdmin(req, userId);
    return this.notificationService.markAllAsReadByType(userId, type);
  }

  // Mark notification as unread for a user
  @Patch('unread/:userId/:notificationId')
  markAsUnread(
    @Param('userId') userId: string,
    @Param('notificationId') notificationId: string,
    @Request() req?: any,
  ) {
    this.assertOwnerOrAdmin(req, userId);
    return this.notificationService.markAsUnread(userId, notificationId);
  }

  // Archive notification for a user
  @Patch('archive/:userId/:notificationId')
  archive(
    @Param('userId') userId: string,
    @Param('notificationId') notificationId: string,
    @Request() req?: any,
  ) {
    this.assertOwnerOrAdmin(req, userId);
    return this.notificationService.archive(userId, notificationId);
  }

  // Delete notification for a user
  @Delete('user/:userId/:notificationId')
  remove(
    @Param('userId') userId: string,
    @Param('notificationId') notificationId: string,
    @Request() req?: any,
  ) {
    this.assertOwnerOrAdmin(req, userId);
    return this.notificationService.remove(userId, notificationId);
  }

  // Get public VAPID key to initialize browser PushManager subscription
  @Public()
  @Get('push/public-key')
  getVapidPublicKey() {
    return this.notificationService.getVapidPublicKey();
  }

  // Subscribe browser to background OS push notifications (authenticated user only)
  @Post('push/subscribe')
  savePushSubscription(
    @Body() body: SavePushSubscriptionDto & { userId?: string },
    @Request() req?: any,
  ) {
    const userId = req?.user?.id;
    return this.notificationService.savePushSubscription(userId, body);
  }

  // Unsubscribe browser from push notifications (authenticated user only)
  @Post('push/unsubscribe')
  removePushSubscription(@Body() body: { endpoint: string }) {
    return this.notificationService.removePushSubscription(body.endpoint);
  }

  // Send a test push notification to verify OS delivery (authenticated user only)
  @Post('push/test')
  testPushNotification(
    @Body() _body: { userId?: string },
    @Request() req?: any,
  ) {
    const userId = req?.user?.id;
    return this.notificationService.testPushNotification(userId);
  }

  // Get all users and devices that have enabled background push notifications (admin only)
  @Get('push/subscribers')
  getPushSubscribers(@Request() req?: any) {
    this.assertAdmin(req);
    return this.notificationService.getPushSubscribers();
  }

  // Get all users with their registered push devices for notification targeting (admin only)
  @Get('push/users-for-target')
  getUsersForNotificationTarget(@Request() req?: any) {
    this.assertAdmin(req);
    return this.notificationService.getUsersForNotificationTarget();
  }

  // Send a custom test notification (admin only)
  @Post('test-custom')
  sendCustomTestNotification(
    @Body()
    body: {
      userId: string;
      message: string;
      title?: string;
      link?: string;
      type?: NotificationType;
      sendPush?: boolean;
      sendInApp?: boolean;
      deviceId?: string;
    },
    @Request() req?: any,
  ) {
    this.assertAdmin(req);
    return this.notificationService.sendCustomTestNotification(body);
  }
}
