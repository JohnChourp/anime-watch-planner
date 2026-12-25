import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { App } from '@capacitor/app';

import { anilistFetch } from '../anilist/anilist-fetch';
import { UnauthorizedError } from '../auth/anilist-viewer';
import { AuthService } from '../auth/auth.service';
import { isDemo } from '../demo/demo-session';

import {
  addEntry,
  fetchChanges,
  fetchList,
  RateLimitedError,
  saveProgress,
  saveScore,
  saveStatus,
  saveValues,
  type EntryValues,
  type ListEntry,
  type ListStatus,
  type Media,
} from './anilist-list';
import { CACHE_VERSION, ListStore, type CachedList } from './list-store';
import { sameValues, type SavedWrite } from './undo-values';

/** The "monthly" refresh: a saved list older than this is fetched again in full. */
export const LIST_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** A fresh list is checked for changes on start or resume, at most this often. */
export const CHANGES_INTERVAL_MS = 15 * 60 * 1000;
/** Back online, the user's name is asked for again after these waits while it is still missing (G4, point 3). */
export const ONLINE_RETRY_MS = [3_000, 10_000, 30_000];

/** An anime from the search on its way into the list, by media id. */
export interface AddEdit {
  pending: ListStatus | null;
  message: string;
  problem?: boolean;
}

interface StatusEdit {
  mediaId: number;
  pending: ListStatus | null;
  /** Undo puts this status back (B1.6). */
  undo?: boolean;
  message: string;
  problem?: boolean;
}

/** The episode count of one entry on its way to AniList (task 4.2). Only problems stay after it is sent. */
interface ProgressEdit {
  mediaId: number;
  pending: number | null;
  /** The status sent along with the last episode (4.5): AniList can answer "Completed" over it. */
  status?: ListStatus;
  message: string;
  problem?: boolean;
}

/** The score of one entry on its way to AniList (B1.1). Only problems stay after it is sent. */
type ScoreEdit = ProgressEdit;

/** Hears of the write that saved a change (B1.6). Not called when nothing was sent, or a newer tap took over. */
export type OnSaved = (write: SavedWrite) => void;

/**
 * The user's AniList list, kept on the device. It loads the saved copy at once and fetches the whole list again
 * when there is none, when it is 30 days old, or when the user pulls to refresh. Otherwise, on start or resume and
 * at most every 15 minutes, it asks AniList only for the entries changed since. Sign-out deletes it.
 */
@Injectable({ providedIn: 'root' })
export class ListService {
  private readonly auth = inject(AuthService);
  private readonly store = inject(ListStore);
  private fetchFn: typeof fetch = anilistFetch;
  private readonly cache = signal<CachedList | null>(null);
  private loaded = false;
  private running: Promise<void> = Promise.resolve();
  private queuedReads = 0;
  /** Last known status before a dispatched write whose reply may still be missing. */
  private readonly unconfirmedWrites = new Map<number, ListStatus>();
  /** An earlier response can confirm a specific tap before it reaches the front of the queue. */
  private readonly confirmedPendingEdits = new WeakSet<StatusEdit>();
  /** Media ids whose episode count was sent and whose reply may still be missing. */
  private readonly unconfirmedProgress = new Set<number>();
  /** Media ids whose score was sent and whose reply may still be missing. */
  private readonly unconfirmedScores = new Set<number>();
  /** Bumped on sign-out, so a refresh that finishes afterwards does not save the old user's list. */
  private generation = 0;

  readonly entries = computed(() => {
    const cache = this.cache();
    const viewer = this.auth.viewer();
    if (!cache || !cache.sessionId || cache.sessionId !== this.auth.sessionId()) return null;
    return !viewer || viewer.id === cache.userId ? cache.entries : null;
  });
  /** The AniList user whose list is shown, or null: whose deferrals the "What next" page reads (task 5.7). */
  readonly userId = computed(() => (this.entries() ? (this.cache()?.userId ?? null) : null));
  /** The name saved with the list shown, for the title while the app has no network yet (G4 improvements, point 7). */
  readonly ownerName = computed(() => (this.entries() ? (this.cache()?.userName ?? null) : null));
  /** When the list was last fetched in full (device time, ms), or null: the 30-day clock, not "updated …". */
  readonly fetchedAt = signal<number | null>(null);
  /** When the list was last fetched in full or checked for changes (device time, ms), or null. */
  readonly checkedAt = signal<number | null>(null);
  readonly refreshing = signal(false);
  readonly statusEdits = signal<ReadonlyMap<number, StatusEdit>>(new Map());
  readonly addEdits = signal<ReadonlyMap<number, AddEdit>>(new Map());
  readonly progressEdits = signal<ReadonlyMap<number, ProgressEdit>>(new Map());
  readonly scoreEdits = signal<ReadonlyMap<number, ScoreEdit>>(new Map());
  /** Confirmed edits missing from the device copy. Any successful whole-list write repairs them. */
  readonly unsavedMediaIds = signal<ReadonlySet<number>>(new Set());
  /** A short, plain message when the list could not be fetched. */
  readonly message = signal<string | null>(null);
  /** Device time of the last start or resume, so "updated today" and the 30-day check follow the calendar. */
  readonly now = signal(Date.now());

