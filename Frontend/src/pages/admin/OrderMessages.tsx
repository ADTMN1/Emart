import * as React from 'react';
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom';
import {
  ArrowLeft,
  Loader2,
  AlertCircle,
  MessageSquare,
  Store,
  ChevronRight,
  CheckCircle2,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { useToast } from '@/components/ui/Toast';
import { MessageThread } from '@/components/messages/MessageThread';
import { notificationsChanged } from '@/components/admin/AdminNotificationBell';
import {
  messageApi,
  type AdminOrderConversations,
  type ThreadPayload,
  type ThreadMessage,
} from '@/lib/api';
import { cn } from '@/lib/utils';
import { useMessagePolling } from '@/lib/useMessagePolling';
import {
  applySentToSummaries,
  normalizeActiveUnread,
  sameOrderOverview,
  sameThreadData,
} from '@/lib/messageChat';

const POLL_INTERVAL_MS = 4000;

/**
 * /admin/orders/:orderId/messages — one conversation per (order, seller).
 * Admins can view existing conversations or start one with any APPROVED seller
 * whose products are in the order (the seller is validated server-side).
 */
export const AdminOrderMessages: React.FC = () => {
  const { orderId } = useParams<{ orderId: string }>();
  const [searchParams] = useSearchParams();
  const deepLinkConv = searchParams.get('conversationId');
  const navigate = useNavigate();
  const { toast } = useToast();

  const [data, setData] = React.useState<AdminOrderConversations | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [thread, setThread] = React.useState<ThreadPayload | null>(null);
  const [activeConv, setActiveConv] = React.useState<string | null>(null);
  const [threadLoading, setThreadLoading] = React.useState(false);
  const [startingSeller, setStartingSeller] = React.useState<string | null>(null);

  const threadSeqRef = React.useRef(0);
  const activeConvRef = React.useRef<string | null>(null);
  const markingReadRef = React.useRef<Set<string>>(new Set());

  const loadOverview = React.useCallback(
    async (quiet = false) => {
      if (!orderId) return;
      if (!quiet) setLoading(true);
      try {
        const res = await messageApi.adminConversations(orderId);
        setData((prev) => {
          const activeId = activeConvRef.current;
          const visible =
            typeof document === 'undefined' || document.visibilityState !== 'hidden';
          const normalized: AdminOrderConversations = {
            ...res,
            conversations: normalizeActiveUnread(res.conversations || [], activeId, visible),
          };
          return sameOrderOverview(prev, normalized) ? prev : normalized;
        });
        setError(null);
      } catch (err: any) {
        if (!quiet) setError(err.message || 'Failed to load conversations');
      } finally {
        if (!quiet) setLoading(false);
      }
    },
    [orderId],
  );

  const markReadAndSync = React.useCallback(async (conversationId: string) => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (markingReadRef.current.has(conversationId)) return;
    markingReadRef.current.add(conversationId);
    try {
      await messageApi.adminMarkRead(conversationId);
      setData((prev) => {
        if (!prev || !prev.conversations.some((c) => c.id === conversationId && c.unreadCount > 0)) {
          return prev;
        }
        return {
          ...prev,
          conversations: prev.conversations.map((c) =>
            c.id === conversationId ? { ...c, unreadCount: 0 } : c,
          ),
        };
      });
      notificationsChanged();
    } catch {
      // Ignore transient read-receipt failures; polling will retry.
    } finally {
      markingReadRef.current.delete(conversationId);
    }
  }, []);

  const loadThread = React.useCallback(
    async (conversationId: string, quiet = false) => {
      const seq = ++threadSeqRef.current;
      const switching = activeConvRef.current !== conversationId;
      activeConvRef.current = conversationId;
      if (switching) {
        setActiveConv(conversationId);
        setThread(null);
      }
      if (!quiet) setThreadLoading(true);
      try {
        const threadRes = await messageApi.adminMessages(conversationId);
        if (seq !== threadSeqRef.current || activeConvRef.current !== conversationId) return null;
        setThread((prev) => (sameThreadData(prev, threadRes) ? prev : threadRes));
        setActiveConv(conversationId);
        if (!quiet || threadRes.unreadCount > 0) void markReadAndSync(conversationId);
        return threadRes;
      } catch (err: any) {
        if (!quiet && seq === threadSeqRef.current) {
          toast({
            variant: 'error',
            title: 'Failed to load messages',
            description: err.message || 'Could not load the conversation.',
          });
        }
        return null;
      } finally {
        if (!quiet && seq === threadSeqRef.current) setThreadLoading(false);
      }
    },
    [toast, markReadAndSync],
  );

  React.useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  // Resolve a conversation automatically once the overview loads:
  //  - one seller + existing conversation  -> open it
  //  - one seller + no conversation yet    -> get-or-create and open (empty thread)
  //  - multiple sellers + one conversation -> open that one; otherwise let the
  //    admin pick which seller to message (one conversation per order+seller).
  const autoResolvedRef = React.useRef(false);
  React.useEffect(() => {
    autoResolvedRef.current = false;
    activeConvRef.current = null;
    threadSeqRef.current += 1;
    setActiveConv(null);
    setThread(null);
  }, [orderId]);

  React.useEffect(() => {
    if (!data || !orderId || autoResolvedRef.current || thread || threadLoading) {
      return;
    }
    if (deepLinkConv && data.conversations.some((c) => c.id === deepLinkConv)) {
      autoResolvedRef.current = true;
      loadThread(deepLinkConv);
      return;
    }
    if (data.sellers.length === 0) {
      autoResolvedRef.current = true;
      return;
    }
    if (data.sellers.length === 1) {
      autoResolvedRef.current = true;
      const conv = data.conversations.find((c) => c.sellerId === data.sellers[0].id);
      if (conv) {
        loadThread(conv.id);
      } else {
        (async () => {
          setStartingSeller(data.sellers[0].id);
          try {
            const res = await messageApi.adminEnsureConversation(
              orderId,
              data.sellers[0].id,
            );
            await loadOverview();
            await loadThread(res.id);
          } catch (err: any) {
            toast({
              variant: 'error',
              title: 'Could not start conversation',
              description: err.message || 'Please try again.',
            });
          } finally {
            setStartingSeller(null);
          }
        })();
      }
      return;
    }
    if (data.conversations.length === 1) {
      autoResolvedRef.current = true;
      loadThread(data.conversations[0].id);
    }
  }, [data, thread, threadLoading, loadThread, loadOverview, orderId, toast, deepLinkConv]);

  const handleStart = async (sellerId: string) => {
    if (!orderId) return;
    autoResolvedRef.current = true;
    setStartingSeller(sellerId);
    try {
      const res = await messageApi.adminEnsureConversation(orderId, sellerId);
      await Promise.all([loadOverview(true), loadThread(res.id)]);
    } catch (err: any) {
      toast({
        variant: 'error',
        title: 'Could not start conversation',
        description: err.message || 'Please try again.',
      });
    } finally {
      setStartingSeller(null);
    }
  };

  const refreshVisible = React.useCallback(async () => {
    const convId = activeConvRef.current;
    await Promise.all([
      loadOverview(true),
      convId ? loadThread(convId, true) : Promise.resolve(),
    ]);
  }, [loadOverview, loadThread]);

  useMessagePolling(refreshVisible, POLL_INTERVAL_MS, Boolean(orderId));

  const handleSend = React.useCallback(
    async (body: string, files?: File[]): Promise<ThreadMessage> => {
      const convId = activeConv;
      if (!convId) throw new Error('No conversation selected');
      const sent = await messageApi.adminSendMessage(convId, body, files);
      setData((prev) =>
        prev
          ? { ...prev, conversations: applySentToSummaries(prev.conversations, convId, sent, false) }
          : prev,
      );
      if (activeConvRef.current === convId) void loadThread(convId, true);
      void loadOverview(true);
      notificationsChanged();
      return sent;
    },
    [activeConv, loadOverview, loadThread],
  );

  const activeThread = thread && thread.conversation.id === activeConv ? thread : null;

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center h-96">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex flex-col items-center justify-center h-96">
        <AlertCircle className="h-12 w-12 text-destructive mb-4" />
        <p className="text-lg font-semibold">Failed to Load Conversations</p>
        <p className="text-sm text-muted-foreground mt-2">{error || 'Order not found'}</p>
        <Button className="mt-4" variant="outline" onClick={() => loadOverview()}>
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => navigate(`/admin/orders/${orderId}`)}
        >
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div className="flex-1">
          <h1 className="font-display text-2xl lg:text-3xl font-bold">
            Order {data.order.orderNumber}
          </h1>
          <p className="text-muted-foreground mt-1">
            Messaging between Marcari23 admin and sellers on this order
          </p>
        </div>
        <Badge variant="info" className="text-sm px-3 py-1">
          {data.order.status.replace(/_/g, ' ')}
        </Badge>
      </div>

      {data.sellers.length === 0 ? (
        <Card>
          <CardContent className="p-12 flex flex-col items-center justify-center text-center">
            <Store className="h-10 w-10 text-muted-foreground mb-4" />
            <p className="font-semibold">No seller stores on this order</p>
            <p className="text-sm text-muted-foreground mt-1 max-w-sm">
              This order contains no items from approved third-party sellers, so there is
              nothing to message.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-6 items-start">
          {/* Sellers / conversations */}
          <Card className="lg:sticky lg:top-20">
            <CardContent className="p-3 space-y-1">
              <p className="px-2 pt-1 pb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                Sellers on this order ({data.sellers.length})
              </p>
              {data.sellers.map((seller) => {
                const conv = data.conversations.find((c) => c.sellerId === seller.id);
                const active = conv?.id === activeConv;
                return (
                  <div
                    key={seller.id}
                    className={cn(
                      'rounded-lg p-3 transition-colors',
                      active ? 'bg-primary-50 border border-primary-200' : 'hover:bg-muted/50 border border-transparent',
                    )}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={cn(
                          'h-9 w-9 rounded-lg flex items-center justify-center shrink-0',
                          active ? 'bg-primary text-white' : 'bg-muted text-muted-foreground',
                        )}
                      >
                        <Store className="h-4 w-4" />
                      </span>
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold text-sm truncate">{seller.storeName}</p>
                        {conv?.lastMessage ? (
                          <p className="text-xs text-muted-foreground truncate mt-0.5">
                             {conv.lastMessage.preview || conv.lastMessage.body || `${conv.lastMessage.attachmentCount || 1} attachment(s)`}
                          </p>
                        ) : (
                          <p className="text-xs text-muted-foreground mt-0.5">No messages yet</p>
                        )}
                      </div>
                      {conv && conv.unreadCount > 0 && (
                        <span className="h-5 min-w-5 px-1.5 rounded-full bg-destructive text-white text-[10px] font-bold flex items-center justify-center">
                          {conv.unreadCount}
                        </span>
                      )}
                    </div>
                    <div className="mt-2">
                      {conv ? (
                        <Button
                          variant={active ? 'primary' : 'outline'}
                          size="sm"
                          className="w-full"
                          rightIcon={<ChevronRight className="h-4 w-4" />}
                          onClick={() => {
                            autoResolvedRef.current = true;
                            void loadThread(conv.id);
                          }}
                        >
                          {active ? 'Viewing conversation' : 'Open conversation'}
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          className="w-full"
                          isLoading={startingSeller === seller.id}
                          leftIcon={<MessageSquare className="h-4 w-4" />}
                          onClick={() => handleStart(seller.id)}
                        >
                          Start conversation
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>

          {/* Thread */}
          <div className="space-y-4">
            {activeConv ? (
              <>
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <p className="text-sm text-muted-foreground">
                    Conversation with{' '}
                    <span className="font-semibold text-foreground">
                      {activeThread?.seller?.storeName ||
                        data.sellers.find((s) => s.id === data.conversations.find((c) => c.id === activeConv)?.sellerId)?.storeName ||
                        'Seller'}
                    </span>
                  </p>
                  <Link
                    to={`/admin/orders/${orderId}`}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    View order details
                  </Link>
                </div>
                <MessageThread
                  conversationKey={activeConv}
                  messages={activeThread?.messages || []}
                  loadingMessages={!activeThread && threadLoading}
                  viewerRole="admin"
                  sendMessage={handleSend}
                  title={
                    activeThread?.seller?.storeName ||
                    data.sellers.find((s) => s.id === data.conversations.find((c) => c.id === activeConv)?.sellerId)?.storeName ||
                    'Seller'
                  }
                  subtitle={`Order ${data.order.orderNumber} · Marcari23 admin`}
                  onRefresh={() => {
                    if (activeConvRef.current) void loadThread(activeConvRef.current);
                  }}
                  refreshing={threadLoading}
                />
              </>
            ) : threadLoading ? (
              <div className="flex items-center justify-center h-64">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
              </div>
            ) : (
              <Card>
                <CardContent className="p-12 flex flex-col items-center justify-center text-center">
                  <MessageSquare className="h-10 w-10 text-muted-foreground mb-4" />
                  <p className="font-semibold">Select a conversation</p>
                  <p className="text-sm text-muted-foreground mt-1 max-w-sm">
                    Choose a seller on the left to open or start an order conversation.
                  </p>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminOrderMessages;