import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { StockCategory } from '@prisma/client';
import { IsBoolean, IsDateString, IsEnum, IsNumber, IsOptional, IsString, Min, MinLength } from 'class-validator';

export class CreateStockItemDto {
  @ApiProperty({ example: 'Espresso beans' })
  @IsString()
  @MinLength(1)
  name: string;

  @ApiProperty({ enum: StockCategory })
  @IsEnum(StockCategory)
  category: StockCategory;

  @ApiProperty({ example: 'g', description: 'Usage unit: g, ml, pc' })
  @IsString()
  @MinLength(1)
  unit: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  reorderLevel?: number;

  @ApiPropertyOptional({ description: 'Starting cost per usage unit' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  avgCost?: number;

  @ApiPropertyOptional({ description: 'Opening quantity, posted as an adjustment' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  openingQty?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  countDaily?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expiresAt?: string | null;
}

export class UpdateStockItemDto extends PartialType(CreateStockItemDto) {
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ReceiveStockDto {
  @IsString()
  stockItemId: string;

  @ApiProperty({ description: 'Quantity in usage unit (e.g. 1000 g)' })
  @IsNumber()
  @Min(0.001)
  quantity: number;

  @ApiProperty({ description: 'Total cost of this delivery' })
  @IsNumber()
  @Min(0)
  totalCost: number;

  @IsOptional()
  @IsString()
  supplier?: string;

  @IsOptional()
  @IsString()
  remarks?: string;

  @IsOptional()
  @IsDateString()
  expiresAt?: string;
}

export class WasteStockDto {
  @IsString()
  stockItemId: string;

  @IsNumber()
  @Min(0.001)
  quantity: number;

  @ApiProperty({ example: 'Expired' })
  @IsString()
  @MinLength(1)
  reason: string;
}

export class AdjustStockDto {
  @IsString()
  stockItemId: string;

  @ApiProperty({ description: 'Signed quantity: positive adds, negative removes' })
  @IsNumber()
  quantity: number;

  @IsString()
  @MinLength(1)
  remarks: string;
}