  constructor() {
    let lastSession: string | undefined;
    effect(() => {
      const status = this.auth.status();
      const viewer = this.auth.viewer();
      const session = this.auth.sessionId();
      untracked(() => {
        if (status === 'signedOut' || (lastSession && lastSession !== session)) {
          void this.clear();
        }
        lastSession = session;
        if (status === 'signedIn') {
          void this.sync(viewer?.id ?? null);
        }
      });
    });
    // An app kept in memory for weeks is resumed, not started: check the 30-day age again then.
    void App.addListener('resume', () => this.resume()).catch(() => undefined);
    // Back online after an offline start: get the name again so +1 and the status buttons work (G4 improvements, point 3).
    // Android says "online" as soon as Wi-Fi comes up, before AniList can be reached, so a name still missing is asked
    // for again a few times, then left for the next resume or pull-to-refresh: never a retry loop.
    if (typeof window !== 'undefined') {
      const timers: ReturnType<typeof setTimeout>[] = [];
      const online = () => {
        timers.splice(0).forEach(clearTimeout);
        this.resume();
        for (const delay of ONLINE_RETRY_MS) {
          timers.push(
            setTimeout(() => {
              if (!this.auth.viewer()) this.resume();
            }, delay),
          );
        }
      };
      window.addEventListener('online', online);
      inject(DestroyRef).onDestroy(() => {
        window.removeEventListener('online', online);
        timers.splice(0).forEach(clearTimeout);
      });
    }
  }

  /**
   * Back from the background or back online: refresh the clock, then check the list (30 days old, or 15 minutes
   * since a check). Without the user's name (an offline start), ask AniList for it again: once it comes back, the
   * status effect syncs the list and the buttons work, with no pull-to-refresh needed.
   */
  resume(now = Date.now()): void {
    this.now.set(now);
    if (this.auth.status() === 'signedIn' && this.auth.accessToken(now)) {
      const viewer = this.auth.viewer();
      void this.sync(viewer?.id ?? null, now);
      if (!viewer) void this.auth.loadViewer();
    }
  }

  /** For tests only. */
  useFetch(fn: typeof fetch): void {
    this.fetchFn = fn;
  }

  /** Pull-to-refresh: fetch the whole list now, whatever its age. */
  async refresh(now = Date.now()): Promise<void> {
    const generation = this.generation;
    await this.runRead(async () => {
      let viewer = this.auth.viewer();
      if (!viewer) {
        await this.auth.loadViewer();
        viewer = this.auth.viewer();
      }
      if (!viewer) {
        if (this.auth.accessToken(now) && generation === this.generation) {
          this.message.set('Could not reach AniList. Check your connection and try again.');
        }
        return;
      }
      await this.fetchAndSave(viewer.id, now, generation, true);
    });
  }

  /** A lost reply leaves even the displayed choice available for an explicit undo. */
  canSelectStatus(entry: ListEntry, status: ListStatus): boolean {
    const pending = this.statusEdits().get(entry.id)?.pending;
    if (pending) return status !== pending;
    return status !== entry.status || this.unconfirmedWrites.has(entry.media.id);
  }

  /** Taps on one title coalesce. Confirmed writes and refreshes use the same serial queue. */
  async changeStatus(id: number, status: ListStatus, onSaved?: OnSaved): Promise<void> {
    const userId = this.auth.viewer()?.id;
    const token = this.auth.accessToken();
    const entry = this.cache()?.entries.find((item) => item.id === id);
    if (!entry || !userId || !token || this.cache()?.userId !== userId || this.auth.status() !== 'signedIn') {
      return;
    }
    const mediaId = entry.media.id;
    if (!this.canSelectStatus(entry, status)) {
      return;
    }
    const returnsToDisplayedStatus = status === entry.status;
    if (returnsToDisplayedStatus && !this.unconfirmedWrites.has(mediaId) && !this.queuedReads) {
      this.setStatusEdit(id, null);
      return;
    }
    const generation = this.generation;
    const sameSession = () =>
      this.generation === generation &&
      this.auth.status() === 'signedIn' &&
      this.auth.viewer()?.id === userId &&
      this.auth.accessToken() === token;
    let edit: StatusEdit = { mediaId, pending: status, message: `Saving to ${this.place()}…` };
    const current = () => this.statusEdits().get(id) === edit;
    this.setStatusEdit(id, edit);
    if (this.addEdits().has(mediaId)) this.setAddEdit(mediaId, null); // "Added …" is now old news.
    await new Promise((resolve) => setTimeout(resolve, 250));
    await this.run(async () => {
      if (!current()) return;
      if (!sameSession()) {
        this.setStatusEdit(id, null);
        return;
      }
      const cache = this.cache();
      const existing = cache?.entries.find((item) => item.id === id);
      if (!cache || cache.userId !== userId || existing?.media.id !== mediaId) {
        const replaced = cache?.entries.some((item) => item.media.id === mediaId);
        this.setStatusEdit(id, {
          mediaId,
          pending: null,
          problem: true,
          message: replaced
            ? 'This entry was replaced on AniList. Choose the title again to change its status.'
            : 'This title is no longer in your list. Refresh your list.',
        });
        return;
      }
      const remoteConfirmation: StatusEdit = { mediaId, pending: null, message: `Saved to ${this.place()}.` };
      if (existing.status === status && !this.unconfirmedWrites.has(mediaId)) {
        this.setStatusEdit(id, this.confirmedPendingEdits.has(edit) ? remoteConfirmation : null);
        return;
      }
      // The shared gate may wait before dispatch. A newer tap or a sign-out cancels a still-unsent write.
      const alreadyUnconfirmed = this.unconfirmedWrites.has(mediaId);
      const wasMarked = this.store.needsRefresh;
      let storageBlocked = false;
      const send: typeof fetch = async (url, init) => {
        if (!current() || !sameSession()) throw new Error('Status change cancelled.');
        try {
          await this.store.markBeforeEdit();
        } catch (error) {
          storageBlocked = true;
          throw error;
        }
        if (!current() || !sameSession()) throw new Error('Status change cancelled.');
        this.unconfirmedWrites.set(mediaId, existing.status);
        return this.fetchFn(url, init);
      };
      try {
        const confirmed = await saveStatus(token, id, status, send, {
          onWait: (seconds) => {
            if (current() && sameSession()) {
              edit = { mediaId, pending: status, message: `AniList is busy. Waiting ${seconds} s…` };
              this.setStatusEdit(id, edit);
            }
          },
        });
        if (!sameSession()) return;
        if (confirmed.media.id !== existing.media.id) throw new Error('AniList returned a different title.');
        this.reconcileReply(existing, confirmed);
        // Only this entry was checked. Advancing the list watermark could skip other titles changed on AniList.
        await this.save(
          {
            ...cache,
            entries: cache.entries.map((item) => (item.id === id ? confirmed : item)),
          },
          [mediaId],
        );
        // Newer taps must see the result of any reads queued between the two edits.
        if (sameSession() && current()) {
          this.setStatusEdit(id, remoteConfirmation);
          onSaved?.({ before: existing, after: confirmed, sent: 'status' });
        }
      } catch (error) {
        if (!sameSession()) return;
        if (error instanceof RateLimitedError && !alreadyUnconfirmed) this.unconfirmedWrites.delete(mediaId);
        // A cancelled dispatch or a definite refusal leaves the previous offline file valid.
        if (!wasMarked && this.store.needsRefresh && !this.hasUnconfirmed() && !this.unsavedMediaIds().size) {
          await this.store.clearMarker().catch(() => undefined); // If removal fails, the next launch rechecks.
        }
        if (!sameSession()) return;
        if (error instanceof UnauthorizedError) {
          await this.auth.expire();
        } else if (current()) {
          const message = storageBlocked
            ? 'No change was sent. Check device storage and try again.'
            : error instanceof RateLimitedError
              ? 'AniList is busy. Try again in a minute.'
              : 'Could not confirm the change. Choose a status again or refresh your list.';
          this.setStatusEdit(id, { mediaId, pending: null, problem: true, message });
        }
      } finally {
        // A viewer can change while a request waits, before the sign-out effect clears the list.
        if (current()) this.setStatusEdit(id, null);
      }
    });
  }

