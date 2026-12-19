import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { ModifierRuleType, SelectionType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class CreateModifierGroupDto {
  @ApiProperty({ example: 'Size' })
  @IsString()
  @MinLength(1)
  name: string;

  @ApiPropertyOptional({ enum: SelectionType })
  @IsOptional()
  @IsEnum(SelectionType)
  selection?: SelectionType;

  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

export class UpdateModifierGroupDto extends PartialType(CreateModifierGroupDto) {}

export class CreateModifierDto {
  @IsString()
  groupId: string;

  @ApiProperty({ example: '16oz' })
  @IsString()
  @MinLength(1)
  name: string;

  @ApiPropertyOptional({ example: 30 })
  @IsOptional()
  @IsNumber()
  priceDelta?: number;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

export class UpdateModifierDto extends PartialType(CreateModifierDto) {
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ModifierRuleDto {
  @ApiProperty({ enum: ModifierRuleType })
  @IsEnum(ModifierRuleType)
  type: ModifierRuleType;

  @ApiProperty({ description: 'DELTA: item to add/remove. SWAP: item to swap TO.' })
  @IsString()
  stockItemId: string;

  @ApiPropertyOptional({ description: 'DELTA only. Signed quantity per serving.' })
  @IsOptional()
  @IsNumber()
  quantity?: number;

  @ApiPropertyOptional({ description: 'DELTA only. Apply only if the recipe already uses the item.' })
  @IsOptional()
  @IsBoolean()
  onlyIfUsed?: boolean;

  @ApiPropertyOptional({ description: 'SWAP only. Recipe item being replaced.' })
  @IsOptional()
  @IsString()
  swapFromItemId?: string;
}

export class SetModifierRulesDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ModifierRuleDto)
  rules: ModifierRuleDto[];
}
