import * as React from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { MessageThread } from '@/components/messages/MessageThread';
import { notificationsChanged } from '@/components/admin/AdminNotificationBell';
import {
  messageApi,
  type ThreadPayload,
  type ThreadMessage,
} from '@/lib/api';
import { useMessagePolling } from '@/lib/useMessagePolling';
import { sameThreadData } from '@/lib/messageChat';

const POLL_INTERVAL_MS = 4000;

/** /seller/messages/:id — the store's own conversation with Marcari23 admin. */
export const SellerMessageThread: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [thread, setThread] = React.useState<ThreadPayload | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const threadSeqRef = React.useRef(0);
  const activeIdRef = React.useRef<string | undefined>(id);
  const markingReadRef = React.useRef(false);

  const markReadAndSync = React.useCallback(async (conversationId: string) => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (markingReadRef.current) return;
    markingReadRef.current = true;
    try {
      await messageApi.sellerMarkRead(conversationId);
      setThread((prev) =>
        prev && prev.conversation.id === conversationId && prev.unreadCount > 0
          ? { ...prev, unreadCount: 0 }
          : prev,
      );
      notificationsChanged();
    } catch {
      // Ignore transient read-receipt failures; polling will retry.
    } finally {
      markingReadRef.current = false;
    }
  }, []);

  const loadThread = React.useCallback(
    async (mode: 'initial' | 'quiet' | 'manual' = 'initial') => {
      if (!id) return null;
      const seq = ++threadSeqRef.current;
      if (mode === 'initial') {
        setLoading(true);
        setError(null);
      }
      if (mode === 'manual') setRefreshing(true);
      try {
        const res = await messageApi.sellerMessages(id);
        if (seq !== threadSeqRef.current || activeIdRef.current !== id) return null;
        setThread((prev) => (sameThreadData(prev, res) ? prev : res));
        setError(null);
        if (res.unreadCount > 0) void markReadAndSync(id);
        return res;
      } catch (err: any) {
        if (mode !== 'quiet' && seq === threadSeqRef.current) {
          setError(err.message || 'Failed to load conversation');
        }
        return null;
      } finally {
        if (seq === threadSeqRef.current) {
          if (mode === 'initial') setLoading(false);
          if (mode === 'manual') setRefreshing(false);
        }
      }
    },
    [id, markReadAndSync],
  );

  React.useEffect(() => {
    activeIdRef.current = id;
    setThread(null);
    void loadThread('initial');
  }, [id, loadThread]);

  useMessagePolling(
    async () => {
      await loadThread('quiet');
    },
    POLL_INTERVAL_MS,
    Boolean(id),
  );

  const handleSend = React.useCallback(
    async (body: string, files?: File[]): Promise<ThreadMessage> => {
      if (!id) throw new Error('No conversation selected');
      const sent = await messageApi.sellerSendMessage(id, body, files);
      void loadThread('quiet');
      notificationsChanged();
      return sent;
    },
    [id, loadThread],
  );

  const currentThread = thread && thread.conversation.id === id ? thread : null;

  if (!currentThread && (loading || !error)) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!currentThread) {
    return (
      <div className="flex flex-col items-center justify-center h-64">
        <AlertCircle className="h-12 w-12 text-destructive mb-4" />
        <p className="text-lg font-semibold">Failed to Load Conversation</p>
        <p className="text-sm text-muted-foreground mt-2">{error || 'Conversation not found'}</p>
        <div className="mt-4 flex items-center gap-2">
          <Button variant="outline" onClick={() => loadThread('initial')}>
            Retry
          </Button>
          <Button variant="outline" onClick={() => navigate('/seller/messages')}>
            Back to Messages
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" onClick={() => navigate('/seller/messages')}>
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div className="flex-1 min-w-0">
          <h1 className="font-display text-lg font-bold truncate">
            {currentThread.order?.orderNumber
              ? `Order ${currentThread.order.orderNumber}`
              : currentThread.conversation.subject || 'Marcari23 Admin'}
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            Conversation with Marcari23 management
            {currentThread.order?.status ? ` · ${currentThread.order.status.replace(/_/g, ' ')}` : ''}
          </p>
        </div>
        {currentThread.order && (
          <Badge variant="info" size="sm">
            {currentThread.order.status.replace(/_/g, ' ')}
          </Badge>
        )}
      </div>

      <MessageThread
        conversationKey={id || ''}
        messages={currentThread.messages}
        viewerRole="seller"
        sendMessage={handleSend}
        title={
          currentThread.order?.orderNumber
            ? `Order ${currentThread.order.orderNumber}`
            : currentThread.conversation.subject || 'Marcari23 Admin'
        }
        subtitle={`Marcari23 management${currentThread.order?.status ? ` · ${currentThread.order.status.replace(/_/g, ' ')}` : ''}`}
        onRefresh={() => {
          void loadThread('manual');
        }}
        refreshing={refreshing}
      />
    </div>
  );
};

export default SellerMessageThread;