  /** The episode count to show: the newest tap while it is on its way, else what AniList confirmed. */
  shownProgress(entry: ListEntry): number {
    return this.progressEdits().get(entry.id)?.pending ?? entry.progress;
  }

  /**
   * Sets the watched episodes of one title (task 4.2): +1 on a card, -1 inside it. Quick taps coalesce into one
   * write of the last value, through the same serial queue and gate as the status changes. Never below 0 or past
   * the known episode count. Resolves true once AniList holds this value, false when it was not saved or a newer
   * tap took over. With `status`, the same write also sends the status (task 4.5, the last episode).
   */
  async changeProgress(id: number, progress: number, status?: ListStatus, onSaved?: OnSaved): Promise<boolean> {
    const userId = this.auth.viewer()?.id;
    const token = this.auth.accessToken();
    const entry = this.cache()?.entries.find((item) => item.id === id);
    if (!entry || !userId || !token || this.cache()?.userId !== userId || this.auth.status() !== 'signedIn') {
      return false;
    }
    const episodes = entry.media.episodes;
    if (!Number.isInteger(progress) || progress < 0 || (episodes != null && progress > episodes)) return false;
    const mediaId = entry.media.id;
    const unchanged = (item: ListEntry) => item.progress === progress && (!status || item.status === status);
    if (unchanged(entry) && !this.unconfirmedProgress.has(mediaId) && !this.queuedReads) {
      this.setProgressEdit(id, null);
      return true;
    }
    let saved = false;
    const generation = this.generation;
    const sameSession = () =>
      this.generation === generation &&
      this.auth.status() === 'signedIn' &&
      this.auth.viewer()?.id === userId &&
      this.auth.accessToken() === token;
    let edit: ProgressEdit = { mediaId, pending: progress, status, message: `Saving to ${this.place()}…` };
    const current = () => this.progressEdits().get(id) === edit;
    this.setProgressEdit(id, edit);
    await new Promise((resolve) => setTimeout(resolve, 250));
    await this.run(async () => {
      if (!current()) return;
      if (!sameSession()) {
        this.setProgressEdit(id, null);
        return;
      }
      const cache = this.cache();
      const existing = cache?.entries.find((item) => item.id === id);
      if (!cache || cache.userId !== userId || existing?.media.id !== mediaId) {
        this.setProgressEdit(id, {
          mediaId,
          pending: null,
          problem: true,
          message: 'This title is no longer in your list. Refresh your list.',
        });
        return;
      }
      if (unchanged(existing) && !this.unconfirmedProgress.has(mediaId)) {
        this.setProgressEdit(id, null);
        saved = true;
        return;
      }
      const alreadyUnconfirmed = this.unconfirmedProgress.has(mediaId);
      const wasMarked = this.store.needsRefresh;
      let storageBlocked = false;
      const send: typeof fetch = async (url, init) => {
        if (!current() || !sameSession()) throw new Error('Episode change cancelled.');
        try {
          await this.store.markBeforeEdit();
        } catch (error) {
          storageBlocked = true;
          throw error;
        }
        if (!current() || !sameSession()) throw new Error('Episode change cancelled.');
        this.unconfirmedProgress.add(mediaId);
        return this.fetchFn(url, init);
      };
      try {
        const confirmed = await saveProgress(
          token,
          id,
          progress,
          send,
          {
            onWait: (seconds) => {
              if (current() && sameSession()) {
                edit = { mediaId, pending: progress, status, message: `AniList is busy. Waiting ${seconds} s…` };
                this.setProgressEdit(id, edit);
              }
            },
          },
          status,
        );
        if (!sameSession()) return;
        if (confirmed.media.id !== existing.media.id) throw new Error('AniList returned a different title.');
        this.unconfirmedProgress.delete(mediaId);
        // The reply is the whole entry as AniList has it now, status included.
        this.reconcileReply(existing, confirmed);
        // Only this entry was checked, so the watermark stays where it was.
        await this.save({ ...cache, entries: cache.entries.map((item) => (item.id === id ? confirmed : item)) }, [
          mediaId,
        ]);
        saved = sameSession() && current();
        if (saved) onSaved?.({ before: existing, after: confirmed, sent: 'progress' });
      } catch (error) {
        if (!sameSession()) return;
        if (error instanceof RateLimitedError && !alreadyUnconfirmed) this.unconfirmedProgress.delete(mediaId);
        if (!wasMarked && this.store.needsRefresh && !this.hasUnconfirmed() && !this.unsavedMediaIds().size) {
          await this.store.clearMarker().catch(() => undefined); // If removal fails, the next launch rechecks.
        }
        if (!sameSession()) return;
        if (error instanceof UnauthorizedError) {
          await this.auth.expire();
        } else if (current()) {
          const message = storageBlocked
            ? 'No change was sent. Check device storage and try again.'
            : error instanceof RateLimitedError
              ? 'AniList is busy. Try again in a minute.'
              : 'Could not save the episode count. Try again or refresh your list.';
          this.setProgressEdit(id, { mediaId, pending: null, problem: true, message });
        }
      } finally {
        // A newer tap owns the edit now; a problem replaced it with its own message.
        if (current()) this.setProgressEdit(id, null);
      }
    });
    return saved;
  }

