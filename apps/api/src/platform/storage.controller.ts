import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  PayloadTooLargeException,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FileObjectDto, ModuleCode } from '@moffice/types';
import { confirmStorageUploadSchema, storagePresignUploadSchema } from '@moffice/validation';
import type { Request, Response } from 'express';
import type { RequestWithCorrelation } from '../common/middleware/correlation-id.middleware';
import {
  AllowAnyAuthenticated,
  CurrentUser,
  Public,
  RateLimit,
  SkipCsrf,
  type AuthContext,
} from './security/auth.decorators';
import { PrismaService } from './prisma/prisma.service';
import { PrivateStorageService } from './storage/private-storage.service';

@ApiTags('Storage')
@Controller('storage')
export class StorageController {
  constructor(
    @Inject(PrivateStorageService) private readonly storage: PrivateStorageService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  @Get('health')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Verify private storage provider readiness' })
  async health(@Req() req: RequestWithCorrelation) {
    const result = await this.storage.checkHealth();
    return {
      data: result,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Post('presign-upload')
  @AllowAnyAuthenticated()
  @RateLimit({ max: 60, windowSec: 60, bucket: 'upload' })
  @ApiOperation({ summary: 'Generate short-lived private upload descriptor' })
  async presignUpload(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithCorrelation,
  ) {
    const parsed = storagePresignUploadSchema.parse(body);
    const objectKey = this.storage.buildSafeObjectKey(parsed.moduleCode, parsed.fileName);
    const presign = await this.storage.createPresignedUpload(objectKey, parsed.mimeType, 300);

    const record = await this.prisma.fileObject.create({
      data: {
        bucket: this.storage.getBucket(),
        objectKey,
        originalName: parsed.fileName,
        mimeType: parsed.mimeType,
        sizeBytes: parsed.sizeBytes,
        moduleCode: parsed.moduleCode,
        uploadedById: auth.userId,
      },
    });

    return {
      data: {
        fileObjectId: record.id,
        ...presign,
      },
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Post(':id/confirm')
  @AllowAnyAuthenticated()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm completed private object upload and activate FileObject' })
  async confirmUpload(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithCorrelation,
  ) {
    const dto = confirmStorageUploadSchema.parse(body ?? {});
    const existing = await this.prisma.fileObject.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Uploaded file record not found.',
      });
    }
    const isAdmin = auth.roleCodes.includes('SUPER_ADMIN') || auth.roleCodes.includes('IT_ADMIN');
    if (existing.uploadedById && existing.uploadedById !== auth.userId && !isAdmin) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.ownScopeDenied',
        message: 'Cannot confirm upload owned by another user.',
      });
    }

    const updated = await this.prisma.fileObject.update({
      where: { id },
      data: {
        status: 'ACTIVE',
        ...(dto.sha256 && !existing.sha256 ? { sha256: dto.sha256 } : {}),
      },
    });

    const data: FileObjectDto = {
      id: updated.id,
      originalName: updated.originalName,
      mimeType: updated.mimeType,
      sizeBytes: updated.sizeBytes,
      moduleCode: updated.moduleCode as ModuleCode,
      status: updated.status,
      sha256: updated.sha256,
      createdAt: updated.createdAt.toISOString(),
    };

    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Get(':id/download')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Issue short-lived presigned private download URL' })
  async presignDownload(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithCorrelation,
  ) {
    const existing = await this.prisma.fileObject.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'File record not found.',
      });
    }
    const isAdmin = auth.roleCodes.includes('SUPER_ADMIN') || auth.roleCodes.includes('IT_ADMIN');
    if (existing.uploadedById && existing.uploadedById !== auth.userId && !isAdmin) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.ownScopeDenied',
        message: 'Cannot download private file owned by another user.',
      });
    }

    const presign = await this.storage.createPresignedDownload(existing.objectKey, 300);
    return {
      data: {
        fileObject: {
          id: existing.id,
          originalName: existing.originalName,
          mimeType: existing.mimeType,
          sizeBytes: existing.sizeBytes,
          moduleCode: existing.moduleCode as ModuleCode,
          status: existing.status,
          sha256: existing.sha256,
          createdAt: existing.createdAt.toISOString(),
        } satisfies FileObjectDto,
        ...presign,
      },
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Put('local-object')
  @Public()
  @SkipCsrf()
  @ApiOperation({
    summary: 'Dev-only local private object PUT handler protected by HMAC signature',
  })
  async putLocalObject(
    @Query('key') key: string,
    @Query('expires') expires: string,
    @Query('sig') sig: string,
    @Req() req: Request,
  ) {
    if (this.storage.getDriver() !== 'local-private') {
      throw new ForbiddenException('Local object endpoint disabled when STORAGE_DRIVER=s3');
    }
    if (!key || !expires || !sig || !this.storage.verifyLocalToken('PUT', key, expires, sig)) {
      throw new ForbiddenException('Invalid or expired signed storage URL');
    }

    const existing = await this.prisma.fileObject.findUnique({ where: { objectKey: key } });
    if (!existing) {
      throw new NotFoundException('Upload target does not exist');
    }
    if (existing.status === 'ACTIVE') {
      throw new ConflictException({
        code: 'STORAGE_OBJECT_ALREADY_FINALIZED',
        message: 'Immutable storage object has already been finalized.',
      });
    }

    const maxAllowedBytes = 25 * 1024 * 1024;
    let totalBytes = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.byteLength;
      if (totalBytes > maxAllowedBytes) {
        throw new PayloadTooLargeException({
          code: 'STORAGE_PAYLOAD_TOO_LARGE',
          message: `Uploaded object exceeds maximum limit of ${maxAllowedBytes} bytes.`,
        });
      }
      chunks.push(buf);
    }
    const payload = Buffer.concat(chunks);
    if (payload.length === 0) {
      throw new BadRequestException('Empty payload');
    }

    const sha256 = await this.storage.writeLocalObject(key, payload);
    await this.prisma.fileObject.updateMany({
      where: { objectKey: key },
      data: { sha256, sizeBytes: payload.byteLength, status: 'ACTIVE' },
    });

    return { ok: true, objectKey: key, sha256 };
  }

  @Get('local-object')
  @Public()
  @ApiOperation({
    summary: 'Dev-only local private object GET handler protected by HMAC signature',
  })
  async getLocalObject(
    @Query('key') key: string,
    @Query('expires') expires: string,
    @Query('sig') sig: string,
    @Res() res: Response,
  ) {
    if (this.storage.getDriver() !== 'local-private') {
      throw new ForbiddenException('Local object endpoint disabled when STORAGE_DRIVER=s3');
    }
    if (!key || !expires || !sig || !this.storage.verifyLocalToken('GET', key, expires, sig)) {
      throw new ForbiddenException('Invalid or expired signed storage URL');
    }
    const existing = await this.prisma.fileObject.findUnique({
      where: { objectKey: key },
      select: { originalName: true, mimeType: true },
    });
    const buffer = await this.storage.readLocalObject(key);
    const safeName = (existing?.originalName ?? 'download.bin').replace(/[^a-zA-Z0-9._-]/g, '_');
    const mimeType = existing?.mimeType ?? 'application/octet-stream';
    res.setHeader('Content-Type', mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', 'sandbox');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(buffer);
  }
}
