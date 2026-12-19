import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import { MAX_UPLOAD_BYTES } from '../storage/image-fit';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { Public } from '../common/decorators/public.decorator';
import { PublicService } from './public.service';
import { OnlineOrderDto, PublicOrderDto } from '../orders/dto/order.dto';
import { KIOSK_KEY_HEADER } from '../customer-access/customer-access.service';

/** Unauthenticated endpoints for customer screens: kiosk, QR table ordering, TV board. */
@ApiTags('public')
@Public()
@Controller('public')
export class PublicController {
  constructor(private service: PublicService) {}

  @Get('shop')
  shop() {
    return this.service.shop();
  }

  @Get('menu')
  menu() {
    return this.service.menuForCustomers();
  }

  /** Table QR page: which table a QR token belongs to. 404 when the code is unknown or was replaced. */
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Get('tables/:token')
  table(@Param('token') token: string) {
    return this.service.table(token);
  }

  /** Kiosk start screen: is this tablet paired? Send the device key in the X-Kiosk-Key header. */
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Get('kiosk')
  kiosk(@Headers(KIOSK_KEY_HEADER) key?: string) {
    return this.service.kiosk(key);
  }

  /** KIOSK orders need the paired device's X-Kiosk-Key header; QR orders need the table's tableToken. */
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('orders')
  placeOrder(@Body() dto: PublicOrderDto, @Headers(KIOSK_KEY_HEADER) kioskKey?: string) {
    return this.service.placeOrder(dto, kioskKey);
  }

  /** Order from home: pick up or delivery, prepaid by scan to pay. 5 orders per 10 minutes per connection. */
  @Throttle({ default: { limit: 5, ttl: 600000 } })
  @Post('online-orders')
  placeOnlineOrder(@Body() dto: OnlineOrderDto) {
    return this.service.placeOnlineOrder(dto);
  }

  @Get('orders/:id')
  orderStatus(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.orderStatus(id);
  }

  /** Scan to pay: the customer's e-wallet payment screenshot. Form field: "file". Saved as a resized WebP. */
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('orders/:id/payment-proof')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  uploadPaymentProof(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Express.Multer.File) {
    if (!file?.buffer?.length) throw new BadRequestException('Choose your payment screenshot to upload');
    return this.service.uploadPaymentProof(id, file.buffer);
  }

  @SkipThrottle()
  @Get('board')
  board() {
    return this.service.board();
  }
}
