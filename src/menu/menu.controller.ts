import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseEnumPipe,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { IMAGE_KINDS, ImageKind, MenuService } from './menu.service';
import { MAX_UPLOAD_BYTES } from '../storage/image-fit';
import { RolesGuard } from '../common/guards/roles.guard';
import { Permissions } from '../common/decorators/permissions.decorator';
import {
  CreateCategoryDto,
  CreateMenuItemDto,
  SetRecipeDto,
  UpdateCategoryDto,
  UpdateMenuItemDto,
} from './dto/menu.dto';

@ApiTags('menu')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('menu')
export class MenuController {
  constructor(private service: MenuService) {}

  // ----- Categories (read: any signed-in user, e.g. POS) -----
  @Get('categories')
  listCategories() {
    return this.service.listCategories();
  }

  @Permissions('menu.manage')
  @Post('categories')
  createCategory(@Body() dto: CreateCategoryDto) {
    return this.service.createCategory(dto);
  }

  @Permissions('menu.manage')
  @Patch('categories/:id')
  updateCategory(@Param('id') id: string, @Body() dto: UpdateCategoryDto) {
    return this.service.updateCategory(id, dto);
  }

  @Permissions('menu.manage')
  @Delete('categories/:id')
  removeCategory(@Param('id') id: string) {
    return this.service.removeCategory(id);
  }

  // ----- Items -----
  @Get('items')
  listItems(
    @Query('categoryId') categoryId?: string,
    @Query('search') search?: string,
    @Query('includeInactive') includeInactive?: string,
  ) {
    return this.service.listItems({ categoryId, search, includeInactive });
  }

  @Get('items/:id')
  getItem(@Param('id') id: string) {
    return this.service.getItem(id);
  }

  @Permissions('menu.manage')
  @Post('items')
  createItem(@Body() dto: CreateMenuItemDto) {
    return this.service.createItem(dto);
  }

  @Permissions('menu.manage')
  @Patch('items/:id')
  updateItem(@Param('id') id: string, @Body() dto: UpdateMenuItemDto) {
    return this.service.updateItem(id, dto);
  }

  @Permissions('menu.manage')
  @Put('items/:id/recipe')
  setRecipe(@Param('id') id: string, @Body() dto: SetRecipeDto) {
    return this.service.setRecipe(id, dto);
  }

  /** kind = "menu" (menu photo) or "recipe" (recipe photo). Form field: "file". Saved as an 800px WebP. */
  @Permissions('menu.manage')
  @Post('items/:id/image/:kind')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  uploadImage(
    @Param('id') id: string,
    @Param('kind', new ParseEnumPipe(IMAGE_KINDS)) kind: ImageKind,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file?.buffer?.length) throw new BadRequestException('Choose an image file to upload');
    return this.service.setImage(id, kind, file.buffer);
  }

  @Permissions('menu.manage')
  @Delete('items/:id/image/:kind')
  removeImage(@Param('id') id: string, @Param('kind', new ParseEnumPipe(IMAGE_KINDS)) kind: ImageKind) {
    return this.service.removeImage(id, kind);
  }

  @Permissions('menu.manage')
  @Delete('items/:id')
  removeItem(@Param('id') id: string) {
    return this.service.removeItem(id);
  }
}
