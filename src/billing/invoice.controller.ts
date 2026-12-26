import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import JwtTwoFactorGuard from 'src/common/guard/jwt-two-factor.guard';
import { PermissionGuard } from 'src/common/guard/permission.guard';
import { GetUser } from 'src/common/decorators/get-user.decorator';
import { UserEntity } from 'src/auth/entity/user.entity';
import { InvoiceService } from './invoice.service';
import {
  CreateInvoiceDto,
  RecordPaymentDto,
  UpdateInvoiceStatusDto,
} from './dto/invoice.dto';

@ApiTags('billing-invoices')
@ApiBearerAuth()
@UseGuards(JwtTwoFactorGuard, PermissionGuard)
@Controller('billing/invoices')
export class InvoiceController {
  constructor(private readonly invoiceService: InvoiceService) {}

  @Get('summary')
  getSummary() {
    return this.invoiceService.getSummary();
  }

  @Get()
  findAll(
    @Query('status') status?: string,
    @Query('customerId') customerId?: string,
  ) {
    return this.invoiceService.findAll({ status, customerId });
  }

  @Post()
  create(@Body() dto: CreateInvoiceDto, @GetUser() user: UserEntity) {
    return this.invoiceService.create(dto, user?.id);
  }

  @Post(':id/payments')
  recordPayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RecordPaymentDto,
    @GetUser() user: UserEntity,
  ) {
    return this.invoiceService.recordPayment(id, dto, user?.id);
  }

  @Patch(':id/status')
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateInvoiceStatusDto,
    @GetUser() user?: UserEntity
  ) {
    return this.invoiceService.updateStatus(id, dto, user);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.invoiceService.remove(id);
  }
}
