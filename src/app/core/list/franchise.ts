import type { ListDate, ListEntry, Relation } from './anilist-list';

/**
 * Relations that keep two anime in one franchise (task 4.3). SPIN_OFF, ALTERNATIVE, CHARACTER and OTHER are left
 * out: they link different shows (a school parody, a remake, a cameo), which have their own watch order.
 */
const SAME_FRANCHISE = new Set(['PREQUEL', 'SEQUEL', 'PARENT', 'SIDE_STORY', 'SUMMARY', 'COMPILATION', 'CONTAINS']);
/** Related anime that cannot be watched yet are not shown as missing. */
const NOT_WATCHABLE = new Set(['NOT_YET_RELEASED', 'CANCELLED']);
/** TV seasons are the story itself: they get no content role (task 5.9, decision Α). */
const SEASON_FORMATS = new Set(['TV', 'TV_SHORT']);

/**
 * What a piece is to its franchise (task 5.9). From AniList: recap (a summary or compilation), main (in the
 * prequel/sequel chain), side (a side story), uncertain (none of these). Filler only ever comes from the user's mark.
 */
export type ContentRole = 'main' | 'side' | 'recap' | 'filler' | 'uncertain';

/** One piece of a franchise, in watch order: an entry of the list, or a related anime the list does not have. */
export interface FranchiseItem {
  mediaId: number;
  /** null: the anime is not in the list (shown as missing). */
  entry: ListEntry | null;
  title: { romaji: string | null; english: string | null };
  format: string | null;
  /** AniList calls it a summary or a compilation of another piece (decision Γ1, task 5.9: only what AniList says). */
  recap: boolean;
  /** AniList's role for a movie, OVA, special or other non-season piece; null for a TV season or unknown format. */
  role: ContentRole | null;
  /** The engine set `role` from the user's mark (task 5.9); never set here. */
  marked?: boolean;
  /** 1-based place in the watch order. */
  position: number;
}

export interface Franchise {
  /** Stable while the list changes: the smallest media id of the group's list entries. */
  key: number;
  items: FranchiseItem[];
}

interface Node {
  mediaId: number;
  entry: ListEntry | null;
  title: FranchiseItem['title'];
  format: string | null;
  status: string | null;
  startDate: ListDate | null;
}

/**
 * Groups the list into franchises and puts each in watch order (task 4.3).
 * A group joins list entries linked by SAME_FRANCHISE relations, also through a related anime the list lacks
 * (season 1 and 3 in the list, season 2 not). Order: what SEQUEL and PREQUEL say, otherwise the start date.
 * Only one step of relations is known, so a missing piece two steps away from every list entry is not shown.
 */
export function groupFranchises(entries: readonly ListEntry[]): Franchise[] {
  const nodes = new Map<number, Node>();
  const parent = new Map<number, number>();
  const find = (id: number): number => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root) ?? root;
    while (id !== root) {
      const next = parent.get(id) ?? root;
      parent.set(id, root);
      id = next;
    }
    return root;
  };
  const add = (node: Node) => {
    if (!parent.has(node.mediaId)) parent.set(node.mediaId, node.mediaId);
    const known = nodes.get(node.mediaId);
    if (!known || (!known.entry && node.entry)) nodes.set(node.mediaId, node);
  };

  for (const entry of entries) {
    const { media } = entry;
    add({
      mediaId: media.id,
      entry,
      title: media.title,
      format: media.format,
      status: media.status,
      startDate: media.startDate && typeof media.startDate === 'object' ? media.startDate : null,
    });
  }
  const recaps = new Set<number>();
  const mains = new Set<number>();
  const sides = new Set<number>();
  const after = new Map<number, Set<number>>();
  const order = (first: number, second: number) => {
    if (first === second) return;
    if (!after.has(first)) after.set(first, new Set());
    after.get(first)?.add(second);
  };
  for (const entry of entries) {
    for (const relation of relationsOf(entry)) {
      if (!SAME_FRANCHISE.has(relation.type)) continue;
      const other = relation.media;
      add({
        mediaId: other.id,
        entry: null,
        title: other.title,
        format: other.format,
        status: other.status,
        startDate: other.startDate,
      });
      parent.set(find(entry.media.id), find(other.id));
      // A sequel, a side story or a recap comes after what it follows; a prequel, a parent story or what a
      // compilation contains comes before it.
      if (['SEQUEL', 'SIDE_STORY', 'SUMMARY', 'COMPILATION'].includes(relation.type)) order(entry.media.id, other.id);
      if (['PREQUEL', 'PARENT', 'CONTAINS'].includes(relation.type)) order(other.id, entry.media.id);
      // The type says what the related anime is to this one (task 5.9, decision Α).
      if (['SUMMARY', 'COMPILATION'].includes(relation.type)) recaps.add(other.id);
      if (relation.type === 'CONTAINS') recaps.add(entry.media.id);
      if (['PREQUEL', 'SEQUEL'].includes(relation.type)) mains.add(other.id).add(entry.media.id);
      if (relation.type === 'SIDE_STORY') sides.add(other.id);
      if (relation.type === 'PARENT') sides.add(entry.media.id);
    }
  }

  const groups = new Map<number, Node[]>();
  for (const node of nodes.values()) {
    if (!node.entry && node.status && NOT_WATCHABLE.has(node.status)) continue;
    const root = find(node.mediaId);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root)?.push(node);
  }
  const franchises: Franchise[] = [];
  for (const members of groups.values()) {
    const listed = members.filter((node) => node.entry);
    if (!listed.length) continue;
    franchises.push({
      key: Math.min(...listed.map((node) => node.mediaId)),
      items: watchOrder(members, after).map((node, i) => ({
        mediaId: node.mediaId,
        entry: node.entry,
        title: node.title,
        format: node.format,
        recap: recaps.has(node.mediaId),
        role: roleOf(node, recaps, mains, sides),
        position: i + 1,
      })),
    });
  }
  return franchises;
}