  /** The score to show: the newest choice while it is on its way, else what AniList confirmed. 0 is no score. */
  shownScore(entry: ListEntry): number {
    return this.scoreEdits().get(entry.id)?.pending ?? entry.score;
  }

  /**
   * Sets the score of one title (B1.1): a whole number 1–10, or 0 to take it away. Quick taps coalesce into one write
   * of the last choice, through the same serial queue and gate as the other edits. Resolves true once AniList holds
   * this score, false when it was not saved or a newer choice took over.
   */
  async changeScore(id: number, score: number, onSaved?: OnSaved): Promise<boolean> {
    const userId = this.auth.viewer()?.id;
    const token = this.auth.accessToken();
    const entry = this.cache()?.entries.find((item) => item.id === id);
    if (!entry || !userId || !token || this.cache()?.userId !== userId || this.auth.status() !== 'signedIn') {
      return false;
    }
    if (!Number.isInteger(score) || score < 0 || score > 10) return false;
    const mediaId = entry.media.id;
    if (entry.score === score && !this.unconfirmedScores.has(mediaId) && !this.queuedReads) {
      this.setScoreEdit(id, null);
      return true;
    }
    let saved = false;
    const generation = this.generation;
    const sameSession = () =>
      this.generation === generation &&
      this.auth.status() === 'signedIn' &&
      this.auth.viewer()?.id === userId &&
      this.auth.accessToken() === token;
    let edit: ScoreEdit = { mediaId, pending: score, message: `Saving to ${this.place()}…` };
    const current = () => this.scoreEdits().get(id) === edit;
    this.setScoreEdit(id, edit);
    await new Promise((resolve) => setTimeout(resolve, 250));
    await this.run(async () => {
      if (!current()) return;
      if (!sameSession()) {
        this.setScoreEdit(id, null);
        return;
      }
      const cache = this.cache();
      const existing = cache?.entries.find((item) => item.id === id);
      if (!cache || cache.userId !== userId || existing?.media.id !== mediaId) {
        this.setScoreEdit(id, {
          mediaId,
          pending: null,
          problem: true,
          message: 'This title is no longer in your list. Refresh your list.',
        });
        return;
      }
      if (existing.score === score && !this.unconfirmedScores.has(mediaId)) {
        this.setScoreEdit(id, null);
        saved = true;
        return;
      }
      const alreadyUnconfirmed = this.unconfirmedScores.has(mediaId);
      const wasMarked = this.store.needsRefresh;
      let storageBlocked = false;
      const send: typeof fetch = async (url, init) => {
        if (!current() || !sameSession()) throw new Error('Score change cancelled.');
        try {
          await this.store.markBeforeEdit();
        } catch (error) {
          storageBlocked = true;
          throw error;
        }
        if (!current() || !sameSession()) throw new Error('Score change cancelled.');
        this.unconfirmedScores.add(mediaId);
        return this.fetchFn(url, init);
      };
      try {
        const confirmed = await saveScore(token, id, score, send, {
          onWait: (seconds) => {
            if (current() && sameSession()) {
              edit = { mediaId, pending: score, message: `AniList is busy. Waiting ${seconds} s…` };
              this.setScoreEdit(id, edit);
            }
          },
        });
        if (!sameSession()) return;
        if (confirmed.media.id !== existing.media.id) throw new Error('AniList returned a different title.');
        this.unconfirmedScores.delete(mediaId);
        // The reply is the whole entry as AniList has it now, status and episodes included.
        this.reconcileReply(existing, confirmed);
        // Only this entry was checked, so the watermark stays where it was.
        await this.save({ ...cache, entries: cache.entries.map((item) => (item.id === id ? confirmed : item)) }, [
          mediaId,
        ]);
        saved = sameSession() && current();
        if (saved) onSaved?.({ before: existing, after: confirmed, sent: 'score' });
      } catch (error) {
        if (!sameSession()) return;
        if (error instanceof RateLimitedError && !alreadyUnconfirmed) this.unconfirmedScores.delete(mediaId);
        if (!wasMarked && this.store.needsRefresh && !this.hasUnconfirmed() && !this.unsavedMediaIds().size) {
          await this.store.clearMarker().catch(() => undefined); // If removal fails, the next launch rechecks.
        }
        if (!sameSession()) return;
        if (error instanceof UnauthorizedError) {
          await this.auth.expire();
        } else if (current()) {
          const message = storageBlocked
            ? 'No change was sent. Check device storage and try again.'
            : error instanceof RateLimitedError
              ? 'AniList is busy. Try again in a minute.'
              : 'Could not save the score. Try again or refresh your list.';
          this.setScoreEdit(id, { mediaId, pending: null, problem: true, message });
        }
      } finally {
        // A newer choice owns the edit now; a problem replaced it with its own message.
        if (current()) this.setScoreEdit(id, null);
      }
    });
    return saved;
  }

