import { Injectable, inject, linkedSignal, signal } from '@angular/core';
import { App } from '@capacitor/app';

import { AccountFile } from '../next/account-file';

import { LIST_STATUSES, type ListStatus } from './anilist-list';
import { NO_FILTER, SORT_CHOICES, type ListFilter, type SortOrder } from './list-order';
import { ListService } from './list.service';

/** Bump when the saved shape changes. */
export const LIST_ORDER_VERSION = 1;
/** File name stem of the saved orders: `list-order-<userId>.json`. */
export const LIST_ORDER_STEM = 'list-order';
/** The filters end when the user comes back after longer than this: a phone can keep the app in memory for days. */
export const FILTERS_LAST_MS = 60 * 60 * 1000;

type Orders = Readonly<Partial<Record<ListStatus, SortOrder>>>;

/**
 * How the user looks at each tab of the list (B1.3, decision Δ1). The order is saved on the device, one small file per
 * AniList account, like the rule settings. The filters are never saved: a forgotten one would hide anime days later.
 */
@Injectable({ providedIn: 'root' })
export class ListViewService {
  private readonly userId = inject(ListService).userId;
  /** Deleted with the rest of the app's files (6.2). Not in an export (B6.1): it is a view, not data of the user. */
  readonly file = new AccountFile<Orders>(this.userId, {
    stem: LIST_ORDER_STEM,
    empty: {},
    parse: parseOrders,
    serialize: (orders) => JSON.stringify({ version: LIST_ORDER_VERSION, orders }),
  });
  /** The order of each tab that has its own; null until they are read, so the cards do not jump as the app opens. */
  readonly orders = this.file.value;
  private readonly filters = linkedSignal<number | null, ReadonlyMap<ListStatus, ListFilter>>({
    source: this.userId,
    computation: () => new Map(),
  });
  /** Counts each time the app comes back to the front. A network that comes back does not count. */
  readonly returns = signal(0);
  private leftAt: number | null = null;

  constructor() {
    void App.addListener('pause', () => this.leave()).catch(() => undefined);
    void App.addListener('resume', () => this.comeBack()).catch(() => undefined);
  }

  setOrder(tab: ListStatus, order: SortOrder): Promise<void> {
    return this.file.write((saved) => ({ ...saved, [tab]: order }));
  }

  filterOf(tab: ListStatus): ListFilter {
    return this.filters().get(tab) ?? NO_FILTER;
  }

  setFilter(tab: ListStatus, change: Partial<ListFilter>): void {
    this.filters.update((filters) => new Map(filters).set(tab, { ...(filters.get(tab) ?? NO_FILTER), ...change }));
  }

  leave(now = Date.now()): void {
    this.leftAt ??= now;
  }

  comeBack(now = Date.now()): void {
    if (this.leftAt !== null && now - this.leftAt > FILTERS_LAST_MS) this.filters.set(new Map());
    this.leftAt = null;
    this.returns.update((count) => count + 1);
  }
}

/** An order this version does not know is left out, so that tab goes by title. Another file throws and is kept aside. */
export function parseOrders(text: string): Orders {
  const value = JSON.parse(text) as { version?: unknown; orders?: Partial<Record<ListStatus, unknown>> } | null;
  const saved = value?.orders;
  if (value?.version !== LIST_ORDER_VERSION || !saved || typeof saved !== 'object') {
    throw new Error('Not a list order file of this version.');
  }
  const orders: Partial<Record<ListStatus, SortOrder>> = {};
  for (const tab of LIST_STATUSES) {
    const choice = SORT_CHOICES.find(({ value: order }) => order === saved[tab]);
    if (choice) orders[tab] = choice.value;
  }
  return orders;
}
