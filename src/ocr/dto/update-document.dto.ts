import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsObject,
  IsOptional,
  IsString
} from 'class-validator';
import { OcrDocStatus, OcrDocType } from '../entities/ocr-document.entity';

export class UpdateDocumentDto {
  @ApiPropertyOptional({ enum: OcrDocType })
  @IsOptional()
  @IsEnum(OcrDocType)
  docType?: OcrDocType;

  @ApiPropertyOptional({ enum: OcrDocStatus })
  @IsOptional()
  @IsEnum(OcrDocStatus)
  status?: OcrDocStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  verifiedJson?: Record<string, any>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  mathValid?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  confidenceNotes?: string;
}
