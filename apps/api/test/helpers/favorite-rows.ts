/** A `favorite.findMany` over the given rows: the page read asks for ids, the first read for all. */
export function favoriteRows<Row extends { id: string }>(rows: Row[]) {
  return jest.fn(async (args: { where?: { id?: { in: string[] } } }) => {
    const ids = args.where?.id?.in;
    return ids ? rows.filter((row) => ids.includes(row.id)) : rows;
  });
}
