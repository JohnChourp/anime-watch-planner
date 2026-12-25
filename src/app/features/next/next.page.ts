import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  ActionSheetController,
  AlertController,
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonModal,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';

import { isDemo } from '../../core/demo/demo-session';
import type { ListEntry } from '../../core/list/anilist-list';
import { groupFranchises, type ContentRole, type Franchise } from '../../core/list/franchise';
import { ListService, type OnSaved } from '../../core/list/list.service';
import { ContentMarksService, type ContentMark } from '../../core/next/content-marks.service';
import { DeferralService, fromDay } from '../../core/next/deferral.service';
import {
  FeedbackService,
  NOT_NOW_DAYS,
  type FeedbackPlace,
  type FeedbackWhere,
} from '../../core/next/feedback.service';
import { buildNextView, dayLabel, lengthLabel, MOOD_LABELS, titleLabels } from '../../core/next/next-view';
import {
  arrangeFranchise,
  recommend,
  type LeftOutItem,
  type PlanPiece,
  type Suggestion,
} from '../../core/next/recommend';
import { DEFAULT_RULE_SETTINGS, type Deferral, type RuleSettings } from '../../core/next/rule-settings';
import { RuleSettingsService } from '../../core/next/rule-settings.service';
import { ScreenTitleDirective, windowRole } from '../../shared/screen-title.directive';
import { UndoService } from '../../shared/undo.service';

const KIND_LABELS: Record<Suggestion['kind'], string> = {
  new: 'New',
  continue: 'Continue',
  rewatch: 'Rewatch + new',
};

/** Content roles (task 5.9) as the page names them. */
const ROLE_LABELS: Record<ContentRole, string> = {
  main: 'Main story',
  side: 'Side story',
  recap: 'Recap',
  filler: 'Filler',
  uncertain: 'Uncertain',
};
const MARK_CHOICES: readonly ContentMark[] = ['main', 'side', 'recap', 'filler'];
/** The picker's value that gives a piece back to AniList. */
const ANILIST = 'anilist';

/** A piece whose role can be shown and changed: a movie, OVA, special, or anything the user marked. */
interface RolePiece {
  mediaId: number;
  title: string;
  role: ContentRole | null;
  marked: boolean;
}

/** One piece in the deferral sheet: its place in the user's order, and whether the plan skips it. */
interface EditorPiece {
  mediaId: number;
  title: string;
  format: string | null;
  missing: boolean;
  role: ContentRole | null;
  marked: boolean;
  /** In the list, not finished or dropped, and out in full: a piece the engine would hold in Waiting or suggest. A piece
   * not out yet or still airing goes to Coming or Airing weekly instead, where there is no Edit (AV-1, AV-2). A recap or
   * filler is left out of the plan (CT-1), so it never counts (review of #19). */
  open: boolean;
  /** Open by its list status alone, whatever its role: `open` again when a mark gives it back to the plan. */
  listedOpen: boolean;
  skip: boolean;
}

const OPEN_STATUSES = new Set(['CURRENT', 'PLANNING', 'PAUSED']);
/** CT-1: a piece the plan leaves out is never one still to watch (review of #19). */
const leftOutRole = (role: ContentRole | null, settings: Readonly<RuleSettings>) =>
  settings.skipRecaps && (role === 'recap' || role === 'filler');
const NOT_OUT = new Set(['NOT_YET_RELEASED', 'RELEASING']);

/** The deferral sheet (task 5.7) of one franchise. */
interface Editor {
  franchiseKey: number;
  /** The franchise's deferrals now saved; Save replaces them, Remove deletes them. */
  existing: Deferral[];
  /** The anime the new deferral is saved on. */
  mediaId: number;
  title: string;
  /** YYYY-MM-DD, as the date field gives it. */
  day: string;
  pieces: EditorPiece[];
}

/**
 * "What next" (task 5.5, with the Waiting, Coming and Cleanup lists of 5.2): the rules of the old suggestion prompt,
 * run on the device over the user's own list. Deferrals (DF-1, task 5.7) are added and changed here.
 */
