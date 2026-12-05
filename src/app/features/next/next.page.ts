import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import {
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

import type { ListEntry } from '../../core/list/anilist-list';
import { groupFranchises, type Franchise } from '../../core/list/franchise';
import { ListService } from '../../core/list/list.service';
import { DeferralService, fromDay } from '../../core/next/deferral.service';
import { buildNextView, dayLabel, lengthLabel, MOOD_LABELS, titleLabels } from '../../core/next/next-view';
import { arrangeFranchise, recommend, type PlanPiece, type Suggestion } from '../../core/next/recommend';
import { DEFAULT_RULE_SETTINGS, type Deferral } from '../../core/next/rule-settings';

const KIND_LABELS: Record<Suggestion['kind'], string> = {
  new: 'New',
  continue: 'Continue',
  rewatch: 'Rewatch + new',
};

/** One piece in the deferral sheet: its place in the user's order, and whether the plan skips it. */
interface EditorPiece {
  mediaId: number;
  title: string;
  format: string | null;
  missing: boolean;
  /** In the list, not finished or dropped, and out in full: a piece the engine would hold in Waiting or suggest. A piece
   * not out yet or still airing goes to Coming or Airing weekly instead, where there is no Edit (AV-1, AV-2). */
  open: boolean;
  skip: boolean;
}

const OPEN_STATUSES = new Set(['CURRENT', 'PLANNING', 'PAUSED']);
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
  styleUrls: ['next.page.scss', 'deferral-sheet.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonToolbar, IonButtons, IonBackButton, IonButton, IonTitle, IonContent, IonModal],
})
export class NextPage {
  protected readonly list = inject(ListService);
  protected readonly deferralService = inject(DeferralService);
  private readonly alerts = inject(AlertController);
  /** Today's real date (IN-4), taken again each time the page opens, so a date that passed unlocks its item. */
  private readonly today = signal(new Date());
  private readonly franchises = computed(() => {
    const entries = this.list.entries();
    return new Map<number, Franchise>(entries ? groupFranchises(entries).map((f) => [f.key, f]) : []);
  });
  /** The configurable rules use the operator's defaults until the settings page (5.6). */
  protected readonly view = computed(() => {
    const entries = this.list.entries();
    const deferrals = this.deferralService.deferrals();
    return entries && deferrals
      ? buildNextView(recommend(entries, this.today(), DEFAULT_RULE_SETTINGS, deferrals))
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
      ...view.cleanup,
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

  ionViewWillEnter(): void {
    this.today.set(new Date());
    this.deferralService.retry();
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
    // Recaps are skipped anyway (CT-1), so the sheet does not offer them.
    const items = arrangeFranchise(franchise.items, latest && { ...latest, skip: [] }).filter(
      (item) => !(item.recap && DEFAULT_RULE_SETTINGS.skipRecaps),
    );
    this.message.set(null);
    this.editor.set({
      franchiseKey,
      existing,
      mediaId: latest?.mediaId ?? entry.media.id,
      title: this.title(entry),
      day: latest ? latest.notBefore.toISOString().slice(0, 10) : '',
      pieces: items.map((item) => ({
        mediaId: item.mediaId,
        title: this.pieceTitle(item),
        format: item.format,
        missing: !item.entry,
        open: !!item.entry && OPEN_STATUSES.has(item.entry.status) && !NOT_OUT.has(item.entry.media.status ?? ''),
        skip: skip.has(item.mediaId),
      })),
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

  private deferralsOf(franchiseKey: number): Deferral[] {
    return this.deferralsByFranchise().get(franchiseKey) ?? [];
  }
}