  /**
   * Undo (B1.6): puts back the values one change altered, in one write through the same queue and gate. `after` is the
   * entry as that change left it: when it has other values by now, nothing is sent. A newer tap does not cancel this
   * write, as it sets only one of the values; its own write follows. What AniList did not take is written once more.
   * `problem` is for the user, on the card too.
   */
  async restore(after: ListEntry, old: Partial<EntryValues>): Promise<{ done: boolean; problem?: string }> {
    const userId = this.auth.viewer()?.id;
    const token = this.auth.accessToken();
    if (!userId || !token || this.cache()?.userId !== userId || this.auth.status() !== 'signedIn') {
      return { done: false };
    }
    const id = after.id;
    const mediaId = after.media.id;
    const generation = this.generation;
    const sameSession = () =>
      this.generation === generation &&
      this.auth.status() === 'signedIn' &&
      this.auth.viewer()?.id === userId &&
      this.auth.accessToken() === token;
    /** On its way, the card shows each value as it will be again, until a newer tap on the same value. */
    const show = (message: string) => {
      const edit = { mediaId, message };
      if (old.progress !== undefined) this.setProgressEdit(id, { ...edit, pending: old.progress });
      if (old.status) this.setStatusEdit(id, { ...edit, pending: old.status, undo: true });
      if (old.score !== undefined) this.setScoreEdit(id, { ...edit, pending: old.score });
      return this.editsOf(id);
    };
    let shown = show(`Saving to ${this.place()}…`);
    const untouched = () => this.editsOf(id).every((edit, i) => edit === shown[i]);
    let done = false;
    let problem: string | undefined;
    // Counted as a read: until it ends, a tap on the value shown now cannot be taken as "nothing to change".
    await this.runRead(async () => {
      if (!sameSession()) return;
      const before = this.cache()?.entries.find((item) => item.id === id);
      if (!before || !sameValues(before, after)) {
        problem = 'This title was changed elsewhere meanwhile, so nothing was undone.';
        return;
      }
      const wasMarked = this.store.needsRefresh;
      let storageBlocked = false;
      let partly = false;
      const send: typeof fetch = async (url, init) => {
        if (!sameSession()) throw new Error('Undo cancelled.');
        try {
          await this.store.markBeforeEdit();
        } catch (error) {
          storageBlocked = true;
          throw error;
        }
        if (!sameSession()) throw new Error('Undo cancelled.');
        if (old.progress !== undefined) this.unconfirmedProgress.add(mediaId);
        if (old.status) this.unconfirmedWrites.set(mediaId, before.status);
        if (old.score !== undefined) this.unconfirmedScores.add(mediaId);
        return this.fetchFn(url, init);
      };
      /** Whether AniList's reply has all the old values, once the list has the reply. */
      const write = async (values: Partial<EntryValues>) => {
        const confirmed = await saveValues(token, id, values, send, {
          onWait: (seconds) => {
            if (sameSession() && untouched()) shown = show(`AniList is busy. Waiting ${seconds} s…`);
          },
        });
        const cache = this.cache();
        if (!sameSession() || !cache) throw new Error('Undo cancelled.');
        if (confirmed.media.id !== mediaId) throw new Error('AniList returned a different title.');
        this.reconcileReply(before, confirmed);
        // Only this entry was checked, so the watermark stays where it was.
        await this.save({ ...cache, entries: cache.entries.map((item) => (item.id === id ? confirmed : item)) }, [
          mediaId,
        ]);
        partly = true;
        return sameValues(confirmed, { ...confirmed, ...old });
      };
      try {
        // At its last episode AniList can mark the title Completed, with today's date, whatever it was sent (4.5). The
        // other values then go once more, without the episode.
        const { progress: _, score: __, ...rest } = old;
        done = (await write(old)) || (await write(rest));
        if (!done) problem = 'AniList did not take all of it back. Check the status and the dates of this title there.';
      } catch (error) {
        if (!sameSession()) return;
        if (error instanceof RateLimitedError) {
          // Nothing was saved, and the change before this one was confirmed.
          this.unconfirmedProgress.delete(mediaId);
          this.unconfirmedWrites.delete(mediaId);
          this.unconfirmedScores.delete(mediaId);
        }
        if (!wasMarked && this.store.needsRefresh && !this.hasUnconfirmed() && !this.unsavedMediaIds().size) {
          await this.store.clearMarker().catch(() => undefined); // If removal fails, the next launch rechecks.
        }
        if (!sameSession()) return;
        if (error instanceof UnauthorizedError) {
          await this.auth.expire();
          return;
        }
        problem = partly
          ? 'Only a part was undone. Check this title and change the rest by hand.'
          : storageBlocked
            ? 'Nothing was undone. Check device storage, then change it by hand.'
            : error instanceof RateLimitedError
              ? 'AniList is busy, so it was not undone. Change it by hand in a minute.'
              : 'Could not confirm the undo. Check this title and change it by hand, or refresh your list.';
      }
    });
    // A newer tap owns what the card shows of its value now. A problem shows on the first of the old values.
    let failed = problem && sameSession() ? { mediaId, pending: null, problem: true, message: problem } : null;
    const [progress, status, score] = this.editsOf(id).map((edit, i) => edit === shown[i]);
    if (old.progress !== undefined) {
      if (progress) this.setProgressEdit(id, failed);
      failed = null;
    }
    if (old.status) {
      if (status) this.setStatusEdit(id, failed);
      failed = null;
    }
    if (old.score !== undefined && score) this.setScoreEdit(id, failed);
    return { done, problem };
  }

  private editsOf(id: number): (ProgressEdit | StatusEdit | undefined)[] {
    return [this.progressEdits().get(id), this.statusEdits().get(id), this.scoreEdits().get(id)];
  }

