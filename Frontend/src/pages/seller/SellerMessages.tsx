import * as React from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  Inbox,
  Loader2,
  MessageSquare,
  Package,
  Paperclip,
  Plus,
  Search,
  Send,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import { MessageThread } from '@/components/messages/MessageThread';
import { notificationsChanged, formatRelativeTime } from '@/components/admin/AdminNotificationBell';
import {
  api,
  messageApi,
  type PaginationInfo,
  type SellerConversationSummary,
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

interface SellerOrderOption {
  id: string;
  orderNumber: string;
  status: string;
}

const orderBadgeVariant: Record<string, any> = {
  CANCELLED: 'default',
  DELIVERED: 'success',
  REFUNDED: 'default',
  SHIPPED: 'primary',
  IN_TRANSIT: 'primary',
  PENDING: 'warning',
};

function lastMessageText(conv: SellerConversationSummary) {
  const last = conv.lastMessage;
  if (!last) return 'No messages yet';
  const prefix = last.fromSeller === true ? 'You: ' : last.fromSeller === false ? 'Marcari23: ' : '';
  const text = last.body || (last.attachmentCount ? `${last.attachmentCount} attachment(s)` : 'Attachment');
  return `${prefix}${text}`;
}

export const SellerMessages: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [items, setItems] = React.useState<SellerConversationSummary[]>([]);
  const [pagination, setPagination] = React.useState<PaginationInfo | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState('');
  const [selectedId, setSelectedId] = React.useState<string | null>(searchParams.get('conversationId'));
  const [thread, setThread] = React.useState<ThreadPayload | null>(null);
  const [threadLoading, setThreadLoading] = React.useState(false);
  const [threadError, setThreadError] = React.useState<string | null>(null);
  const [refreshing, setRefreshing] = React.useState(false);
  const [showNewChat, setShowNewChat] = React.useState(false);
  const skipThreadLoadRef = React.useRef(false);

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
  const inboxPromiseRef = React.useRef<Promise<SellerConversationSummary[]> | null>(null);
  const markingReadRef = React.useRef<Set<string>>(new Set());

  const loadConversations = React.useCallback(async (quiet = false) => {
    if (quiet && inboxPromiseRef.current) return inboxPromiseRef.current;
    const task = (async () => {
      if (!quiet) setLoading(true);
      try {
        const res = await messageApi.sellerConversations({ page: 1, limit: 50 });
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
      const res = await messageApi.sellerMarkRead(id);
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
      // Ignore transient read-receipt failures; polling will retry.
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
        const data = await messageApi.sellerMessages(id);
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
    if (skipThreadLoadRef.current) {
      skipThreadLoadRef.current = false;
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
      const sent = await messageApi.sellerSendMessage(convId, body, files);
      setItems((prev) => applySentToSummaries(prev, convId, sent, true));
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
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      (c.orderNumber || '').toLowerCase().includes(q) ||
      (c.subject || '').toLowerCase().includes(q) ||
      (c.lastMessage?.body || '').toLowerCase().includes(q)
    );
  });

  const selected = items.find((c) => c.id === selectedId) || null;
  const activeThread = thread && thread.conversation.id === selectedId ? thread : null;
  const threadTitle = selected
    ? selected.kind === 'direct'
      ? selected.subject || 'Marcari23 Admin'
      : `Order ${selected.orderNumber}`
    : activeThread?.conversation?.subject || 'Marcari23 Admin';
  const threadSubtitle = selected
    ? selected.kind === 'direct'
      ? 'Direct conversation with Marcari23 management'
      : `Order conversation · ${(selected.orderStatus || '').replace(/_/g, ' ')}`
    : undefined;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold">Messages</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Chat directly with Marcari23 management about your store or an order
          </p>
        </div>
        <Button onClick={() => setShowNewChat(true)} leftIcon={<Plus className="h-4 w-4" />}>
          New chat
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)] gap-4 items-stretch">
        <div
          className={cn(
            'flex flex-col rounded-2xl border border-border bg-card overflow-hidden min-h-[520px] max-h-[calc(100vh-13rem)]',
            selectedId ? 'hidden lg:flex' : 'flex',
          )}
        >
          <div className="p-3 border-b border-border">
            <div className="relative">
              <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search conversations…"
                className="pl-9 h-9 text-sm"
              />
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
                  {items.length === 0 ? 'No conversations yet' : 'No matching conversations'}
                </p>
                <p className="text-xs text-muted-foreground mt-1 max-w-[240px]">
                  {items.length === 0
                    ? 'Start a chat with Marcari23 management about an order or any question — you can attach images and files.'
                    : 'Try a different search term.'}
                </p>
                {items.length === 0 && (
                  <Button
                    className="mt-4"
                    size="sm"
                    onClick={() => setShowNewChat(true)}
                    leftIcon={<Plus className="h-3.5 w-3.5" />}
                  >
                    Start a conversation
                  </Button>
                )}
              </div>
            ) : (
              visible.map((conv) => {
                const active = conv.id === selectedId;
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
                        active ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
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
                        <span className="font-semibold text-sm truncate">
                          {conv.kind === 'direct' ? conv.subject || 'Marcari23 Admin' : `Order ${conv.orderNumber}`}
                        </span>
                        {conv.unreadCount > 0 && (
                          <span className="h-5 min-w-5 px-1.5 rounded-full bg-destructive text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                            {conv.unreadCount}
                          </span>
                        )}
                      </span>
                      <span className="flex items-center gap-1.5 mt-0.5">
                        <Badge variant={conv.kind === 'direct' ? 'info' : 'secondary'} size="xs">
                          {conv.kind === 'direct' ? 'Direct' : (conv.orderStatus || '').replace(/_/g, ' ')}
                        </Badge>
                      </span>
                      <span className="block text-xs text-muted-foreground mt-1 truncate">
                        {lastMessageText(conv)}
                      </span>
                    </span>
                    <span className="text-[10px] text-muted-foreground shrink-0">
                      {formatRelativeTime(conv.updatedAt)}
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

        <div className={cn('min-w-0', selectedId ? 'block' : 'hidden lg:block')}>
          {selectedId && (
            <button
              type="button"
              onClick={() => {
                selectedIdRef.current = null;
                setSelectedId(null);
                setSearchParams({}, { replace: true });
              }}
              className="lg:hidden flex items-center gap-2 mb-3 text-sm font-medium text-primary"
            >
              <ArrowLeft className="h-4 w-4" /> Back to conversations
            </button>
          )}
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
              viewerRole="seller"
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
              <h2 className="font-semibold text-lg">Message Marcari23 management</h2>
              <p className="text-sm text-muted-foreground mt-2 max-w-sm">
                Start a conversation about an order or ask a general question. You can send text, photos, and files just like in a modern chat.
              </p>
              <Button
                className="mt-5"
                onClick={() => setShowNewChat(true)}
                leftIcon={<Plus className="h-4 w-4" />}
              >
                New chat
              </Button>
              {threadError && <p className="text-xs text-destructive mt-3">{threadError}</p>}
            </div>
          )}
        </div>
      </div>

      <NewChatModal
        isOpen={showNewChat}
        onClose={() => setShowNewChat(false)}
        onCreated={(payload) => {
          const convId = payload.conversation.id;
          skipThreadLoadRef.current = convId !== selectedIdRef.current;
          setThread(payload);
          setThreadError(null);
          selectedIdRef.current = convId;
          setSelectedId(convId);
          setSearchParams({ conversationId: convId }, { replace: true });
          setShowNewChat(false);
          void loadConversations(true);
          notificationsChanged();
        }}
      />
    </div>
  );
};

const NewChatModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  onCreated: (payload: ThreadPayload) => void;
}> = ({ isOpen, onClose, onCreated }) => {
  const [mode, setMode] = React.useState<'direct' | 'order'>('direct');
  const [orders, setOrders] = React.useState<SellerOrderOption[]>([]);
  const [orderId, setOrderId] = React.useState('');
  const [subject, setSubject] = React.useState('');
  const [body, setBody] = React.useState('');
  const [files, setFiles] = React.useState<File[]>([]);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!isOpen || mode !== 'order' || orders.length > 0) return;
    api
      .get<{ orders: SellerOrderOption[] }>('/seller/orders?limit=50')
      .then((res) => setOrders(res.orders || []))
      .catch(() => setError('Could not load your orders'));
  }, [isOpen, mode, orders.length]);

  React.useEffect(() => {
    if (isOpen) {
      setMode('direct');
      setOrderId('');
      setSubject('');
      setBody('');
      setFiles([]);
      setError(null);
    }
  }, [isOpen]);

  const handleSubmit = async () => {
    const text = body.trim();
    if (!text && files.length === 0) {
      setError('Write a message or attach a file.');
      return;
    }
    if (mode === 'order' && !orderId) {
      setError('Select an order to discuss.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const payload = await messageApi.sellerStartConversation({
        orderId: mode === 'order' ? orderId : undefined,
        subject: subject.trim() || undefined,
        body: text,
        files: files.length ? files : undefined,
      });
      onCreated(payload);
    } catch (err: any) {
      setError(err.message || 'Could not start conversation');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="New conversation"
      description="Contact Marcari23 management directly or about a specific order."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} isLoading={submitting} leftIcon={<Send className="h-4 w-4" />}>
            Start chat
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setMode('direct')}
            className={cn(
              'flex items-center gap-2 rounded-xl border p-3 text-left transition-colors',
              mode === 'direct' ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted/50',
            )}
          >
            <Building2 className="h-4 w-4 text-primary shrink-0" />
            <span>
              <span className="block text-sm font-semibold">General inquiry</span>
              <span className="block text-[11px] text-muted-foreground">Message Marcari23 admin</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => setMode('order')}
            className={cn(
              'flex items-center gap-2 rounded-xl border p-3 text-left transition-colors',
              mode === 'order' ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted/50',
            )}
          >
            <Package className="h-4 w-4 text-primary shrink-0" />
            <span>
              <span className="block text-sm font-semibold">About an order</span>
              <span className="block text-[11px] text-muted-foreground">Order-specific thread</span>
            </span>
          </button>
        </div>

        {mode === 'order' && (
          <div>
            <label className="block text-xs font-semibold mb-1.5">Select order</label>
            <select
              value={orderId}
              onChange={(e) => setOrderId(e.target.value)}
              className="w-full h-10 rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/30"
            >
              <option value="">Choose an order…</option>
              {orders.map((order) => (
                <option key={order.id} value={order.id}>
                  {order.orderNumber} · {order.status.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold mb-1.5">
            Topic <span className="font-normal text-muted-foreground">(optional)</span>
          </label>
          <Input
            value={subject}
            onChange={(e) => setSubject(e.target.value.slice(0, 120))}
            placeholder="e.g. Shipping question, invoice request…"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold mb-1.5">Message</label>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value.slice(0, 2000))}
            rows={4}
            placeholder="Write your message…"
            className="w-full resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/30"
          />
        </div>

        <div>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              const selectedFiles = Array.from(e.target.files || []);
              if (selectedFiles.length + files.length > 5) {
                setError('You can attach up to 5 files.');
              } else {
                setFiles((prev) => [...prev, ...selectedFiles]);
                setError(null);
              }
              e.target.value = '';
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            leftIcon={<Paperclip className="h-3.5 w-3.5" />}
          >
            Attach files
          </Button>
          {files.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {files.map((file, index) => (
                <span
                  key={`${file.name}-${index}`}
                  className="inline-flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-xs max-w-[220px]"
                >
                  <span className="truncate">{file.name}</span>
                  <button
                    type="button"
                    onClick={() => setFiles((prev) => prev.filter((_, i) => i !== index))}
                    aria-label={`Remove ${file.name}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>
    </Modal>
  );
};

export default SellerMessages;
