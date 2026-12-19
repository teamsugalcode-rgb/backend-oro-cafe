import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BarStatus, DiscountType, OrderType, PaymentMethod } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class OrderItemDto {
  @IsString()
  menuItemId: string;

  @IsInt()
  @Min(1)
  @Max(99)
  quantity: number;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  modifierIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(200)
  notes?: string;
}

export class CreateOrderDto {
  @ApiProperty({ enum: OrderType })
  @IsEnum(OrderType)
  type: OrderType;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  tableNo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  customerName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => OrderItemDto)
  items: OrderItemDto[];
}

export class UpdateOrderDto {
  @IsOptional()
  @IsEnum(OrderType)
  type?: OrderType;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  tableNo?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  customerName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => OrderItemDto)
  items?: OrderItemDto[];
}

export class DiscountDto {
  @ApiProperty({ enum: DiscountType })
  @IsEnum(DiscountType)
  discountType: DiscountType;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  promoPercent?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  promoAmount?: number;
}

export class PayOrderDto {
  @ApiProperty({ enum: PaymentMethod })
  @IsEnum(PaymentMethod)
  method: PaymentMethod;

  @ApiPropertyOptional({ description: 'Cash handed over. Defaults to the amount due.' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  tendered?: number;

  @ApiPropertyOptional({ description: 'Card approval / e-wallet reference no.' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  reference?: string;
}

export class BarStatusDto {
  @ApiProperty({ enum: ['NEW', 'IN_PROGRESS', 'READY', 'SERVED'] })
  @IsIn(['NEW', 'IN_PROGRESS', 'READY', 'SERVED'])
  status: BarStatus;
}

export class VoidOrderDto {
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  reason: string;
}

export class PublicOrderDto extends CreateOrderDto {
  @ApiProperty({ enum: ['KIOSK', 'QR'] })
  @IsIn(['KIOSK', 'QR'])
  source: 'KIOSK' | 'QR';

  /** QR orders: the token from the table's QR code. The table number comes from it, never from tableNo. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  tableToken?: string;
}

/** A line ordered online: smaller limits than the counter. */
export class OnlineOrderItemDto {
  @IsString()
  @MaxLength(64)
  menuItemId: string;

  @IsInt()
  @Min(1)
  @Max(20)
  quantity: number;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  modifierIds?: string[];
}

/** Philippine mobile number: 09XXXXXXXXX, +639XXXXXXXXX or 639XXXXXXXXX (spaces and dashes allowed). */
export const PH_MOBILE = /^(\+?63|0)9\d{9}$/;

/** Ordering from home: pick up or delivery, paid by scan to pay before the bar makes it. */
export class OnlineOrderDto {
  @ApiProperty({ enum: ['PICKUP', 'DELIVERY'] })
  @IsIn(['PICKUP', 'DELIVERY'])
  type: 'PICKUP' | 'DELIVERY';

  @IsString()
  @MinLength(2)
  @MaxLength(60)
  customerName: string;

  @ApiProperty({ example: '09171234567' })
  @IsString()
  @MaxLength(20)
  customerPhone: string;

  @ApiPropertyOptional({ description: 'Required for delivery: street, barangay, landmark.' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  deliveryAddress?: string;

  @ApiPropertyOptional({ description: 'Note for the shop or rider.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  notes?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => OnlineOrderItemDto)
  items: OnlineOrderItemDto[];

  /** Spam trap: a hidden field people never fill in. */
  @ApiPropertyOptional({ description: 'Leave empty.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  website?: string;
}
