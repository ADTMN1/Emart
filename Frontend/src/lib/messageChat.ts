import type {
  AdminConversationSummary,
  AdminOrderConversations,
  SellerConversationSummary,
  ThreadMessage,
  ThreadPayload,
} from './api';

type AnySummary = AdminConversationSummary | SellerConversationSummary;

function sameAttachments(a?: ThreadMessage['attachments'], b?: ThreadMessage['attachments']): boolean {
  const listA = a || [];
  const listB = b || [];
  if (listA.length !== listB.length) return false;
  for (let i = 0; i < listA.length; i++) {
    if (listA[i].id !== listB[i].id || listA[i].url !== listB[i].url) return false;
  }
  return true;
}

export function sameThreadData(prev: ThreadPayload | null, next: ThreadPayload): boolean {
  if (!prev) return false;
  if (prev.conversation.id !== next.conversation.id) return false;
  if ((prev.conversation.subject ?? null) !== (next.conversation.subject ?? null)) return false;
  if ((prev.order?.status ?? null) !== (next.order?.status ?? null)) return false;
  if ((prev.order?.orderNumber ?? null) !== (next.order?.orderNumber ?? null)) return false;
  if ((prev.seller?.storeName ?? null) !== (next.seller?.storeName ?? null)) return false;
  if (prev.messages.length !== next.messages.length) return false;
  for (let i = 0; i < prev.messages.length; i++) {
    const a = prev.messages[i];
    const b = next.messages[i];
    if (
      a.id !== b.id ||
      a.body !== b.body ||
      (a.readAt || null) !== (b.readAt || null) ||
      a.senderRole !== b.senderRole ||
      !sameAttachments(a.attachments, b.attachments)
    ) {
      return false;
    }
  }
  return true;
}

export function sameSummaries<T extends AnySummary>(prev: T[], next: T[]): boolean {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i];
    const b = next[i];
    if (a === b) continue;
    if (
      a.id !== b.id ||
      (a.updatedAt ?? null) !== (b.updatedAt ?? null) ||
      a.unreadCount !== b.unreadCount ||
      (a.orderStatus ?? null) !== (b.orderStatus ?? null) ||
      (a.subject ?? null) !== (b.subject ?? null) ||
      (a.kind ?? null) !== (b.kind ?? null)
    ) {
      return false;
    }
    const sellerA = 'seller' in a ? a.seller?.storeName : undefined;
    const sellerB = 'seller' in b ? b.seller?.storeName : undefined;
    if (sellerA !== sellerB) return false;
    const la = a.lastMessage;
    const lb = b.lastMessage;
    if (!la || !lb) {
      if (la !== lb) return false;
      continue;
    }
    if (
      la.id !== lb.id ||
      la.body !== lb.body ||
      (la.preview ?? null) !== (lb.preview ?? null) ||
      (la.fromSeller ?? null) !== (lb.fromSeller ?? null) ||
      (la.attachmentCount ?? 0) !== (lb.attachmentCount ?? 0) ||
      la.createdAt !== lb.createdAt
    ) {
      return false;
    }
  }
  return true;
}

export function normalizeActiveUnread<T extends AnySummary>(
  list: T[],
  activeId: string | null,
  activeVisible: boolean,
): T[] {
  if (!activeId || !activeVisible) return list;
  return list.map((c) => (c.id === activeId && c.unreadCount > 0 ? { ...c, unreadCount: 0 } : c));
}

export function sameOrderOverview(
  prev: AdminOrderConversations | null,
  next: AdminOrderConversations,
): boolean {
  if (!prev) return false;
  if (prev.order.id !== next.order.id || prev.order.status !== next.order.status) return false;
  if (prev.sellers.length !== next.sellers.length) return false;
  for (let i = 0; i < prev.sellers.length; i++) {
    if (
      prev.sellers[i].id !== next.sellers[i].id ||
      prev.sellers[i].storeName !== next.sellers[i].storeName
    ) {
      return false;
    }
  }
  return sameSummaries(prev.conversations, next.conversations);
}

export function mergeSentIntoThread(
  prev: ThreadPayload | null,
  conversationId: string,
  sent: ThreadMessage,
): ThreadPayload | null {
  if (!prev || prev.conversation.id !== conversationId) return prev;
  if (prev.messages.some((m) => m.id === sent.id)) return prev;
  return { ...prev, messages: [...prev.messages, sent] };
}