/** A recap is a recap whatever its format; otherwise seasons get no role, and the chain beats a side story. */
function roleOf(node: Node, recaps: Set<number>, mains: Set<number>, sides: Set<number>): ContentRole | null {
  if (recaps.has(node.mediaId)) return 'recap';
  if (!node.format || SEASON_FORMATS.has(node.format)) return null;
  if (mains.has(node.mediaId)) return 'main';
  return sides.has(node.mediaId) ? 'side' : 'uncertain';
}

/**
 * "Recap" or "Filler": names the role only, whether or not the user leaves them out of the plan (CT-1, a setting since
 * task 5.6); the other roles are not named on the list.
 */
export function leftOutTag(role: ContentRole | null): string {
  return role === 'recap' ? 'Recap' : role === 'filler' ? 'Filler' : '';
}

/**
 * A damaged file may hold broken relations: only well-formed ones count, so the screen never reads a missing title.
 * An entry left with none stays on its own.
 */
function relationsOf(entry: ListEntry): Relation[] {
  const relations = entry.media.relations;
  return Array.isArray(relations) ? relations.filter(validRelation) : [];
}

function validRelation(relation: Relation | null): boolean {
  const media = relation?.media;
  const title = media?.title;
  const text = (value: unknown) => value === null || typeof value === 'string';
  const date = media?.startDate;
  return (
    typeof relation?.type === 'string' &&
    Number.isSafeInteger(media?.id) &&
    !!title &&
    typeof title === 'object' &&
    text(title.romaji) &&
    text(title.english) &&
    text(media?.format ?? null) &&
    text(media?.status ?? null) &&
    (date == null || (typeof date === 'object' && (date.year == null || Number.isFinite(date.year))))
  );
}

/**
 * The relations first, the start date for everything they do not decide, then the media id.
 * A loop in AniList's data (rare, but possible) never stops the order: the earliest remaining piece goes next.
 */
function watchOrder(members: Node[], after: Map<number, Set<number>>): Node[] {
  const ids = new Set(members.map((node) => node.mediaId));
  const waiting = new Map(members.map((node) => [node.mediaId, 0]));
  for (const [first, seconds] of after) {
    if (!ids.has(first)) continue;
    for (const second of seconds) if (ids.has(second)) waiting.set(second, (waiting.get(second) ?? 0) + 1);
  }
  const remaining = [...members].sort(byDate);
  const ordered: Node[] = [];
  while (remaining.length) {
    const i = Math.max(
      0,
      remaining.findIndex((node) => !waiting.get(node.mediaId)),
    );
    const [next] = remaining.splice(i, 1);
    ordered.push(next);
    for (const second of after.get(next.mediaId) ?? []) {
      if (waiting.has(second)) waiting.set(second, (waiting.get(second) ?? 1) - 1);
    }
  }
  return ordered;
}

function byDate(a: Node, b: Node): number {
  return dateKey(a.startDate) - dateKey(b.startDate) || a.mediaId - b.mediaId;
}

/** Unknown dates go last; an unknown month or day goes last within what is known. */
function dateKey(date: ListDate | null): number {
  const part = (value: unknown, unknown: number) => (Number.isFinite(value) ? (value as number) : unknown);
  const year = part(date?.year, 0);
  if (!year) return Number.MAX_SAFE_INTEGER;
  return year * 10_000 + part(date?.month, 99) * 100 + part(date?.day, 99);
}
