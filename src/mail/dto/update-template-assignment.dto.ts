import { IsBoolean, IsOptional, IsUUID } from 'class-validator';

export class UpdateTemplateAssignmentDto {
  @IsOptional()
  @IsUUID()
  templateId?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