  /**
   * Adds an anime found in the search with a status (task 4.1). One write, through the same queue and gate as the
   * other edits; an anime already in the list changes its status instead. Until AniList answers, the anime cannot
   * be added a second time.
   */
  async addToList(media: Media, status: ListStatus): Promise<void> {
    const mediaId = media.id;
    const listed = this.entries()?.find((item) => item.media.id === mediaId);
    if (listed) return this.changeStatus(listed.id, status);
    const userId = this.auth.viewer()?.id;
    const token = this.auth.accessToken();
    if (!userId || !token || this.cache()?.userId !== userId || this.auth.status() !== 'signedIn') return;
    if (this.addEdits().get(mediaId)?.pending) return;
    const generation = this.generation;
    const sameSession = () =>
      this.generation === generation &&
      this.auth.status() === 'signedIn' &&
      this.auth.viewer()?.id === userId &&
      this.auth.accessToken() === token;
    this.setAddEdit(mediaId, { pending: status, message: `Adding to ${this.place()}…` });
    let addedMeanwhile: ListEntry | undefined;
    await this.run(async () => {
      const cache = this.cache();
      if (!sameSession() || !cache || cache.userId !== userId) {
        this.setAddEdit(mediaId, null);
        return;
      }
      // A refresh queued before this write may have brought the anime in already.
      addedMeanwhile = cache.entries.find((item) => item.media.id === mediaId);
      if (addedMeanwhile) {
        this.setAddEdit(mediaId, null);
        return;
      }
      const wasMarked = this.store.needsRefresh;
      let storageBlocked = false;
      let dispatched = false;
      const send: typeof fetch = async (url, init) => {
        if (!sameSession()) throw new Error('Add cancelled.');
        try {
          await this.store.markBeforeEdit();
        } catch (error) {
          storageBlocked = true;
          throw error;
        }
        if (!sameSession()) throw new Error('Add cancelled.');
        dispatched = true;
        return this.fetchFn(url, init);
      };
      try {
        const added = await addEntry(token, mediaId, status, send, {
          onWait: (seconds) => {
            if (sameSession()) {
              this.setAddEdit(mediaId, { pending: status, message: `AniList is busy. Waiting ${seconds} s…` });
            }
          },
        });
        if (!sameSession()) return;
        // Only this entry was checked, so the watermark stays where it was.
        await this.save({ ...cache, entries: [...cache.entries.filter((item) => item.media.id !== mediaId), added] }, [
          mediaId,
        ]);
        if (sameSession())
          this.setAddEdit(mediaId, {
            pending: null,
            message: `Added to ${isDemo(userId) ? 'the demo' : 'your AniList'} list.`,
          });
      } catch (error) {
        if (!sameSession()) return;
        // A sent write whose answer was lost may still have been saved: keep the marker, so the next start
        // fetches the whole list. A cancelled send, a 429 or a 401 changed nothing.
        const unchanged = !dispatched || error instanceof RateLimitedError || error instanceof UnauthorizedError;
        if (
          unchanged &&
          !wasMarked &&
          this.store.needsRefresh &&
          !this.hasUnconfirmed() &&
          !this.unsavedMediaIds().size
        ) {
          await this.store.clearMarker().catch(() => undefined); // If removal fails, the next launch rechecks.
        }
        if (!sameSession()) return;
        if (error instanceof UnauthorizedError) {
          this.setAddEdit(mediaId, null);
          await this.auth.expire();
          return;
        }
        const message = storageBlocked
          ? 'Nothing was sent. Check device storage and try again.'
          : error instanceof RateLimitedError
            ? 'AniList is busy. Try again in a minute.'
            : unchanged
              ? 'Could not add this anime. Try again.'
              : 'Could not confirm the add. Pull down on your list to refresh it before trying again.';
        this.setAddEdit(mediaId, { pending: null, problem: true, message });
      }
    });
    if (addedMeanwhile && addedMeanwhile.status !== status && sameSession()) {
      await this.changeStatus(addedMeanwhile.id, status);
    }
  }

  /** Where a change goes, for the messages: nothing of the demo is sent to AniList (6.4 Β). */
  private place(): string {
    return isDemo(this.auth.viewer()?.id) ? 'the demo' : 'AniList';
  }

  private setAddEdit(mediaId: number, edit: AddEdit | null): void {
    this.addEdits.update((edits) => {
      const next = new Map(edits);
      if (edit) next.set(mediaId, edit);
      else next.delete(mediaId);
      return next;
    });
  }

  private setProgressEdit(id: number, edit: ProgressEdit | null): void {
    this.progressEdits.update((edits) => {
      const next = new Map(edits);
      if (edit) next.set(id, edit);
      else next.delete(id);
      return next;
    });
  }

  private setScoreEdit(id: number, edit: ScoreEdit | null): void {
    this.scoreEdits.update((edits) => {
      const next = new Map(edits);
      if (edit) next.set(id, edit);
      else next.delete(id);
      return next;
    });
  }

  /** A sent write may have reached AniList without its reply: the next start must fetch the whole list. */
  private hasUnconfirmed(): boolean {
    return this.unconfirmedWrites.size > 0 || this.unconfirmedProgress.size > 0 || this.unconfirmedScores.size > 0;
  }

  private setStatusEdit(id: number, edit: StatusEdit | null): void {
    this.statusEdits.update((edits) => {
      const next = new Map(edits);
      if (edit) next.set(id, edit);
      else next.delete(id);
      return next;
    });
  }

