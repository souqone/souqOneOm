import { Prisma } from '@prisma/client';

/** A price for the database. null empties the column and undefined leaves it as it is. */
export function toDecimal(amount: number | null | undefined): Prisma.Decimal | null | undefined {
  return amount == null ? (amount as null | undefined) : new Prisma.Decimal(amount);
}
