import * as React from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Building2,
  Inbox,
  Loader2,
  MessageSquare,
  Package,
  Search,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { MessageThread } from '@/components/messages/MessageThread';
import { formatRelativeTime, notificationsChanged } from '@/components/admin/AdminNotificationBell';
import {
  messageApi,
  type AdminConversationSummary,
  type PaginationInfo,
  type ThreadMessage,
  type ThreadPayload,
} from '@/lib/api';
import { cn } from '@/lib/utils';
import { useMessagePolling } from '@/lib/useMessagePolling';
import {
  applySentToSummaries,
  normalizeActiveUnread,
  sameSummaries,
  sameThreadData,
} from '@/lib/messageChat';

const POLL_INTERVAL_MS = 4000;

export const AdminMessages: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [items, setItems] = React.useState<AdminConversationSummary[]>([]);
  const [pagination, setPagination] = React.useState<PaginationInfo | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState('');
  const [filter, setFilter] = React.useState<'all' | 'direct' | 'order'>('all');
  const [selectedId, setSelectedId] = React.useState<string | null>(
    searchParams.get('conversationId'),
  );
  const [thread, setThread] = React.useState<ThreadPayload | null>(null);
  const [threadLoading, setThreadLoading] = React.useState(false);
  const [threadError, setThreadError] = React.useState<string | null>(null);
  const [refreshing, setRefreshing] = React.useState(false);

  const query = searchParams.get('conversationId');
  const selectedIdRef = React.useRef(selectedId);
  const setSearchParamsRef = React.useRef(setSearchParams);

  React.useEffect(() => {
    selectedIdRef.current = selectedId;
    setSearchParamsRef.current = setSearchParams;
  }, [selectedId, setSearchParams]);

  React.useEffect(() => {
    if (query && query !== selectedId) setSelectedId(query);
  }, [query, selectedId]);

  const threadSeqRef = React.useRef(0);
  const inboxPromiseRef = React.useRef<Promise<AdminConversationSummary[]> | null>(null);
  const markingReadRef = React.useRef<Set<string>>(new Set());

  const loadConversations = React.useCallback(async (quiet = false) => {
    if (quiet && inboxPromiseRef.current) return inboxPromiseRef.current;
    const task = (async () => {
      if (!quiet) setLoading(true);
      try {
        const res = await messageApi.adminConversationInbox({ page: 1, limit: 100 });
        const rawList = res.conversations || [];
        const prevId = selectedIdRef.current;
        const visible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
        const list = normalizeActiveUnread(rawList, prevId, visible);
        setItems((prev) => (sameSummaries(prev, list) ? prev : list));
        setPagination((prev) =>
          prev &&
          res.pagination &&
          prev.page === res.pagination.page &&
          prev.limit === res.pagination.limit &&
          prev.total === res.pagination.total
            ? prev
            : res.pagination || null,
        );
        setError(null);
        const nextId = prevId && rawList.some((c) => c.id === prevId) ? prevId : (list[0]?.id || null);
        if (nextId !== prevId) {
          selectedIdRef.current = nextId;
          setSelectedId(nextId);
          setSearchParamsRef.current(nextId ? { conversationId: nextId } : {}, { replace: true });
        }
        return list;
      } catch (err: any) {
        if (!quiet) setError(err.message || 'Failed to load conversations');
        return [];
      } finally {
        if (!quiet) setLoading(false);
      }
    })();
    inboxPromiseRef.current = task;
    try {
      return await task;
    } finally {
      if (inboxPromiseRef.current === task) inboxPromiseRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  const markReadAndSync = React.useCallback(async (id: string) => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (markingReadRef.current.has(id)) return;
    markingReadRef.current.add(id);
    try {
      const res = await messageApi.adminMarkRead(id);
      setItems((prev) =>
        prev.some((c) => c.id === id && c.unreadCount > 0)
          ? prev.map((c) => (c.id === id ? { ...c, unreadCount: 0 } : c))
          : prev,
      );
      setThread((prev) =>
        prev && prev.conversation.id === id && prev.unreadCount > 0
          ? { ...prev, unreadCount: 0 }
          : prev,
      );
      if (res.updated > 0) notificationsChanged();
    } catch {
      // Keep chat usable even if a read-receipt request fails transiently.
    } finally {
      markingReadRef.current.delete(id);
    }
  }, []);

  const loadThread = React.useCallback(
    async (id: string, quiet = false) => {
      const seq = ++threadSeqRef.current;
      if (!quiet) {
        setThreadLoading(true);
        setThreadError(null);
      }
      try {
        const data = await messageApi.adminMessages(id);
        if (seq !== threadSeqRef.current || selectedIdRef.current !== id) return null;
        setThread((prev) => (sameThreadData(prev, data) ? prev : data));
        setThreadError(null);
        if (data.unreadCount > 0) void markReadAndSync(id);
        return data;
      } catch (err: any) {
        if (!quiet && seq === threadSeqRef.current) {
          setThreadError(err.message || 'Failed to load conversation');
        }
        return null;
      } finally {
        if (!quiet && seq === threadSeqRef.current) setThreadLoading(false);
      }
    },
    [markReadAndSync],
  );

  React.useEffect(() => {
    selectedIdRef.current = selectedId;
    if (!selectedId) {
      threadSeqRef.current += 1;
      setThread(null);
      setThreadError(null);
      return;
    }
    void loadThread(selectedId);
    void markReadAndSync(selectedId);
  }, [selectedId, loadThread, markReadAndSync]);

  const refreshVisible = React.useCallback(async () => {
    const id = selectedIdRef.current;
    await Promise.all([
      loadConversations(true),
      id ? loadThread(id, true) : Promise.resolve(),
    ]);
  }, [loadConversations, loadThread]);

  useMessagePolling(refreshVisible, POLL_INTERVAL_MS, true);

  const handleSend = React.useCallback(
    async (body: string, files?: File[]): Promise<ThreadMessage> => {
      const convId = selectedId;
      if (!convId) throw new Error('No conversation selected');
      const sent = await messageApi.adminSendMessage(convId, body, files);
      setItems((prev) => applySentToSummaries(prev, convId, sent, false));
      if (selectedIdRef.current === convId) void loadThread(convId, true);
      void loadConversations(true);
      notificationsChanged();
      return sent;
    },
    [selectedId, loadConversations, loadThread],
  );

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshVisible();
    } finally {
      setRefreshing(false);
    }
  };

  const visible = items.filter((c) => {
    if (filter !== 'all' && c.kind !== filter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      (c.seller?.storeName || '').toLowerCase().includes(q) ||
      (c.orderNumber || '').toLowerCase().includes(q) ||
      (c.subject || '').toLowerCase().includes(q) ||
      (c.lastMessage?.body || '').toLowerCase().includes(q)
    );
  });

  const selected = items.find((c) => c.id === selectedId) || null;
  const activeThread = thread && thread.conversation.id === selectedId ? thread : null;
  const threadTitle = selected
    ? selected.seller.storeName
    : activeThread?.seller?.storeName || 'Seller conversation';
  const threadSubtitle = selected
    ? selected.kind === 'direct'
      ? selected.subject || 'Direct seller conversation'
      : `Order ${selected.orderNumber} · ${(selected.orderStatus || '').replace(/_/g, ' ')}`
    : undefined;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-xl font-bold">Seller Messages</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Direct conversations and order threads with your sellers
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)] gap-4 items-stretch">
        <div className="flex flex-col rounded-2xl border border-border bg-card overflow-hidden min-h-[520px] max-h-[calc(100vh-13rem)]">
          <div className="p-3 border-b border-border space-y-2.5">
            <div className="relative">
              <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search sellers, orders, messages…"
                className="pl-9 h-9 text-sm"
              />
            </div>
            <div className="flex gap-1.5">
              {(['all', 'direct', 'order'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilter(tab)}
                  className={cn(
                    'flex-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors',
                    filter === tab
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted/60 text-muted-foreground hover:bg-muted',
                  )}
                >
                  {tab === 'all' ? 'All' : tab === 'direct' ? 'Direct' : 'Orders'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-border">
            {loading ? (
              <div className="flex items-center justify-center h-48">
                <Loader2 className="h-6 w-6 animate-spin text-primary" />
              </div>
            ) : error && items.length === 0 ? (
              <div className="flex flex-col items-center justify-center text-center h-48 p-5">
                <AlertCircle className="h-8 w-8 text-destructive mb-2" />
                <p className="font-semibold text-sm">Failed to load conversations</p>
                <p className="text-xs text-muted-foreground mt-1">{error}</p>
              </div>
            ) : visible.length === 0 ? (
              <div className="flex flex-col items-center justify-center text-center h-full p-6">
                <Inbox className="h-10 w-10 text-muted-foreground mb-3" />
                <p className="font-semibold text-sm">
                  {items.length === 0 ? 'No seller conversations yet' : 'No matching conversations'}
                </p>
                <p className="text-xs text-muted-foreground mt-1 max-w-[240px]">
                  Sellers can start a direct chat or message you about an order from their Seller Center.
                </p>
              </div>
            ) : (
              visible.map((conv) => {
                const active = conv.id === selectedId;
                const last = conv.lastMessage;
                const preview = last?.preview || last?.body || (last?.attachmentCount ? `${last.attachmentCount} attachment(s)` : 'No messages yet');
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => {
                      selectedIdRef.current = conv.id;
                      setSelectedId(conv.id);
                      setSearchParams({ conversationId: conv.id }, { replace: true });
                    }}
                    className={cn(
                      'w-full text-left flex items-start gap-3 px-4 py-3.5 transition-colors',
                      active ? 'bg-primary/10' : 'hover:bg-muted/60',
                    )}
                  >
                    <span
                      className={cn(
                        'h-10 w-10 rounded-xl flex items-center justify-center shrink-0',
                        active
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-muted text-muted-foreground',
                      )}
                    >
                      {conv.kind === 'direct' ? (
                        <Building2 className="h-5 w-5" />
                      ) : (
                        <Package className="h-5 w-5" />
                      )}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center gap-1.5">
                        <span className="font-semibold text-sm truncate">{conv.seller.storeName}</span>
                        {conv.unreadCount > 0 && (
                          <span className="h-5 min-w-5 px-1.5 rounded-full bg-destructive text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                            {conv.unreadCount}
                          </span>
                        )}
                      </span>
                      <span className="flex items-center gap-1.5 mt-0.5">
                        <Badge variant={conv.kind === 'direct' ? 'info' : 'secondary'} size="xs">
                          {conv.kind === 'direct'
                            ? conv.subject || 'Direct'
                            : `Order ${conv.orderNumber}`}
                        </Badge>
                      </span>
                      <span className="block text-xs text-muted-foreground mt-1 truncate">
                        {last?.fromSeller === false ? 'You: ' : last?.fromSeller === true ? 'Seller: ' : ''}
                        {preview}
                      </span>
                    </span>
                    <span className="text-[10px] text-muted-foreground shrink-0">
                      {conv.updatedAt ? formatRelativeTime(conv.updatedAt) : ''}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {pagination && pagination.total > items.length && (
            <p className="px-4 py-2 text-[11px] text-muted-foreground border-t border-border">
              Showing {items.length} of {pagination.total} conversations
            </p>
          )}
        </div>

        <div className="min-w-0">
          {selectedId && threadError ? (
            <div className="flex flex-col items-center justify-center text-center h-[520px] rounded-2xl border border-border bg-card p-8">
              <AlertCircle className="h-8 w-8 text-destructive mb-2" />
              <p className="font-semibold">Could not load this conversation</p>
              <p className="text-xs text-destructive mt-1">{threadError}</p>
              <Button
                className="mt-4"
                variant="outline"
                size="sm"
                onClick={() => selectedIdRef.current && loadThread(selectedIdRef.current)}
              >
                Retry
              </Button>
            </div>
          ) : selectedId ? (
            <MessageThread
              conversationKey={selectedId}
              messages={activeThread?.messages || []}
              loadingMessages={!activeThread}
              viewerRole="admin"
              sendMessage={handleSend}
              title={threadTitle}
              subtitle={threadSubtitle}
              onRefresh={handleRefresh}
              refreshing={refreshing}
            />
          ) : (
            <div className="flex flex-col items-center justify-center text-center h-[520px] rounded-2xl border border-border bg-card p-8">
              <span className="h-16 w-16 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mb-4">
                <MessageSquare className="h-7 w-7" />
              </span>
              <h2 className="font-semibold text-lg">Select a conversation</h2>
              <p className="text-sm text-muted-foreground mt-2 max-w-sm">
                Choose a seller conversation from the inbox to reply, share images, or send files.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default AdminMessages;
