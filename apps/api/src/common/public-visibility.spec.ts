import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  isEntityPubliclyVisible,
  isOwnerOrStaff,
  assertOpenForContact,
  assertPublicOrOwner,
  LISTING_STATUS_MODELS,
  PUBLIC_LISTING_STATUSES,
} from './public-visibility';
import { VisibilityPrismaDelegateName } from './constants/owner-visibility.registry';

describe('public-visibility Helper', () => {
  const all11Models: VisibilityPrismaDelegateName[] = [
    'listing',
    'busListing',
    'equipmentListing',
    'operatorListing',
    'sparePart',
    'carService',
    'driverJob',
    'driverProfile',
    'employerProfile',
    'carrierProfile',
    'transportRequest',
  ];

  describe('isEntityPubliclyVisible', () => {
    it('returns false for null or undefined entity', () => {
      expect(isEntityPubliclyVisible('listing', null)).toBe(false);
      expect(isEntityPubliclyVisible('driverJob', undefined)).toBe(false);
    });

    it.each(all11Models)(
      'returns false when hiddenByOwnerStatus is true for %s',
      (model) => {
        const entity = {
          status: 'ACTIVE',
          hiddenByOwnerStatus: true,
          deletedAt: null,
        };
        expect(isEntityPubliclyVisible(model, entity)).toBe(false);
      },
    );

    it('returns false for busListing when deletedAt is set even if active', () => {
      const entity = {
        status: 'ACTIVE',
        hiddenByOwnerStatus: false,
        deletedAt: new Date(),
      };
      expect(isEntityPubliclyVisible('busListing', entity)).toBe(false);
    });

    it('returns false for sparePart when deletedAt is set even if active', () => {
      const entity = {
        status: 'ACTIVE',
        hiddenByOwnerStatus: false,
        deletedAt: new Date(),
      };
      expect(isEntityPubliclyVisible('sparePart', entity)).toBe(false);
    });

    it('returns false for carService when deletedAt is set even if active', () => {
      const entity = {
        status: 'ACTIVE',
        hiddenByOwnerStatus: false,
        deletedAt: new Date(),
      };
      expect(isEntityPubliclyVisible('carService', entity)).toBe(false);
    });

    describe('ListingStatus models (listing, busListing, equipmentListing, operatorListing, sparePart, carService)', () => {
      it.each(LISTING_STATUS_MODELS)(
        'returns true for public statuses (ACTIVE, SOLD, RENTED) on %s when not hidden',
        (model) => {
          for (const status of PUBLIC_LISTING_STATUSES) {
            expect(
              isEntityPubliclyVisible(model, {
                status,
                hiddenByOwnerStatus: false,
                deletedAt: null,
              }),
            ).toBe(true);
          }
        },
      );

      it.each(LISTING_STATUS_MODELS)(
        'returns false when hiddenByModeration is true on %s even if ACTIVE',
        (model) => {
          expect(
            isEntityPubliclyVisible(model, {
              status: 'ACTIVE',
              hiddenByOwnerStatus: false,
              hiddenByModeration: true,
              deletedAt: null,
            }),
          ).toBe(false);
        },
      );

      it.each(LISTING_STATUS_MODELS)(
        'returns false for non-public statuses (DRAFT, ARCHIVED, SUSPENDED) on %s',
        (model) => {
          const nonPublic = ['DRAFT', 'ARCHIVED', 'SUSPENDED'];
          for (const status of nonPublic) {
            expect(
              isEntityPubliclyVisible(model, {
                status,
                hiddenByOwnerStatus: false,
                deletedAt: null,
              }),
            ).toBe(false);
          }
        },
      );
    });

    describe('Non-ListingStatus models (driverJob, driverProfile, employerProfile, carrierProfile, transportRequest)', () => {
      const otherModels: VisibilityPrismaDelegateName[] = [
        'driverJob',
        'driverProfile',
        'employerProfile',
        'carrierProfile',
        'transportRequest',
      ];

      it.each(otherModels)(
        'returns true when hiddenByOwnerStatus is false on %s regardless of other fields',
        (model) => {
          expect(
            isEntityPubliclyVisible(model, {
              hiddenByOwnerStatus: false,
            }),
          ).toBe(true);

          expect(
            isEntityPubliclyVisible(model, {
              status: 'CLOSED', // for driverJob, still true if not hidden
              hiddenByOwnerStatus: false,
            }),
          ).toBe(true);
        },
      );
    });
  });

  describe('assertPublicOrOwner', () => {
    const ownerId = 'user-owner-123';
    const otherUserId = 'user-other-456';

    const hiddenListing = {
      id: 'listing-1',
      status: 'ACTIVE',
      hiddenByOwnerStatus: true,
      sellerId: ownerId,
    };

    const draftListing = {
      id: 'listing-2',
      status: 'DRAFT',
      hiddenByOwnerStatus: false,
      sellerId: ownerId,
    };

    const activeListing = {
      id: 'listing-3',
      status: 'ACTIVE',
      hiddenByOwnerStatus: false,
      sellerId: ownerId,
    };

    it('allows owner to view hidden or draft item', () => {
      expect(() =>
        assertPublicOrOwner('listing', hiddenListing, ownerId, { sub: ownerId }),
      ).not.toThrow();

      expect(() =>
        assertPublicOrOwner('listing', draftListing, ownerId, ownerId),
      ).not.toThrow();
    });

    it('allows ADMIN to view hidden or draft item', () => {
      expect(() =>
        assertPublicOrOwner('listing', hiddenListing, ownerId, {
          sub: otherUserId,
          role: 'ADMIN',
        }),
      ).not.toThrow();

      expect(() =>
        assertPublicOrOwner('listing', draftListing, ownerId, {
          sub: otherUserId,
          role: 'ADMIN',
        }),
      ).not.toThrow();
    });

    it('allows MODERATOR to view hidden or draft item', () => {
      expect(() =>
        assertPublicOrOwner('listing', hiddenListing, ownerId, {
          sub: otherUserId,
          role: 'MODERATOR',
        }),
      ).not.toThrow();
    });

    it('throws NotFoundException for anonymous visitor if item is hidden', () => {
      expect(() =>
        assertPublicOrOwner('listing', hiddenListing, ownerId, undefined),
      ).toThrow(NotFoundException);
    });

    it('throws NotFoundException for non-owner regular user if item is hidden', () => {
      expect(() =>
        assertPublicOrOwner('listing', hiddenListing, ownerId, {
          sub: otherUserId,
          role: 'USER',
        }),
      ).toThrow(NotFoundException);
    });

    it('throws NotFoundException for non-owner regular user if item is DRAFT', () => {
      expect(() =>
        assertPublicOrOwner('listing', draftListing, ownerId, {
          sub: otherUserId,
          role: 'USER',
        }),
      ).toThrow(NotFoundException);
    });

    it('allows anyone to view active publicly visible item', () => {
      expect(() =>
        assertPublicOrOwner('listing', activeListing, ownerId, undefined),
      ).not.toThrow();

      expect(() =>
        assertPublicOrOwner('listing', activeListing, ownerId, {
          sub: otherUserId,
          role: 'USER',
        }),
      ).not.toThrow();
    });

    it('hides moderation-hidden listing from public/other users but allows owner, ADMIN, and MODERATOR', () => {
      const modHiddenListing = {
        id: 'listing-mod-1',
        status: 'ACTIVE',
        hiddenByOwnerStatus: false,
        hiddenByModeration: true,
        sellerId: ownerId,
      };

      expect(() =>
        assertPublicOrOwner('listing', modHiddenListing, ownerId, undefined),
      ).toThrow(NotFoundException);

      expect(() =>
        assertPublicOrOwner('listing', modHiddenListing, ownerId, {
          sub: otherUserId,
          role: 'USER',
        }),
      ).toThrow(NotFoundException);

      expect(() =>
        assertPublicOrOwner('listing', modHiddenListing, ownerId, { sub: ownerId }),
      ).not.toThrow();

      expect(() =>
        assertPublicOrOwner('listing', modHiddenListing, ownerId, {
          sub: otherUserId,
          role: 'ADMIN',
        }),
      ).not.toThrow();

      expect(() =>
        assertPublicOrOwner('listing', modHiddenListing, ownerId, {
          sub: otherUserId,
          role: 'MODERATOR',
        }),
      ).not.toThrow();
    });
  });
});

