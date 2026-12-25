import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UploadedFiles,
  UseGuards,
  UseInterceptors
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import JwtTwoFactorGuard from 'src/common/guard/jwt-two-factor.guard';
import { multerOptionsHelper } from 'src/common/helper/multer-options.helper';
import { CreateApiKeyDto } from './dto/create-api-key.dto';
import { CreateBatchDto } from './dto/create-batch.dto';
import { UpdateApiKeyDto } from './dto/update-api-key.dto';
import { UpdateDocumentDto } from './dto/update-document.dto';
import { OcrService } from './services/ocr.service';

@ApiTags('ocr')
@ApiBearerAuth()
@UseGuards(JwtTwoFactorGuard)
@Controller('ocr')
export class OcrController {
  constructor(private readonly ocrService: OcrService) {}

  private assertAdmin(req: any): void {
    const roleName = String(req?.user?.role?.name || '').toLowerCase();
    if (
      roleName !== 'superuser' &&
      roleName !== 'administrator' &&
      roleName !== 'admin'
    ) {
      throw new ForbiddenException(
        'Only administrators can manage OCR Gemini API keys.'
      );
    }
  }

  // ==================== API KEYS ====================

  @Get('api-keys')
  listApiKeys(@Req() req: any) {
    this.assertAdmin(req);
    return this.ocrService.listApiKeys();
  }

  @Post('api-keys')
  createApiKey(@Body() dto: CreateApiKeyDto, @Req() req: any) {
    this.assertAdmin(req);
    return this.ocrService.createApiKey(dto, req.user?.id);
  }

  @Patch('api-keys/:id')
  updateApiKey(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateApiKeyDto,
    @Req() req: any
  ) {
    this.assertAdmin(req);
    return this.ocrService.updateApiKey(id, dto, req.user?.id);
  }

  @Delete('api-keys/:id')
  deleteApiKey(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    this.assertAdmin(req);
    return this.ocrService.deleteApiKey(id);
  }

  // ==================== BATCHES ====================

  @Get('batches')
  listBatches() {
    return this.ocrService.listBatches();
  }

  @Post('batches')
  createBatch(@Body() dto: CreateBatchDto, @Req() req: any) {
    return this.ocrService.createBatch(dto, req.user?.id);
  }

  @Get('batches/:id')
  getBatch(@Param('id', ParseUUIDPipe) id: string) {
    return this.ocrService.getBatchById(id);
  }

  @Delete('batches/:id')
  deleteBatch(@Param('id', ParseUUIDPipe) id: string) {
    return this.ocrService.deleteBatch(id);
  }

  @Post('batches/:id/retry-failed')
  retryFailedBatch(@Param('id', ParseUUIDPipe) id: string) {
    return this.ocrService.retryFailedInBatch(id);
  }

  // ==================== DOCUMENTS ====================

  @Post('batches/:id/documents')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FilesInterceptor(
      'files',
      100,
      multerOptionsHelper('public/document/ocr', 15 * 1024 * 1024, [
        'jpg',
        'jpeg',
        'png',
        'webp'
      ])
    )
  )
  uploadDocuments(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFiles() files: Express.Multer.File[],
    @Req() req: any
  ) {
    return this.ocrService.addDocumentsToBatch(id, files, req.user?.id);
  }

  @Patch('documents/:id')
  updateDocument(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDocumentDto,
    @Req() req: any
  ) {
    return this.ocrService.updateDocument(id, dto, req.user?.id);
  }

  @Post('documents/:id/retry')
  retryDocument(@Param('id', ParseUUIDPipe) id: string) {
    return this.ocrService.retryDocument(id);
  }

  @Delete('documents/:id')
  deleteDocument(@Param('id', ParseUUIDPipe) id: string) {
    return this.ocrService.deleteDocument(id);
  }
}
