import { Injectable, InternalServerErrorException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'crypto';
import { fitImage, ImagePreset, MENU_PHOTO } from './image-fit';

/** Saves images in a public Supabase Storage bucket and returns their public URLs. */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly client: SupabaseClient | null;
  private readonly bucket: string;

  constructor(config: ConfigService) {
    const url = config.get<string>('supabase.url');
    const key = config.get<string>('supabase.serviceRoleKey');
    this.bucket = config.get<string>('supabase.bucket') || 'image-bucket';
    this.client = url && key ? createClient(url, key, { auth: { persistSession: false } }) : null;
    if (!this.client) this.logger.warn('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set: image uploads are disabled');
  }

  private get storage() {
    if (!this.client) throw new ServiceUnavailableException('Image storage is not configured on the server');
    return this.client.storage.from(this.bucket);
  }

  /** Validates the image, converts it to a resized WebP (see preset), uploads it to `folder`, returns its public URL. */
  async uploadImage(
    folder: string,
    file: Buffer,
    preset: ImagePreset = MENU_PHOTO,
  ): Promise<{ url: string; resized: boolean; bytes: number }> {
    const image = await fitImage(file, preset);
    const path = `${folder}/${Date.now()}-${randomUUID().slice(0, 8)}.${image.ext}`;
    const { error } = await this.storage.upload(path, image.buffer, {
      contentType: image.contentType,
      cacheControl: '31536000', // file names are unique, so they can be cached for good
      upsert: false,
    });
    if (error) {
      this.logger.error(`Upload to ${this.bucket}/${path} failed: ${error.message}`);
      throw new InternalServerErrorException(`Could not save the image: ${error.message}`);
    }
    const { data } = this.storage.getPublicUrl(path);
    return { url: data.publicUrl, resized: image.resized, bytes: image.buffer.length };
  }

  /** Deletes a file previously returned by uploadImage. Failures are logged, never thrown. */
  async removeByUrl(url: string | null | undefined) {
    if (!url || !this.client) return;
    const marker = `/storage/v1/object/public/${this.bucket}/`;
    const at = url.indexOf(marker);
    if (at < 0) return; // not one of ours
    const path = decodeURIComponent(url.slice(at + marker.length).split('?')[0]);
    const { error } = await this.storage.remove([path]);
    if (error) this.logger.warn(`Could not delete ${path}: ${error.message}`);
  }
}