  /**
   * Signed in: show the saved list at once, then fetch it again if it is missing, 30 days old or someone else's,
   * or else check it for changes if the last check was 15 minutes ago or more.
   */
  async sync(viewerId: number | null, now = Date.now()): Promise<void> {
    const generation = this.generation;
    const sessionId = this.auth.sessionId();
    await this.runRead(async () => {
      if (generation !== this.generation || sessionId !== this.auth.sessionId()) return;
      let cache = this.cache();
      if (!this.loaded) {
        const saved = await this.store.read();
        if (generation !== this.generation || sessionId !== this.auth.sessionId()) return;
        const sameOwner = viewerId !== null && saved?.userId === viewerId;
        const sameSession = !!sessionId && saved?.sessionId === sessionId;
        cache = sameOwner || (viewerId === null && sameSession) ? saved : null;
        this.loaded = cache !== null || viewerId !== null;
        if (cache && sameOwner && !sameSession) {
          cache = { ...cache, sessionId };
          await this.save(cache, []);
        } else {
          this.show(cache);
        }
        if (saved && !cache && viewerId !== null) await this.store.delete();
      }
      if (viewerId === null) {
        if (!cache && this.store.needsRefresh) this.message.set('Reconnect and refresh to restore your offline list.');
        return;
      }
      if (cache && cache.userId !== viewerId) {
        this.unconfirmedWrites.clear();
        this.unconfirmedProgress.clear();
        this.unconfirmedScores.clear();
        this.statusEdits.set(new Map());
        this.addEdits.set(new Map());
        this.progressEdits.set(new Map());
        this.scoreEdits.set(new Map());
        this.unsavedMediaIds.set(new Set());
        this.show(null);
        cache = null;
        await this.store.delete();
      }
      // Keep the name the list shows offline up to date, at once (G4 improvements, point 7). The saves above wait,
      // so check again that nobody signed out, and build on the list as it is now, with any edit saved meanwhile.
      if (generation !== this.generation || sessionId !== this.auth.sessionId()) return;
      const userName = this.viewerName(viewerId);
      const current = this.cache();
      if (cache && current?.userId === viewerId && userName && current.userName !== userName) {
        cache = { ...current, userName };
        await this.save(cache, []);
      }
      const age = cache ? now - cache.fetchedAt : Infinity;
      if (age >= LIST_TTL_MS || age < 0) {
        await this.fetchAndSave(viewerId, now, generation);
        return;
      }
      const sinceCheck = now - (this.cache()?.checkedAt ?? 0);
      if (sinceCheck >= CHANGES_INTERVAL_MS || sinceCheck < 0) {
        await this.checkChanges(viewerId, now, generation);
      }
    });
  }

  /** Sign-out: forget the list on this device. */
  async clear(): Promise<void> {
    this.generation++;
    this.unconfirmedWrites.clear();
    this.unconfirmedProgress.clear();
    this.unconfirmedScores.clear();
    this.statusEdits.set(new Map());
    this.addEdits.set(new Map());
    this.progressEdits.set(new Map());
    this.scoreEdits.set(new Map());
    this.unsavedMediaIds.set(new Set());
    this.loaded = false;
    this.show(null);
    this.message.set(null);
    // Queued, so a refresh that is saving right now cannot write the file back after it is deleted. A refresh
    // waiting for AniList's limit delays the delete by up to 60 s; the list is off the screen at once.
    await this.run(() => this.store.delete());
  }

  /**
   * After a sign-out: deletes the saved list, and throws when it is still on the phone (6.2). Both deletes are queued
   * at once, so the list of a sign-in made while they wait is saved after them, never deleted by them (review of #29).
   */
  async deleteSaved(): Promise<void> {
    await Promise.all([this.clear(), this.run(() => this.store.deleteAll())]);
  }

  /** One job at a time; a second call waits for the first and then runs. */
  private async run(job: () => Promise<void>): Promise<void> {
    const next = this.running.then(job);
    this.running = next.catch(() => undefined);
    await next;
  }

  /** Until earlier reads finish, the displayed status cannot safely cancel a newer choice. */
  private async runRead(job: () => Promise<void>): Promise<void> {
    this.queuedReads++;
    try {
      await this.run(job);
    } finally {
      this.queuedReads--;
    }
  }

  /**
   * `generation` is taken when the job was asked for, so a sign-out in between cancels it.
   * `userAsked` (pull-to-refresh): say how long AniList asks to wait, and on 429 try once more.
   */
  private async fetchAndSave(userId: number, now: number, generation: number, userAsked = false): Promise<void> {
    const token = this.auth.accessToken(now);
    if (!token || generation !== this.generation) {
      return;
    }
    const sessionId = this.auth.sessionId();
    this.refreshing.set(true);
    this.message.set(null);
    try {
      // Only what the user asked for says it is waiting; a refresh on start or resume stays quiet.
      const onWait = (seconds: number) => {
        if (generation === this.generation) {
          this.message.set(`AniList is busy. Waiting ${seconds} s…`);
        }
      };
      const options = userAsked ? { retry: true, onWait } : {};
      const entries = await fetchList(token, userId, this.fetchFn, undefined, options);
      if (generation !== this.generation || sessionId !== this.auth.sessionId()) return;
      const list: CachedList = {
        version: CACHE_VERSION,
        sessionId,
        userId,
        userName: this.viewerName(userId) ?? this.savedName(userId),
        fetchedAt: now,
        checkedAt: now,
        watermark: highest(entries, 0),
        entries,
      };
      this.loaded = true;
      this.message.set(null);
      const editedMediaIds = this.reconcileStatusEdits(entries, true);
      await this.save(list, editedMediaIds);
    } catch (error) {
      await this.fail(error, generation);
    } finally {
      this.refreshing.set(false);
    }
  }

