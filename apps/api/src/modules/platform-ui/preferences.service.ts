import { Inject, Injectable } from '@nestjs/common';
import type { ModuleCode, WidgetPreferenceDto } from '@moffice/types';
import { moduleCodeSchema, widgetPreferencesSchema } from '@moffice/validation';
import { PrismaService } from '../../platform/prisma/prisma.service';

@Injectable()
export class PreferencesService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async getWidgetPreferences(userId: string, rawModuleCode: string): Promise<WidgetPreferenceDto> {
    const moduleCode = moduleCodeSchema.parse(rawModuleCode.toUpperCase()) as ModuleCode;
    const record = await this.prisma.userWidgetPreference.findUnique({
      where: {
        userId_moduleCode: { userId, moduleCode },
      },
    });

    if (!record) {
      return {
        moduleCode,
        hiddenWidgetIds: [],
        widgetOrder: [],
        compactDensity: false,
        updatedAt: null,
      };
    }

    const parsed = widgetPreferencesSchema.safeParse(record.preferencesJson);
    const prefs = parsed.success
      ? parsed.data
      : { hiddenWidgetIds: [], widgetOrder: [], compactDensity: false };

    return {
      moduleCode,
      hiddenWidgetIds: prefs.hiddenWidgetIds,
      widgetOrder: prefs.widgetOrder,
      compactDensity: prefs.compactDensity,
      updatedAt: record.updatedAt.toISOString(),
    };
  }

  async saveWidgetPreferences(
    userId: string,
    rawModuleCode: string,
    rawBody: unknown,
  ): Promise<WidgetPreferenceDto> {
    const moduleCode = moduleCodeSchema.parse(rawModuleCode.toUpperCase()) as ModuleCode;
    const prefs = widgetPreferencesSchema.parse(rawBody);

    const saved = await this.prisma.userWidgetPreference.upsert({
      where: {
        userId_moduleCode: { userId, moduleCode },
      },
      update: {
        preferencesJson: prefs,
      },
      create: {
        userId,
        moduleCode,
        preferencesJson: prefs,
      },
    });

    return {
      moduleCode,
      hiddenWidgetIds: prefs.hiddenWidgetIds,
      widgetOrder: prefs.widgetOrder,
      compactDensity: prefs.compactDensity,
      updatedAt: saved.updatedAt.toISOString(),
    };
  }
}