@Component({
  selector: 'app-next',
  templateUrl: 'next.page.html',
  styleUrls: ['next.page.scss', 'deferral-sheet.scss', 'content-role.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonHeader,
    IonToolbar,
    IonButtons,
    IonBackButton,
    IonButton,
    IonTitle,
    IonContent,
    IonModal,
    RouterLink,
    ScreenTitleDirective,
  ],
})
export class NextPage {
  protected readonly windowRole = windowRole();
  protected readonly list = inject(ListService);
  /** The demo's anime are made up (6.4 Β), so the page does not credit AniList for them. */
  protected readonly dataFrom = computed(() =>
    isDemo(this.list.userId()) ? 'made-up demo data' : 'data from AniList',
  );
  protected readonly deferralService = inject(DeferralService);
  protected readonly marksService = inject(ContentMarksService);
  /** The user's values for the configurable rules (task 5.6); the operator's defaults until changed. */
  protected readonly rules = inject(RuleSettingsService);
  /** "Not now", "Not interested" and "Already watched" (FB-1, task 5.8). */
  protected readonly feedback = inject(FeedbackService);
  private readonly alerts = inject(AlertController);
  private readonly sheets = inject(ActionSheetController);
  private readonly undo = inject(UndoService);
  /** Today's real date (IN-4), taken again each time the page opens, so a date that passed unlocks its item. */
  private readonly today = signal(new Date());
  private readonly franchises = computed(() => {
    const entries = this.list.entries();
    return new Map<number, Franchise>(entries ? groupFranchises(entries).map((f) => [f.key, f]) : []);
  });
  /** The user's values for the configurable rules (task 5.6), the operator's defaults until changed. */
  protected readonly view = computed(() => {
    const entries = this.list.entries();
    const deferrals = this.deferralService.deferrals();
    const marks = this.marksService.marks();
    const settings = this.rules.settings();
    const hidden = this.feedback.hidden();
    return entries && deferrals && marks && settings && hidden
      ? buildNextView(recommend(entries, this.today(), settings, deferrals, marks, hidden))
      : null;
  });
  private readonly labels = computed(() => {
    const view = this.view();
    if (!view) return new Map<number, string>();
    return titleLabels([
      ...(view.main ? [view.main.entry] : []),
      ...view.alternatives.map((alt) => alt.suggestion.entry),
      ...view.more.map((s) => s.entry),
      ...view.waiting.map((item) => item.entry),
      ...view.coming.map((item) => item.entry),
      ...view.airing,
      ...view.cleanup.map((item) => item.entry),
      ...view.hidden.map((item) => item.entry),
    ]);
  });
  /** Each franchise's saved deferrals, looked up once per change rather than once per row. */
  private readonly deferralsByFranchise = computed(() => {
    const byMedia = new Map<number, number>();
    for (const franchise of this.franchises().values()) {
      for (const item of franchise.items) byMedia.set(item.mediaId, franchise.key);
    }
    const result = new Map<number, Deferral[]>();
    for (const deferral of this.deferralService.deferrals() ?? []) {
      const key = byMedia.get(deferral.mediaId);
      if (key !== undefined) result.set(key, [...(result.get(key) ?? []), deferral]);
    }
    return result;
  });
  protected readonly editor = signal<Editor | null>(null);
  protected readonly saving = signal(false);
  protected readonly message = signal<string | null>(null);
  /** A mark that could not be saved, said on the page (task 5.9). */
  protected readonly markError = signal<string | null>(null);
  /** Feedback that could not be saved, here or on AniList (task 5.8). */
  protected readonly feedbackError = signal<string | null>(null);
  /** Skipping every piece still to watch would leave the deferral nowhere on the page to edit it (review of #18). */
  protected readonly skipsAll = computed(() => {
    const open = this.editor()?.pieces.filter((piece) => piece.open) ?? [];
    return open.length > 0 && open.every((piece) => piece.skip);
  });
  protected readonly canSave = computed(() => {
    const editor = this.editor();
    return !!editor && !!fromDay(editor.day) && !this.skipsAll() && !this.saving();
  });
  protected readonly moodLabels = MOOD_LABELS;
  protected readonly kindLabels = KIND_LABELS;
  protected readonly dayLabel = dayLabel;
  protected readonly lengthLabel = lengthLabel;
  protected readonly roleLabels = ROLE_LABELS;

  ionViewWillEnter(): void {
    this.today.set(new Date());
    this.deferralService.retry();
    this.marksService.retry();
    this.rules.retry();
    this.feedback.retry();
    this.markError.set(null);
    this.feedbackError.set(null);
  }

