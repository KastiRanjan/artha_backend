import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { MCP_SCOPES, MCP_SUPPORTED_GRANT_TYPES } from '../mcp.constants';

export class CreateMcpApiKeyDto {
  @IsString()
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsIn(MCP_SCOPES, { each: true })
  scopes: string[];

  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

export class UpdateMcpApiKeyDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsArray()
  @IsIn(MCP_SCOPES, { each: true })
  scopes?: string[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsDateString()
  expiresAt?: string | null;
}

export class CreateMcpOAuthClientDto {
  @IsString()
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsArray()
  @IsString({ each: true })
  redirectUris: string[];

  @IsArray()
  @ArrayNotEmpty()
  @IsIn(MCP_SCOPES, { each: true })
  allowedScopes: string[];

  @IsOptional()
  @IsArray()
  @IsIn(MCP_SUPPORTED_GRANT_TYPES, { each: true })
  grantTypes?: string[];
}

export class UpdateMcpOAuthClientDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  redirectUris?: string[];

  @IsOptional()
  @IsArray()
  @IsIn(MCP_SCOPES, { each: true })
  allowedScopes?: string[];

  @IsOptional()
  @IsArray()
  @IsIn(MCP_SUPPORTED_GRANT_TYPES, { each: true })
  grantTypes?: string[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