  /**
   * Asks AniList only for the entries changed since the last one seen, and puts them into the saved list.
   * The user did not ask for it, so a failure stays quiet (the next start or resume tries again); 401 still signs out.
   */
  private async checkChanges(userId: number, now: number, generation: number): Promise<void> {
    const cache = this.cache();
    const token = this.auth.accessToken(now);
    if (!cache || !token || generation !== this.generation) {
      return;
    }
    this.refreshing.set(true);
    try {
      const changed = await fetchChanges(token, userId, cache.watermark, this.fetchFn);
      if (generation !== this.generation || this.cache() !== cache) {
        return; // Signed out meanwhile.
      }
      if (changed !== null) {
        // By media: an anime removed and added again on the site comes back as a new entry id.
        const byMedia = new Map(cache.entries.map((e) => [e.media.id, e]));
        for (const entry of changed) {
          byMedia.set(entry.media.id, entry);
        }
        const editedMediaIds = this.reconcileStatusEdits(changed);
        const watermark = highest(changed, cache.watermark);
        this.message.set(null);
        const userName = this.viewerName(userId) ?? this.savedName(userId);
        await this.save(
          { ...cache, userName, checkedAt: now, watermark, entries: [...byMedia.values()] },
          editedMediaIds,
        );
        return;
      }
    } catch (error) {
      if (error instanceof UnauthorizedError && generation === this.generation) {
        await this.auth.expire();
      }
      return;
    } finally {
      this.refreshing.set(false);
    }
    // More than 10 pages of changes: the whole list is cheaper.
    await this.fetchAndSave(userId, now, generation);
  }

  /** The signed-in user's name, if it belongs to this list's owner. */
  private viewerName(userId: number): string | undefined {
    const viewer = this.auth.viewer();
    return viewer?.id === userId && viewer.name ? viewer.name : undefined;
  }

  /** The name saved with this owner's list, kept when AniList has not given it again. */
  private savedName(userId: number): string | undefined {
    const cache = this.cache();
    return cache?.userId === userId ? cache.userName : undefined;
  }

  /**
   * The reply to one write carries the whole entry. It must not hide that another change of the title did not arrive: a
   * problem with the status, the episodes or the score stays while that value is what it was (1amndjnv06t).
   */
  private reconcileReply(before: ListEntry, after: ListEntry): void {
    const id = before.id;
    const status = this.statusEdits().get(id);
    const progress = this.progressEdits().get(id);
    const score = this.scoreEdits().get(id);
    this.reconcileStatusEdits([after]);
    if (status?.problem && after.status === before.status) this.setStatusEdit(id, status);
    if (progress?.problem && after.progress === before.progress) this.setProgressEdit(id, progress);
    if (score?.problem && after.score === before.score) this.setScoreEdit(id, score);
  }

  /** A read confirms the server state. Keep newer taps and feedback for any titles the read did not cover. */
  private reconcileStatusEdits(entries: readonly ListEntry[], fullList = false): number[] {
    if (!this.hasUnconfirmed() && !this.statusEdits().size && !this.progressEdits().size && !this.scoreEdits().size) {
      return [];
    }
    const checked = new Map(entries.map((entry) => [entry.media.id, entry]));
    const changedMediaIds = new Set<number>();
    // A read shows whether a sent episode count or score arrived; the device copy must keep what it shows.
    for (const unconfirmed of [this.unconfirmedProgress, this.unconfirmedScores]) {
      for (const mediaId of unconfirmed) {
        if (checked.has(mediaId)) changedMediaIds.add(mediaId);
        if (fullList || checked.has(mediaId)) unconfirmed.delete(mediaId);
      }
    }
    for (const values of [this.progressEdits, this.scoreEdits]) {
      values.update(
        (edits) =>
          new Map([...edits].filter(([, edit]) => edit.pending !== null || (!fullList && !checked.has(edit.mediaId)))),
      );
    }
    for (const [mediaId, before] of this.unconfirmedWrites) {
      const after = checked.get(mediaId);
      if (after && after.status !== before) changedMediaIds.add(mediaId);
      if (fullList || after) this.unconfirmedWrites.delete(mediaId);
    }
    // A read can satisfy a pending tap before dispatch. Only count a change to the same list entry.
    const edits = this.statusEdits();
    for (const before of this.cache()?.entries ?? []) {
      const after = checked.get(before.media.id);
      const edit = edits.get(before.id);
      if (
        after?.id === before.id &&
        after.status !== before.status &&
        edit?.mediaId === before.media.id &&
        edit.pending === after.status
      ) {
        this.confirmedPendingEdits.add(edit);
        changedMediaIds.add(before.media.id);
      }
    }
    this.statusEdits.update(
      (edits) =>
        new Map([...edits].filter(([, edit]) => edit.pending !== null || (!fullList && !checked.has(edit.mediaId)))),
    );
    return [...changedMediaIds];
  }

  private async save(list: CachedList, editedMediaIds: readonly number[]): Promise<void> {
    this.show(list);
    try {
      await this.store.write(list, this.hasUnconfirmed());
      if (this.cache() === list && this.unsavedMediaIds().size) this.unsavedMediaIds.set(new Set());
    } catch {
      if (this.cache() === list && editedMediaIds.length) {
        try {
          await this.store.invalidate();
        } catch {
          if (this.cache() === list)
            this.message.set('Device storage is unavailable. Reconnect and refresh your list.');
        }
        if (this.cache() === list) this.unsavedMediaIds.update((ids) => new Set([...ids, ...editedMediaIds]));
      } else if (this.cache() === list && this.store.needsRefresh && !this.unsavedMediaIds().size) {
        this.message.set('Could not save the refreshed list on this device. Pull down to try again.');
      }
    }
  }

  private async fail(error: unknown, generation: number): Promise<void> {
    if (generation !== this.generation) {
      return;
    }
    if (error instanceof UnauthorizedError) {
      await this.auth.expire();
    } else if (error instanceof RateLimitedError) {
      this.message.set('AniList is busy right now. Try again in a minute.');
    } else {
      this.message.set(
        this.cache()
          ? 'Could not update your list. Showing the saved copy.'
          : 'Could not load your list. Pull down to try again.',
      );
    }
  }

  private show(list: CachedList | null): void {
    this.cache.set(list);
    this.fetchedAt.set(list?.fetchedAt ?? null);
    this.checkedAt.set(list?.checkedAt ?? null);
  }
}

/** The newest AniList `updatedAt` among the entries, or `floor` if none is newer. */
function highest(entries: ListEntry[], floor: number): number {
  return entries.reduce((max, e) => Math.max(max, e.updatedAt), floor);
}