  /** The menu of FB-1 (decision Α): "Not now", "Not interested", "Already watched". */
  protected async notForMe(s: Suggestion, place: FeedbackPlace): Promise<void> {
    const title = this.title(s.entry);
    const sheet = await this.sheets.create({
      header: title,
      buttons: [
        { text: `Not now (${NOT_NOW_DAYS} days)`, data: 'not-now' },
        { text: 'Not interested', data: 'not-interested' },
        { text: 'Already watched', data: 'already-watched' },
        { text: 'Cancel', role: 'cancel' },
      ],
    });
    // Where it stood now, before the page can change under the open menu (review of #21).
    const where: FeedbackWhere = {
      place,
      rank: this.rankOf(s),
      // B3.4: what the suggestion was, so the exported log can be read by kind.
      kind: s.kind,
      ...(s.unlockedBy ? { unlockedBy: s.unlockedBy } : {}),
      ownSettings: this.rules.custom(),
    };
    await sheet.present();
    const { data } = await sheet.onDidDismiss();
    this.feedbackError.set(null);
    if (data === 'already-watched') return this.alreadyWatched(s, title, where);
    if (data !== 'not-now' && data !== 'not-interested') return;
    try {
      await this.feedback.hide(data, s.entry.media.id, this.franchiseIds(s.franchiseKey), where);
    } catch {
      this.feedbackError.set('Could not save this on the device. Try again.');
    }
  }

  /** Suggests a "Not now" or "Not interested" franchise again. */
  protected async suggestAgain(entry: ListEntry, franchiseKey: number): Promise<void> {
    this.feedbackError.set(null);
    try {
      await this.feedback.undo(entry.media.id, this.franchiseIds(franchiseKey));
    } catch {
      this.feedbackError.set('Could not save this on the device. Try again.');
    }
  }