export function applySentToSummaries<T extends AnySummary>(
  list: T[],
  conversationId: string,
  sent: ThreadMessage,
  fromSeller: boolean,
): T[] {
  const index = list.findIndex((c) => c.id === conversationId);
  if (index === -1) return list;
  const target = list[index];
  const attachmentCount = sent.attachments?.length || 0;
  const updated: T = {
    ...target,
    updatedAt: sent.createdAt,
    lastMessage: {
      id: sent.id,
      body: sent.body,
      preview:
        sent.body ||
        (attachmentCount
          ? `Sent ${attachmentCount} attachment${attachmentCount > 1 ? 's' : ''}`
          : ''),
      attachmentCount,
      fromSeller,
      createdAt: sent.createdAt,
    },
  };
  const rest = list.filter((_, i) => i !== index);
  return [updated, ...rest];
}

export function createOptimisticMessage(params: {
  tempId: string;
  body: string;
  files?: File[];
  viewerRole: 'admin' | 'seller';
  senderName?: string;
  createdAt?: string;
  createBlobUrl?: (file: File) => string;
}): ThreadMessage {
  const { tempId, body, files = [], viewerRole, createdAt } = params;
  const makeUrl = params.createBlobUrl || ((file: File) => URL.createObjectURL(file));
  return {
    id: tempId,
    body,
    senderUserId: `optimistic:${tempId}`,
    senderRole: viewerRole,
    senderName: params.senderName || (viewerRole === 'admin' ? 'Marcari23 Admin' : 'Seller'),
    readAt: null,
    createdAt: createdAt || new Date().toISOString(),
    isOwn: true,
    attachments: files.map((file, index) => ({
      id: `${tempId}-att-${index}`,
      name: file.name,
      mime: file.type || 'application/octet-stream',
      size: file.size,
      url: makeUrl(file),
    })),
  };
}

export function mergeVisibleMessages(
  messages: ThreadMessage[],
  localSent: ThreadMessage[],
  pendingMessages: ThreadMessage[],
): ThreadMessage[] {
  if (localSent.length === 0 && pendingMessages.length === 0) return messages;
  const byId = new Map<string, ThreadMessage>();
  for (const m of messages) byId.set(m.id, m);
  for (const m of localSent) {
    if (!byId.has(m.id)) byId.set(m.id, m);
  }
  const merged = Array.from(byId.values());
  for (const m of pendingMessages) {
    if (!byId.has(m.id)) merged.push(m);
  }
  return merged;
}

export interface MessagePoller {
  start: () => void;
  stop: () => void;
}

export interface MessagePollerDeps {
  refresh: () => void | Promise<void>;
  intervalMs: number;
  win?: Window;
  doc?: Document;
}

const docHidden = (doc?: Document) =>
  typeof doc === 'undefined' || doc.visibilityState === 'hidden';

export const createMessagePoller = (deps: MessagePollerDeps): MessagePoller => {
  const doc = deps.doc ?? (typeof document !== 'undefined' ? document : undefined);
  const win = deps.win ?? (typeof window !== 'undefined' ? window : undefined);

  let timer: ReturnType<typeof setInterval> | null = null;
  let running = false;
  let stopped = false;
  let wasHidden = docHidden(doc);

  const stopTimer = () => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };

  const tick = () => {
    if (stopped || running || docHidden(doc)) return;
    running = true;
    Promise.resolve(deps.refresh())
      .catch(() => undefined)
      .finally(() => {
        running = false;
      });
  };

  const startTimer = () => {
    stopTimer();
    timer = setInterval(tick, deps.intervalMs);
  };

  const onVisibilityChange = () => {
    if (stopped) return;
    const hiddenNow = docHidden(doc);
    if (hiddenNow === wasHidden) return;
    wasHidden = hiddenNow;
    if (hiddenNow) {
      stopTimer();
    } else {
      tick();
      startTimer();
    }
  };

  const onFocus = () => {
    if (!stopped) tick();
  };

  if (!docHidden(doc)) startTimer();

  win?.addEventListener('focus', onFocus);
  doc?.addEventListener('visibilitychange', onVisibilityChange);

  return {
    start: () => {
      if (stopped || docHidden(doc)) return;
      tick();
      startTimer();
    },
    stop: () => {
      stopped = true;
      stopTimer();
      win?.removeEventListener('focus', onFocus);
      doc?.removeEventListener('visibilitychange', onVisibilityChange);
    },
  };
};
