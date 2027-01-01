import 'reflect-metadata';
import { getMetadataStorage } from 'class-validator';
import { ALL_STRUCTURED_VALIDATION_DTOS } from './validation-field-errors';

/** Accepted from old clients and dropped on purpose; they never get a fieldError. */
const DEPRECATED_FIELDS = new Set(['contactPhone', 'whatsapp']);

describe('structured fieldErrors allowlists cover every validated DTO field', () => {
  it.each(ALL_STRUCTURED_VALIDATION_DTOS.map((entry) => [entry.dto.name, entry] as const))(
    '%s: every validated field can return a fieldError',
    (_name, { dto, allowedFields }) => {
      const validated = new Set(
        getMetadataStorage()
          .getTargetValidationMetadatas(dto, '', true, false)
          .map((meta) => meta.propertyName),
      );
      const missing = [...validated].filter((field) => !allowedFields.has(field) && !DEPRECATED_FIELDS.has(field));
      expect(missing).toEqual([]);
    },
  );
});