  /** Decision Δ: asks, then marks the suggested anime Completed on AniList; the press is logged on the device. */
  private async alreadyWatched(s: Suggestion, title: string, where: FeedbackWhere): Promise<void> {
    const entry = s.entry;
    const episodes = entry.media.episodes;
    // With a known count the last episode goes with the status, as the +1 of the last episode does (review of #21).
    const atEnd = episodes != null && episodes > 0;
    const place = isDemo(this.list.userId()) ? 'in the demo' : 'on AniList';
    const alert = await this.alerts.create({
      header: 'Already watched?',
      message: atEnd
        ? `${title} becomes Completed ${place}, at episode ${episodes} of ${episodes}.`
        : `${title} becomes Completed ${place}.`,
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Mark Completed', role: 'confirm' },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    if (role !== 'confirm') return;
    const id = entry.id;
    const complete = async (onSaved: OnSaved) => {
      if (atEnd) await this.list.changeProgress(id, episodes, 'COMPLETED', onSaved);
      else await this.list.changeStatus(id, 'COMPLETED', onSaved);
      const saved = this.list.entries()?.find((item) => item.id === id);
      if (saved?.status !== 'COMPLETED' || (atEnd && saved.progress !== episodes)) {
        this.feedbackError.set(`${title} could not be marked Completed ${place}. Try again.`);
        return;
      }
      // AniList has the change; only the log is missing if this fails, so the page says nothing.
      await this.feedback.watched(entry.media.id, where).catch(() => undefined);
    };
    // Taken back (B1.6), the press is logged as undone. Nothing of this franchise is hidden, as it was suggested.
    await this.undo.track(title, complete, {
      undone: () => this.feedback.undo(entry.media.id, []).catch(() => undefined),
    });
  }

  /** Where the suggestion stood in the rules' order, 1 = best; null for a "Not now" one. */
  private rankOf(s: Suggestion): number | null {
    const index = this.view()?.ranked.indexOf(s) ?? -1;
    return index < 0 ? null : index + 1;
  }

  private franchiseIds(franchiseKey: number): number[] {
    return (
      this.franchises()
        .get(franchiseKey)
        ?.items.map((item) => item.mediaId) ?? []
    );
  }

  /** "Recap, not needed (AniList calls it a summary or compilation)", or "(you marked it filler)". */
  protected cleanupReason(item: LeftOutItem): string {
    const why = item.marked
      ? `you marked it ${item.role === 'recap' ? 'a recap' : 'filler'}`
      : 'AniList calls it a summary or compilation';
    return `${ROLE_LABELS[item.role]}, not needed (${why})`;
  }

  /** "Side story, from AniList. Change" or "Filler, your mark. Change": what the role button says it does. */
  protected roleAction(piece: Pick<RolePiece, 'title' | 'role' | 'marked'>): string {
    const role = piece.role ? ROLE_LABELS[piece.role] : 'No role';
    return `${piece.title}: ${role}, ${piece.marked ? 'your mark' : 'from AniList'}. Change`;
  }

  /** Asks what the piece is (task 5.9, decision Γ) and saves the answer on the device. */
  protected async changeRole(piece: RolePiece): Promise<void> {
    const alert = await this.alerts.create({
      header: 'What is this piece?',
      subHeader: piece.title,
      message: 'Recap and filler leave the plan and the episode count. Your mark beats AniList everywhere.',
      inputs: [
        ...MARK_CHOICES.map((mark) => ({
          type: 'radio' as const,
          label: ROLE_LABELS[mark],
          value: mark,
          checked: piece.marked && piece.role === mark,
        })),
        { type: 'radio' as const, label: "AniList's (no mark)", value: ANILIST, checked: !piece.marked },
      ],
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Save', role: 'confirm' },
      ],
    });
    await alert.present();
    const { role, data } = await alert.onDidDismiss();
    const value = (data as { values?: string } | undefined)?.values;
    if (role !== 'confirm' || !value) return;
    const mark = value === ANILIST ? null : (value as ContentMark);
    if (mark === (piece.marked ? piece.role : null)) return;
    this.markError.set(null);
    try {
      await this.marksService.set(piece.mediaId, mark);
      this.editor.update(
        (editor) =>
          editor && {
            ...editor,
            pieces: editor.pieces.map((p) =>
              p.mediaId === piece.mediaId ? this.remarked(p, mark ?? this.anilistRole(p.mediaId), !!mark) : p,
            ),
          },
      );
    } catch {
      this.markError.set('Could not save your mark on this device. Try again.');
    }
  }

  /** The role of a cleanup row, as the role button needs it. */
  protected leftOutPiece(item: LeftOutItem): RolePiece {
    return { mediaId: item.entry.media.id, title: this.title(item.entry), role: item.role, marked: item.marked };
  }

  protected planPiece(piece: PlanPiece): RolePiece {
    return { mediaId: piece.mediaId, title: this.pieceTitle(piece), role: piece.role, marked: piece.marked };
  }

  protected title(entry: ListEntry): string {
    return this.labels().get(entry.media.id) ?? `Anime #${entry.media.id}`;
  }

  protected pieceTitle(piece: Pick<PlanPiece, 'mediaId' | 'title'>): string {
    return piece.title.english || piece.title.romaji || `Anime #${piece.mediaId}`;
  }

  protected deferred(franchiseKey: number): boolean {
    return this.deferralsOf(franchiseKey).length > 0;
  }

  /** What a screen reader says on a Defer button: with the title, as several of them are on the page (B7.3). */
  protected deferName({ entry, franchiseKey }: Pick<Suggestion, 'entry' | 'franchiseKey'>): string {
    return `${this.deferred(franchiseKey) ? 'Edit deferral of' : 'Defer'} ${this.title(entry)}`;
  }

  /** Opens the sheet with the franchise's deferral, or a new one saved on `entry`. */
  protected openEditor(entry: ListEntry, franchiseKey: number): void {
    const franchise = this.franchises().get(franchiseKey);
    if (!franchise) return;
    const existing = this.deferralsOf(franchiseKey);
    const latest = existing.reduce<Deferral | undefined>(
      (last, d) => (!last || d.notBefore > last.notBefore ? d : last),
      undefined,
    );
    const skip = new Set(latest?.skip ?? []);
    const marks = this.marksService.marks() ?? new Map<number, ContentMark>();
    const settings = this.settings();
    // AniList's recaps are skipped anyway (CT-1), so the sheet does not offer them. A piece the user marked stays,
    // so the mark can be changed back here.
    const items = arrangeFranchise(franchise.items, latest && { ...latest, skip: [] }).filter(
      (item) => marks.has(item.mediaId) || !(item.role === 'recap' && settings.skipRecaps),
    );
    this.message.set(null);
    this.editor.set({
      franchiseKey,
      existing,
      mediaId: latest?.mediaId ?? entry.media.id,
      title: this.title(entry),
      day: latest ? latest.notBefore.toISOString().slice(0, 10) : '',
      pieces: items.map((item) => {
        const role = marks.get(item.mediaId) ?? item.role;
        const listed =
          !!item.entry && OPEN_STATUSES.has(item.entry.status) && !NOT_OUT.has(item.entry.media.status ?? '');
        return {
          mediaId: item.mediaId,
          title: this.pieceTitle(item),
          format: item.format,
          missing: !item.entry,
          role,
          marked: marks.has(item.mediaId),
          listedOpen: listed,
          open: listed && !leftOutRole(role, settings),
          skip: skip.has(item.mediaId),
        };
      }),
    });
  }

  protected closeEditor(): void {
    if (!this.saving()) this.editor.set(null);
  }

  /** The sheet cannot be dismissed while it saves; once it is gone, nothing of it stays open. */
  protected dismissed(): void {
    this.editor.set(null);
    this.message.set(null);
  }

  protected setDay(day: string): void {
    this.editor.update((editor) => editor && { ...editor, day });
  }

  protected move(index: number, step: -1 | 1): void {
    this.editor.update((editor) => {
      const to = index + step;
      if (!editor || to < 0 || to >= editor.pieces.length) return editor;
      const pieces = [...editor.pieces];
      [pieces[index], pieces[to]] = [pieces[to], pieces[index]];
      return { ...editor, pieces };
    });
  }

  protected toggleSkip(index: number): void {
    this.editor.update(
      (editor) =>
        editor && {
          ...editor,
          pieces: editor.pieces.map((piece, i) => (i === index ? { ...piece, skip: !piece.skip } : piece)),
        },
    );
  }

  protected async save(): Promise<void> {
    const editor = this.editor();
    const notBefore = editor && fromDay(editor.day);
    if (!editor || !notBefore || this.skipsAll() || this.saving()) return;
    const deferral: Deferral = {
      mediaId: editor.mediaId,
      notBefore,
      order: editor.pieces.map((piece) => piece.mediaId),
      skip: editor.pieces.filter((piece) => piece.skip).map((piece) => piece.mediaId),
    };
    await this.persist(() =>
      this.deferralService.put(
        deferral,
        editor.existing.map((d) => d.mediaId),
      ),
    );
  }

  protected async remove(): Promise<void> {
    const editor = this.editor();
    if (!editor?.existing.length || this.saving()) return;
    const alert = await this.alerts.create({
      header: 'Remove the deferral?',
      message: `${editor.title} goes back to the usual rules, and your order and skipped pieces are forgotten.`,
      buttons: [
        { text: 'Keep', role: 'cancel' },
        { text: 'Remove', role: 'destructive' },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    if (role !== 'destructive') return;
    await this.persist(() => this.deferralService.remove(editor.existing.map((d) => d.mediaId)));
  }

  private async persist(job: () => Promise<void>): Promise<void> {
    this.saving.set(true);
    this.message.set(null);
    try {
      await job();
      this.saving.set(false);
      this.editor.set(null);
    } catch {
      this.saving.set(false);
      this.message.set('Could not save on this device. Try again.');
    }
  }

  /** A sheet piece with its new role: a recap or filler is no longer one still to watch, and back again. */
  private remarked(piece: EditorPiece, role: ContentRole | null, marked: boolean): EditorPiece {
    return { ...piece, role, marked, open: piece.listedOpen && !leftOutRole(role, this.settings()) };
  }

  private settings(): Readonly<RuleSettings> {
    return this.rules.settings() ?? DEFAULT_RULE_SETTINGS;
  }

  private anilistRole(mediaId: number): ContentRole | null {
    for (const franchise of this.franchises().values()) {
      const item = franchise.items.find((i) => i.mediaId === mediaId);
      if (item) return item.role;
    }
    return null;
  }

  private deferralsOf(franchiseKey: number): Deferral[] {
    return this.deferralsByFranchise().get(franchiseKey) ?? [];
  }
}
