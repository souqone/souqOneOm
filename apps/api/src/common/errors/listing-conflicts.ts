import { ConflictException, HttpStatus } from '@nestjs/common';

/**
 * The 409 answers of the add and edit forms. Each has its own stable `code`, so a client can tell
 * them apart without reading the message; the messages are the ones clients already show.
 */
export const LISTING_CONFLICT_CODES = {
  duplicate: 'DUPLICATE_LISTING',
  staleVersion: 'LISTING_VERSION_CONFLICT',
  operatorProfileExists: 'OPERATOR_PROFILE_EXISTS',
  operatorProfileCooldown: 'OPERATOR_PROFILE_COOLDOWN',
  slugTaken: 'LISTING_SLUG_CONFLICT',
  deletionPending: 'OPERATOR_DELETION_PENDING',
} as const;

function conflict(code: string, message: string): ConflictException {
  return new ConflictException({ statusCode: HttpStatus.CONFLICT, message, error: 'Conflict', code });
}

export const duplicateListingConflict = (): ConflictException =>
  conflict(LISTING_CONFLICT_CODES.duplicate, 'تم نشر إعلان مشابه جداً مؤخراً. يرجى الانتظار قليلاً.');

export const staleVersionConflict = (): ConflictException =>
  conflict(LISTING_CONFLICT_CODES.staleVersion, 'تم تعديل الإعلان من قبل مستخدم آخر أو أن النسخة غير متطابقة.');

export const operatorProfileExistsConflict = (): ConflictException =>
  conflict(LISTING_CONFLICT_CODES.operatorProfileExists, 'لديك بروفايل مشغّل بالفعل، يمكنك تعديله أو طلب حذفه');

export const operatorProfileCooldownConflict = (): ConflictException =>
  conflict(
    LISTING_CONFLICT_CODES.operatorProfileCooldown,
    'لا يمكنك إنشاء بروفايل جديد إلا بعد مرور 72 ساعة من حذف البروفايل السابق',
  );

export const slugTakenConflict = (): ConflictException =>
  conflict(LISTING_CONFLICT_CODES.slugTaken, 'تعذر إنشاء المعرف التعريفي للبروفايل بسبب تعارض، يرجى إعادة المحاولة');

export const operatorDeletionPendingConflict = (): ConflictException =>
  conflict(LISTING_CONFLICT_CODES.deletionPending, 'يوجد طلب حذف قيد المراجعة بالفعل لهذا الإعلان');
