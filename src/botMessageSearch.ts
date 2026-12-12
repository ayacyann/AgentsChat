import { invoke } from "@tauri-apps/api/core";
import type { BotScope } from "./botsClient";
import { createLocalSearch, LOCAL_SEARCH_DELAY_MS } from "./localSearch.ts";

export type BotMessageSearchFilters = {
  query: string;
  scope?: BotScope;
  botId?: string;
  fromDate?: string;
  toDate?: string;
  hasAttachments?: boolean;
};

export type BotMessageSearchRequest = {
  query: string;
  scope?: BotScope;
  botId?: string;
  fromMs?: number;
  toMs?: number;
  hasAttachments?: boolean;
  cursor?: string;
  limit?: number;
};

export type BotMessageSearchHit = {
  scope: BotScope;
  scopeName: string;
  archived: boolean;
  messageId: string;
  createdAt: number;
  kind: "message" | "reply" | "artifact" | "attachment";
  snippet: string;
  botId?: string;
  botName?: string;
  runId?: string;
  roundId?: string | null;
  stepId?: string | null;
};

export type BotMessageSearchPage = {
  hits: BotMessageSearchHit[];
  nextCursor?: string;
};

export type BotMessageSearchState = BotMessageSearchPage & {
  loading: boolean;
  searched: boolean;
  error?: string;
  retryable?: boolean;
};

export const emptyBotMessageSearch: BotMessageSearchState = {
  hits: [],
  loading: false,
  searched: false,
};

function localDate(value: string | undefined, endOfDay: boolean): number | undefined {
  if (!value) return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  if (!match) throw new Error("请输入有效的日期");
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(0);
  date.setHours(0, 0, 0, 0);
  date.setFullYear(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    throw new Error("请输入有效的日期");
  }
  if (endOfDay) {
    date.setDate(date.getDate() + 1);
    date.setHours(0, 0, 0, 0);
    return date.getTime() - 1;
  }
  return date.getTime();
}

export function buildBotMessageSearch(filters: BotMessageSearchFilters): BotMessageSearchRequest | undefined {
  const query = filters.query.trim();
  if (Array.from(query).length > 120) throw new Error("搜索词最多 120 字");
  const { fromDate, toDate, scope, botId, hasAttachments } = filters;
  const fromMs = localDate(fromDate, false);
  const toMs = localDate(toDate, true);
  if (fromMs !== undefined && toMs !== undefined && fromMs > toMs) {
    throw new Error("搜索起始时间晚于结束时间");
  }
  if (!query && !scope && !botId && fromMs === undefined && toMs === undefined
      && hasAttachments === undefined) return undefined;
  return { query, scope, botId, hasAttachments, fromMs, toMs };
}

export function searchBotMessages(search: BotMessageSearchRequest): Promise<BotMessageSearchPage> {
  return invoke<BotMessageSearchPage>("search_bot_messages", { search });
}

const MAX_EMPTY_PAGES_PER_ACTION = 3;
const EMPTY_PAGE_SCAN_BUDGET_MS = 100;

/** Empty batches can occur before older messages match. Continue through a
 * bounded number automatically and keep the last cursor for the next action. */
async function readBotMessageSearchPage(
  search: BotMessageSearchRequest,
  read: typeof searchBotMessages,
  signal: AbortSignal,
): Promise<BotMessageSearchPage> {
  let cursor = search.cursor;
  const deadline = performance.now() + EMPTY_PAGE_SCAN_BUDGET_MS;
  const visited = new Set<string>();
  if (cursor) visited.add(cursor);
  let page: BotMessageSearchPage = { hits: [] };
  for (let index = 0; index < MAX_EMPTY_PAGES_PER_ACTION && !signal.aborted; index++) {
    page = await read({ ...search, cursor });
    if (signal.aborted || !page.nextCursor) return page;
    if (visited.has(page.nextCursor)) throw new Error("搜索结果的分页标识重复，请重试");
    if (page.hits.length > 0 || performance.now() >= deadline) return page;
    cursor = page.nextCursor;
    visited.add(cursor);
  }
  return page;
}

