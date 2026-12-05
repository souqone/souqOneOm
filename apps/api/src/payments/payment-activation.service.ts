import { Injectable, Logger } from '@nestjs/common';
import { Prisma, SubscriptionPlan } from '@prisma/client';
import { ENTITY_TYPES, EntityType } from '../common/constants/entity-types.constants';
import { searchSyncOutboxData } from '../search/search-documents';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

const FEATURED_DURATION_DAYS = 30;

@Injectable()
export class PaymentActivationService {
  private readonly logger = new Logger(PaymentActivationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async activateFeatured(entityType: string, entityId: string): Promise<void> {
    const featuredUntil = new Date();
    featuredUntil.setDate(featuredUntil.getDate() + FEATURED_DURATION_DAYS);

    const data = { isPremium: true, featuredUntil };

    switch (entityType) {
      case ENTITY_TYPES.LISTING:
        await this.activateWithSearchSync(this.prisma.listing.update({ where: { id: entityId }, data }), entityType, entityId);
        break;
      case ENTITY_TYPES.BUS_LISTING:
        await this.activateWithSearchSync(
          this.prisma.busListing.updateMany({ where: { id: entityId, deletedAt: null }, data }),
          entityType,
          entityId,
        );
        break;
      case ENTITY_TYPES.EQUIPMENT_LISTING:
        await this.activateWithSearchSync(
          this.prisma.equipmentListing.updateMany({ where: { id: entityId, deletedAt: null }, data }),
          entityType,
          entityId,
        );
        break;
    }
  }

  /** isPremium is on the search card: the flag change and its search re-sync commit together (D-452). */
  private async activateWithSearchSync(
    update: Prisma.PrismaPromise<unknown>,
    entityType: EntityType,
    entityId: string,
  ): Promise<void> {
    await this.prisma.$transaction([update, this.prisma.outboxEvent.create(searchSyncOutboxData(entityType, entityId))]);
  }

  async activateSubscription(userId: string, plan: SubscriptionPlan, paymentId: string): Promise<void> {
    const endDate = new Date();
    endDate.setDate(endDate.getDate() + 30);

    await this.prisma.subscription.upsert({
      where: { userId },
      create: {
        userId,
        plan,
        status: 'ACTIVE',
        endDate,
        paymentId,
      },
      update: {
        plan,
        status: 'ACTIVE',
        startDate: new Date(),
        endDate,
        paymentId,
      },
    });

    try {
      await this.notifications.create({
        type: 'SUBSCRIPTION_ACTIVATED',
        title: 'تم تفعيل الاشتراك',
        body: `تم تفعيل خطة ${plan}`,
        userId,
        data: { plan },
      });
    } catch (err) {
      this.logger.warn(`Failed to send subscription notification: ${(err as Error).message}`);
    }
  }

  async notifyPaymentSuccess(payment: { id: string; type: string; userId: string }): Promise<void> {
    try {
      await this.notifications.create({
        type: 'PAYMENT_SUCCESS',
        title: 'تمت عملية الدفع بنجاح',
        body: payment.type === 'FEATURED' ? 'تم تفعيل الإعلان المميز' : 'تم تفعيل الاشتراك',
        userId: payment.userId,
        data: { paymentId: payment.id },
      });
    } catch (err) {
      this.logger.warn(`Failed to send payment success notification: ${(err as Error).message}`);
    }
  }
}
