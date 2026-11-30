import type { ListStatus } from './anilist-list';

/** The six watch states, in the order every status picker shows them. */
export const STATUS_CHOICES = [
  { value: 'CURRENT', label: 'Watching' },
  { value: 'PLANNING', label: 'Planning' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'REPEATING', label: 'Rewatching' },
  { value: 'PAUSED', label: 'Paused' },
  { value: 'DROPPED', label: 'Dropped' },
] as const satisfies readonly { value: ListStatus; label: string }[];
