/**
 * Where one page of a session ends (contract: small cards come in even
 * counts between non-small items, so the app can lay them out two by two).
 *
 * Every page starts at an even point inside its run of small cards, because
 * every page before it ended on one. So a page only has to make sure that it
 * also ends on one: if the plain cut leaves a single small card waiting for
 * its partner, the page stops one card earlier and that card opens the next
 * page. The very last page of the session is the one place a single small
 * card may be left on its own.
 */
export type SessionLayout = 'large' | 'small';

export function pageEnd(
  layouts: readonly SessionLayout[],
  offset: number,
  limit: number,
  atSessionEnd: boolean,
): number {
  const end = Math.min(offset + limit, layouts.length);
  if (end <= offset) return offset;
  if (end === layouts.length && atSessionEnd) return end;

  let smallRun = 0;
  for (let i = offset; i < end; i++) {
    smallRun = layouts[i] === 'small' ? smallRun + 1 : 0;
  }
  if (smallRun % 2 === 1 && end - 1 > offset) return end - 1;
  return end;
}
