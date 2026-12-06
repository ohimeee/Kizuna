// Reordering the download queue (More -> Download queue): each returns the new order of
// chapter ids, which Rust then applies (downloads_reorder).

type Q = { chapterId: number; novelId: number; novelTitle: string };

const ids = (q: Q[]) => q.map((x) => x.chapterId);

export function moveToTop(q: Q[], id: number): number[] {
  return [id, ...ids(q).filter((x) => x !== id)];
}

export function moveToBottom(q: Q[], id: number): number[] {
  return [...ids(q).filter((x) => x !== id), id];
}

/** Every queued chapter of that chapter's series first, in their current order. */
export function moveSeriesToTop(q: Q[], id: number): number[] {
  const novel = q.find((x) => x.chapterId === id)?.novelId;
  return [...q.filter((x) => x.novelId === novel), ...q.filter((x) => x.novelId !== novel)].map((x) => x.chapterId);
}

export function reversed(q: Q[]): number[] {
  return ids(q).reverse();
}

/** Series A-Z, each series' chapters kept in their current order. */
export function bySeries(q: Q[]): number[] {
  const first = new Map<number, number>();
  q.forEach((x, i) => first.has(x.novelId) || first.set(x.novelId, i));
  return q
    .map((x, i) => ({ x, i }))
    .sort((a, b) => a.x.novelTitle.localeCompare(b.x.novelTitle, undefined, { sensitivity: "base", numeric: true }) || a.x.novelId - b.x.novelId || a.i - b.i)
    .map(({ x }) => x.chapterId);
}
