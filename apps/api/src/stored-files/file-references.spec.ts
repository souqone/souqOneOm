import { Prisma } from '@prisma/client';
import { FILE_REFERENCE_SOURCES } from './file-references';

/**
 * A column that stores an uploaded file and is missing from the list would let that file be
 * deleted while it is still shown.
 */
describe('FILE_REFERENCE_SOURCES', () => {
  const URL_COLUMN = /url$/i;

  it('lists every URL column of the schema', () => {
    const columns = Prisma.dmmf.datamodel.models.flatMap((model) =>
      model.fields
        .filter((field) => field.type === 'String' && URL_COLUMN.test(field.name))
        .map((field) => `${model.name}.${field.name}`),
    );

    // Not named after a URL: an operator's licences hold typed words and the addresses of pictures.
    columns.push('OperatorListing.certifications');

    expect(FILE_REFERENCE_SOURCES.map((source) => source.field).sort()).toEqual(columns.sort());
  });
});
