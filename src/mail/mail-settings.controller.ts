import { Controller, Get, Put, Post, Body, Param, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import JwtTwoFactorGuard from 'src/common/guard/jwt-two-factor.guard';
import { PermissionGuard } from 'src/common/guard/permission.guard';
import { GetUser } from 'src/common/decorators/get-user.decorator';
import { UserEntity } from 'src/auth/entity/user.entity';
import { MailSettingsService } from './mail-settings.service';
import { UpdateMailSettingsDto } from './dto/update-mail-settings.dto';
import { EmailTemplateAssignmentService } from './email-template-assignment.service';
import { UpdateTemplateAssignmentDto } from './dto/update-template-assignment.dto';
import { TestEmailTemplateDto } from './dto/test-email-template.dto';
import { MailService } from './mail.service';

@ApiTags('mail-settings')
@Controller('mail-settings')
@UseGuards(JwtTwoFactorGuard, PermissionGuard)
export class MailSettingsController {
  constructor(
    private readonly mailSettingsService: MailSettingsService,
    private readonly assignmentService: EmailTemplateAssignmentService,
    private readonly mailService: MailService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Get mail settings' })
  @ApiResponse({ status: 200, description: 'Mail settings retrieved successfully' })
  async getSettings() {
    return this.mailSettingsService.getSettings();
  }

  @Put()
  @ApiOperation({ summary: 'Update mail settings (requires permission)' })
  @ApiResponse({ status: 200, description: 'Mail settings updated successfully' })
  @ApiResponse({ status: 403, description: 'Forbidden - Insufficient permissions' })
  async updateSettings(
    @Body() updateDto: UpdateMailSettingsDto,
    @GetUser() user: UserEntity,
  ) {
    return this.mailSettingsService.updateSettings(updateDto, user);
  }

  @Get('template-assignments')
  @ApiOperation({ summary: 'Get all system email event template assignments' })
  async getTemplateAssignments() {
    return this.assignmentService.findAll();
  }

  @Put('template-assignments/:eventKey')
  @ApiOperation({ summary: 'Assign an email template to a system event' })
  async updateTemplateAssignment(
    @Param('eventKey') eventKey: string,
    @Body() dto: UpdateTemplateAssignmentDto,
    @GetUser() user: UserEntity,
  ) {
    return this.assignmentService.updateAssignment(eventKey, dto, user);
  }

  @Post('test-template')
  @ApiOperation({ summary: 'Send a test email using a specific template' })
  async testTemplate(@Body() dto: TestEmailTemplateDto) {
    return this.mailService.sendTestEmail(dto.templateId, dto.to, dto.context);
  }
}