describe('assertOpenForContact', () => {
  it.each(LISTING_STATUS_MODELS)('%s: only an ACTIVE listing is open', (model) => {
    expect(() => assertOpenForContact(model, { status: 'ACTIVE' })).not.toThrow();
    for (const status of ['SOLD', 'RENTED']) {
      expect(() => assertOpenForContact(model, { status })).toThrow(ForbiddenException);
    }
  });

  it('answers with a stable code', () => {
    expect.assertions(1);
    try {
      assertOpenForContact('listing', { status: 'SOLD' });
    } catch (error) {
      expect((error as ForbiddenException).getResponse()).toMatchObject({ code: 'LISTING_CLOSED' });
    }
  });

  it('leaves jobs and transport requests to their own status rules', () => {
    expect(() => assertOpenForContact('driverJob', { status: 'CLOSED' })).not.toThrow();
    expect(() => assertOpenForContact('transportRequest', { status: 'COMPLETED' })).not.toThrow();
  });
});

describe('isOwnerOrStaff', () => {
  it('is true for the owner, an admin and a moderator only', () => {
    expect(isOwnerOrStaff('u1', 'u1')).toBe(true);
    expect(isOwnerOrStaff('u1', { sub: 'u2', role: 'ADMIN' })).toBe(true);
    expect(isOwnerOrStaff('u1', { sub: 'u2', role: 'MODERATOR' })).toBe(true);
    expect(isOwnerOrStaff('u1', { sub: 'u2', role: 'USER' })).toBe(false);
    expect(isOwnerOrStaff('u1', undefined)).toBe(false);
  });
});
