import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Post,
  Put,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { SettingsService } from './settings.service';
import { UpdateSettingDto } from './dto/update-setting.dto';
import { RolesGuard } from '../common/guards/roles.guard';
import { Permissions } from '../common/decorators/permissions.decorator';
import { MAX_UPLOAD_BYTES } from '../storage/image-fit';

@ApiTags('settings')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('settings')
export class SettingsController {
  constructor(private service: SettingsService) {}

  @Get()
  findAll() {
    return this.service.findAll();
  }

  @Permissions('settings.manage')
  @Put()
  upsert(@Body() dto: UpdateSettingDto) {
    return this.service.upsert(dto);
  }

  /** The shop's GCash / Maya QR that kiosk customers scan to pay. Form field: "file". */
  @Permissions('settings.manage')
  @Post('payment-qr')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  uploadPaymentQr(@UploadedFile() file?: Express.Multer.File) {
    if (!file?.buffer?.length) throw new BadRequestException('Choose an image file to upload');
    return this.service.setPaymentQr(file.buffer);
  }

  @Permissions('settings.manage')
  @Delete('payment-qr')
  removePaymentQr() {
    return this.service.removePaymentQr();
  }
}
