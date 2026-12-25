import type { EntryValues, ListDate, ListEntry } from './anilist-list';
import { STATUS_CHOICES } from './status-choices';

/** One write that AniList confirmed: the entry before it and after it, and what was sent. */
export interface SavedWrite {
  before: ListEntry;
  after: ListEntry;
  sent: 'status' | 'progress' | 'score';
}

/** Whether both have the values that a change can alter. `updatedAt` moves with every write, so it does not count. */
export function sameValues(a: EntryValues, b: EntryValues): boolean {
  return (
    a.status === b.status &&
    a.progress === b.progress &&
    a.score === b.score &&
    a.repeat === b.repeat &&
    sameDate(a.startedAt, b.startedAt) &&
    sameDate(a.completedAt, b.completedAt)
  );
}

function sameDate(a: ListDate | null | undefined, b: ListDate | null | undefined): boolean {
  return (['year', 'month', 'day'] as const).every((part) => (a?.[part] ?? null) === (b?.[part] ?? null));
}

/**
 * What Undo puts back after one change (B1.6): each value the change altered, as the device had it before. Null when it
 * altered nothing the user can see. `writes` are the change's own, in order: a "Completed" with its score is two.
 *
 * `from` is the episode count the user saw before the tap. After quick taps, which go out as one write, it is not the
 * one saved before, and only the last tap goes back (Β1): the rest of that write belongs to the episodes that stay,
 * unless it completed the title.
 */
export function valuesBefore(writes: readonly SavedWrite[], from?: number): Partial<EntryValues> | null {
  const { before } = writes[0];
  const { after } = writes[writes.length - 1];
  const old: Partial<EntryValues> = {};
  // A score writes only itself, and the other writes no score: another difference in the reply was made elsewhere.
  if (after.score !== before.score && writes.some(({ sent }) => sent === 'score')) old.score = before.score;
  if (writes.some(({ sent }) => sent !== 'score')) {
    const stepped = after.progress !== before.progress;
    const progress = stepped && from !== undefined ? from : before.progress;
    if (stepped) old.progress = progress;
    const quickTaps = progress !== before.progress;
    const completed = after.status === 'COMPLETED' && before.status !== 'COMPLETED';
    // AniList marks a title Completed by itself at its last episode (4.5), so the old status goes along with it.
    const last = stepped && progress === before.media.episodes;
    if (!quickTaps || completed || last) {
      // AniList sets the dates by itself when it completes a title (4.5), and may do so with any status it is sent. So the
      // old dates and rewatches go with a status, altered or not.
      const withStatus = last || after.status !== before.status;
      if (withStatus) old.status = before.status;
      if (withStatus || after.repeat !== before.repeat) old.repeat = before.repeat;
      // A date the device does not know is left out: sent as empty, it would erase the real one.
      if (before.completedAt !== undefined && (withStatus || !sameDate(after.completedAt, before.completedAt))) {
        old.completedAt = before.completedAt;
      }
      if (
        before.startedAt !== undefined &&
        !quickTaps &&
        (withStatus || !sameDate(after.startedAt, before.startedAt))
      ) {
        old.startedAt = before.startedAt;
      }
    }
  }
  const seen = old.status !== undefined || old.progress !== undefined || old.score !== undefined;
  return seen ? old : null;
}

/** "Moved to Completed · Score 8", "Episode 9 → 10", "Score removed": what the message says was done. */
export function changeLabel({ after }: SavedWrite, old: Partial<EntryValues>): string {
  const parts: string[] = [];
  if (old.status && old.status !== after.status) {
    parts.push(`Moved to ${STATUS_CHOICES.find(({ value }) => value === after.status)?.label ?? ''}`);
  } else if (old.progress !== undefined) {
    parts.push(`Episode ${old.progress} → ${after.progress}`);
  }
  if (old.score !== undefined) {
    parts.push(
      !after.score ? 'Score removed' : old.score ? `Score ${old.score} → ${after.score}` : `Score ${after.score}`,
    );
  }
  return parts.join(' · ');
}
