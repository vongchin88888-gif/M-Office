import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { StoragePresignResult } from '@moffice/types';
import type { ApiEnv } from '@moffice/validation';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface StorageHealthReport {
  status: 'up' | 'down';
  driver: 's3' | 'local-private';
  detail?: string;
}

@Injectable()
export class PrivateStorageService {
  private readonly logger = new Logger(PrivateStorageService.name);
  private readonly driver: 's3' | 'local-private';
  private readonly bucket: string;
  private readonly localRoot: string;
  private readonly signingSecret: string;
  private readonly s3Client?: S3Client;

  constructor(@Inject(ConfigService) configService: ConfigService<ApiEnv, true>) {
    this.driver = configService.get('STORAGE_DRIVER', { infer: true });
    this.bucket = configService.get('S3_BUCKET', { infer: true });
    this.localRoot = path.resolve(
      process.cwd(),
      configService.get('LOCAL_STORAGE_ROOT', { infer: true }),
    );
    this.signingSecret = configService.get('STORAGE_SIGNING_SECRET', { infer: true });

    if (this.driver === 's3') {
      this.s3Client = new S3Client({
        endpoint: configService.get('S3_ENDPOINT', { infer: true }),
        region: configService.get('S3_REGION', { infer: true }),
        forcePathStyle: configService.get('S3_FORCE_PATH_STYLE', { infer: true }),
        credentials: {
          accessKeyId: configService.get('S3_ACCESS_KEY', { infer: true }),
          secretAccessKey: configService.get('S3_SECRET_KEY', { infer: true }),
        },
      });
    }
  }

  getDriver(): 's3' | 'local-private' {
    return this.driver;
  }

  getBucket(): string {
    return this.bucket;
  }

  buildSafeObjectKey(moduleCode: string, originalName: string): string {
    const ext = path
      .extname(originalName)
      .replace(/[^a-zA-Z0-9.]/g, '')
      .toLowerCase();
    const id = crypto.randomUUID();
    const dateSegment = new Date().toISOString().slice(0, 10);
    return `${moduleCode.toLowerCase()}/${dateSegment}/${id}${ext}`;
  }

  async createPresignedUpload(
    objectKey: string,
    mimeType: string,
    ttlSeconds = 300,
  ): Promise<StoragePresignResult> {
    const boundedTtl = Math.min(Math.max(ttlSeconds, 30), 300);
    const expiresAtUtc = new Date(Date.now() + boundedTtl * 1000).toISOString();

    if (this.driver === 's3' && this.s3Client) {
      const command = new PutObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
        ContentType: mimeType,
      });
      const url = await getSignedUrl(this.s3Client, command, { expiresIn: boundedTtl });
      return { objectKey, driver: 's3', expiresAtUtc, method: 'PUT', url };
    }

    const token = this.signLocalToken('PUT', objectKey, expiresAtUtc);
    return {
      objectKey,
      driver: 'local-private',
      expiresAtUtc,
      method: 'PUT',
      url: `/api/v1/storage/local-object?key=${encodeURIComponent(objectKey)}&expires=${encodeURIComponent(expiresAtUtc)}&sig=${token}`,
    };
  }

  async createPresignedDownload(
    objectKey: string,
    ttlSeconds = 300,
  ): Promise<StoragePresignResult> {
    const boundedTtl = Math.min(Math.max(ttlSeconds, 30), 300);
    const expiresAtUtc = new Date(Date.now() + boundedTtl * 1000).toISOString();

    if (this.driver === 's3' && this.s3Client) {
      const command = new GetObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
      });
      const url = await getSignedUrl(this.s3Client, command, { expiresIn: boundedTtl });
      return { objectKey, driver: 's3', expiresAtUtc, method: 'GET', url };
    }

    const token = this.signLocalToken('GET', objectKey, expiresAtUtc);
    return {
      objectKey,
      driver: 'local-private',
      expiresAtUtc,
      method: 'GET',
      url: `/api/v1/storage/local-object?key=${encodeURIComponent(objectKey)}&expires=${encodeURIComponent(expiresAtUtc)}&sig=${token}`,
    };
  }

  verifyLocalToken(
    method: 'GET' | 'PUT',
    objectKey: string,
    expiresAtUtc: string,
    sig: string,
  ): boolean {
    if (Date.now() > Date.parse(expiresAtUtc)) {
      return false;
    }
    const expected = this.signLocalToken(method, objectKey, expiresAtUtc);
    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(sig, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  async writeLocalObject(objectKey: string, content: Buffer): Promise<string> {
    const safePath = this.resolveLocalSafePath(objectKey);
    await fs.mkdir(path.dirname(safePath), { recursive: true });
    await fs.writeFile(safePath, content);
    return crypto.createHash('sha256').update(content).digest('hex');
  }

  async writeBufferObject(objectKey: string, mimeType: string, content: Buffer): Promise<string> {
    if (this.driver === 's3' && this.s3Client) {
      await this.s3Client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
          Body: content,
          ContentType: mimeType,
        }),
      );
      return crypto.createHash('sha256').update(content).digest('hex');
    }
    return this.writeLocalObject(objectKey, content);
  }

  async readLocalObject(objectKey: string): Promise<Buffer> {
    const safePath = this.resolveLocalSafePath(objectKey);
    return fs.readFile(safePath);
  }

  async readObjectBuffer(objectKey: string): Promise<Buffer> {
    if (this.driver === 's3' && this.s3Client) {
      const command = new GetObjectCommand({ Bucket: this.bucket, Key: objectKey });
      const res = await this.s3Client.send(command);
      if (!res.Body) {
        throw new Error('Empty S3 object stream');
      }
      const chunks: Buffer[] = [];
      for await (const chunk of res.Body as AsyncIterable<Uint8Array | string>) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    }
    return this.readLocalObject(objectKey);
  }

  async checkHealth(): Promise<StorageHealthReport> {
    try {
      if (this.driver === 's3' && this.s3Client) {
        await this.s3Client.send(new HeadBucketCommand({ Bucket: this.bucket }));
        return { status: 'up', driver: 's3', detail: `Bucket ${this.bucket} reachable` };
      }

      await fs.mkdir(this.localRoot, { recursive: true });
      await fs.access(this.localRoot);
      return {
        status: 'up',
        driver: 'local-private',
        detail: 'Private local dev storage directory writable',
      };
    } catch (error) {
      this.logger.warn({ err: error }, 'Private storage health check failed');
      return {
        status: 'down',
        driver: this.driver,
        detail: error instanceof Error ? error.message : 'Storage unreachable',
      };
    }
  }

  private signLocalToken(method: 'GET' | 'PUT', objectKey: string, expiresAtUtc: string): string {
    return crypto
      .createHmac('sha256', this.signingSecret)
      .update(`${method}:${objectKey}:${expiresAtUtc}`)
      .digest('hex');
  }

  private resolveLocalSafePath(objectKey: string): string {
    const normalized = path.normalize(objectKey).replace(/^(\.\.(\/|\\|$))+/, '');
    const target = path.resolve(this.localRoot, normalized);
    if (!target.startsWith(this.localRoot)) {
      throw new Error('Invalid storage object key traversal attempt');
    }
    return target;
  }
}