function mergeSearchHits(previous: BotMessageSearchHit[], incoming: BotMessageSearchHit[]) {
  const key = (hit: BotMessageSearchHit) => JSON.stringify([hit.scope.kind, hit.scope.id, hit.messageId]);
  const seen = new Set(previous.map(key));
  const all = [...previous];
  for (const hit of incoming) {
    const id = key(hit);
    if (seen.has(id)) continue;
    seen.add(id);
    all.push(hit);
  }
  return all;
}

export function createBotMessageSearch(
  publish: (state: BotMessageSearchState) => void,
  read = searchBotMessages,
  delay = LOCAL_SEARCH_DELAY_MS,
) {
  const schedule = createLocalSearch();
  let request: BotMessageSearchRequest | undefined;
  let state = emptyBotMessageSearch;
  let stop: (() => void) | undefined;

  const update = (next: BotMessageSearchState) => {
    state = next;
    publish(next);
  };
  const cancel = () => {
    stop?.();
    stop = undefined;
    state = { ...state, loading: false };
  };
  const readPage = (cursor: string | undefined, debounce: number) => {
    if (!request) return;
    const active = { ...request, cursor };
    const current = new AbortController();
    update({ ...state, error: undefined, retryable: undefined, loading: true });
    const unschedule = schedule(
      () => readBotMessageSearchPage(active, read, current.signal),
      (page) => update({
        hits: mergeSearchHits(state.hits, page.hits),
        nextCursor: page.nextCursor,
        loading: false,
        searched: true,
      }),
      (error: unknown) => update({
        ...state, loading: false, retryable: true, error: error instanceof Error ? error.message : String(error),
      }),
      debounce,
    );
    stop = () => { current.abort(); unschedule(); };
  };

  return {
    search(filters: BotMessageSearchFilters) {
      cancel();
      state = emptyBotMessageSearch;
      request = undefined;
      try {
        request = buildBotMessageSearch(filters);
      } catch (error) {
        update({ ...emptyBotMessageSearch, error: error instanceof Error ? error.message : String(error) });
        return;
      }
      if (request) readPage(undefined, delay);
      else update(emptyBotMessageSearch);
    },
    loadMore() {
      if (!state.loading && state.nextCursor) readPage(state.nextCursor, 0);
    },
    retry() {
      if (!state.loading && state.retryable) readPage(state.nextCursor, 0);
    },
    cancel,
  };
}

export type BotSearchHighlightSegment = { text: string; match: boolean };

export function splitBotSearchHighlight(text: string, query: string): BotSearchHighlightSegment[] {
  const needle = Array.from(query.trim().replace(/\s+/gu, " "), ch => ch.toLowerCase()).join("");
  if (!needle) return [{ text, match: false }];
  const starts: number[] = [];
  const ends: number[] = [];
  let textOffset = 0;
  let folded = "";
  // Use original string ranges when lowercasing changes the length (for
  // example İ) or a match is next to a surrogate pair.
  for (const char of text) {
    const lower = char.toLowerCase();
    folded += lower;
    for (let index = 0; index < lower.length; index++) {
      starts.push(textOffset);
      ends.push(textOffset + char.length);
    }
    textOffset += char.length;
  }

  const segments: BotSearchHighlightSegment[] = [];
  let next = 0;
  let offset = 0;
  while ((next = folded.indexOf(needle, next)) !== -1) {
    const start = starts[next];
    const end = ends[next + needle.length - 1];
    next += needle.length;
    if (start < offset) continue;
    if (start > offset) segments.push({ text: text.slice(offset, start), match: false });
    segments.push({ text: text.slice(start, end), match: true });
    offset = end;
  }
  if (offset < text.length || segments.length === 0) {
    segments.push({ text: text.slice(offset), match: false });
  }
  return segments;
}
