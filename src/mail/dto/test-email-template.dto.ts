import { IsEmail, IsNotEmpty, IsObject, IsOptional, IsUUID } from 'class-validator';

export class TestEmailTemplateDto {
  @IsNotEmpty()
  @IsUUID()
  templateId: string;

  @IsNotEmpty()
  @IsEmail()
  to: string;

  @IsOptional()
  @IsObject()
  context?: Record<string, any>;
}
