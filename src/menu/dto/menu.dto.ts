import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { StockTracking } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class CreateCategoryDto {
  @IsString()
  @MinLength(1)
  name: string;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

export class UpdateCategoryDto extends PartialType(CreateCategoryDto) {}

export class CreateMenuItemDto {
  @ApiProperty({ example: 'Latte' })
  @IsString()
  @MinLength(1)
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsString()
  categoryId: string;

  @ApiProperty({ description: 'Base price (smallest size)' })
  @IsNumber()
  @Min(0)
  basePrice: number;

  @ApiPropertyOptional({ enum: StockTracking })
  @IsOptional()
  @IsEnum(StockTracking)
  stockTracking?: StockTracking;

  @ApiPropertyOptional({ description: 'Required when stockTracking = DIRECT' })
  @IsOptional()
  @IsString()
  directStockItemId?: string | null;

  @ApiPropertyOptional({ description: 'false = grab & go, skips the barista queue' })
  @IsOptional()
  @IsBoolean()
  needsBar?: boolean;

  @IsOptional()
  @IsBoolean()
  isAvailable?: boolean;

  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  modifierGroupIds?: string[];
}

export class UpdateMenuItemDto extends PartialType(CreateMenuItemDto) {
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class RecipeLineDto {
  @IsString()
  stockItemId: string;

  @IsNumber()
  @Min(0.001)
  quantity: number;
}

export class SetRecipeDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RecipeLineDto)
  lines: RecipeLineDto[];
}
