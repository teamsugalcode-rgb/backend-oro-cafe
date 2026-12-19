import { ApiProperty } from '@nestjs/swagger';
import { StockCountType } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsArray, IsEnum, IsNumber, IsOptional, IsString, Min, ValidateNested } from 'class-validator';

export class CreateStockCountDto {
  @ApiProperty({ enum: StockCountType, description: 'DAILY: items flagged for daily count. FULL: every item.' })
  @IsEnum(StockCountType)
  type: StockCountType;
}

export class StockCountLineDto {
  @IsString()
  stockItemId: string;

  @ApiProperty({ nullable: true, description: 'null clears the count' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  counted: number | null;
}

export class UpdateStockCountDto {
  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StockCountLineDto)
  lines?: StockCountLineDto[];
}
