import React, { useEffect, useRef, useState } from 'react';
import { timeAgo } from '@/utils/datetime';
import { resolveNotificationTarget, type NotificationTarget } from '@/utils/notificationLink';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck, X } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { NotificationIcon } from './NotificationIcon';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { logger } from '@/config';

interface UserNotification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  action_url: string | null;
  is_read: boolean;
  created_at: string;
  metadata: Record<string, unknown>;
}

export const NotificationsPanel: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<UserNotification[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [panelPos, setPanelPos] = useState<{ top: number; right: number; width: number } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLDivElement>(null);

  // Pull unread count on mount; subscribe to realtime changes on
  // user_notifications for this user — refresh badge when rows arrive
  // or get marked read elsewhere.
  useEffect(() => {
    if (!user) {
      setUnreadCount(0);
      return;
    }
    let cancelled = false;
    const refresh = async () => {
      const { count } = await supabase
        .from('user_notifications')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .eq('is_read', false);
      if (!cancelled) setUnreadCount(count ?? 0);
    };
    refresh();
    const channel = supabase
      .channel(`notifications-bell-${user.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'user_notifications',
          filter: `user_id=eq.${user.id}`,
        },
        () => { refresh(); },
      )
      .subscribe();
    return () => {
      cancelled = true;
      channel.unsubscribe();
      supabase.removeChannel(channel);
    };
  }, [user]);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      const inPanel = panelRef.current?.contains(target);
      const inTrigger = triggerRef.current?.contains(target);
      if (!inPanel && !inTrigger) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  // Load notifications when panel opens
  useEffect(() => {
    if (!open || !user) return;
    let cancelled = false;
    setLoading(true);
    supabase
      .from('user_notifications')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(40)
      .then(({ data, error }) => {
        if (cancelled) return;
        setFailed(!!error);
        if (!error) setNotifications((data ?? []) as UserNotification[]);
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [open, user]);

  const markAllRead = async () => {
    if (!user) return;
    // Checked before the badge clears (#389). supabase-js resolves on an RLS denial
    // rather than throwing, so a refused mark-as-read emptied the panel and the unread
    // count came straight back on the next refresh — the classic user-visible form of
    // this bug, on 361 live notifications.
    const { error } = await supabase
      .from('user_notifications')
      .update({ is_read: true })
      .eq('user_id', user.id)
      .eq('is_read', false);
    if (error) return;
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    setUnreadCount(0);
  };

  // NEVER `navigate(n.action_url)` — `action_url` is a free string written by four runtimes and
  // navigate() reads any string as a path, so an absolute URL 404s. See utils/notificationLink.
  const handleClick = async (n: UserNotification, target: NotificationTarget) => {
    // Marking it read must not gate GOING there. A failed update used to `return`, so a transient
    // error swallowed the whole click — the panel stayed open and nothing moved, which is
    // indistinguishable from a dead notification. Being read is bookkeeping; the click is the
    // point, and an unread row the user has already opened is the harmless half of this.
    if (!n.is_read) {
      const { error } = await supabase
        .from('user_notifications')
        .update({ is_read: true })
        .eq('id', n.id);
      if (error) {
        logger.warn('Could not mark the notification read; navigating anyway', {
          service: 'NotificationsPanel',
          metadata: { id: n.id, error: error.message },
        });
      } else {
        setNotifications((prev) =>
          prev.map((x) => x.id === n.id ? { ...x, is_read: true } : x),
        );
        setUnreadCount((prev) => Math.max(0, prev - 1));
      }
    }
    setOpen(false);
    if (target.kind === 'route') navigate(target.to);
    else if (target.kind === 'external') window.open(target.href, '_blank', 'noopener,noreferrer');
  };

  const dismissOne = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    const { error } = await supabase
      .from('user_notifications').update({ is_read: true }).eq('id', id);
    if (error) return;
    setNotifications((prev) => prev.map((n) => n.id === id ? { ...n, is_read: true } : n));
    setUnreadCount((prev) => Math.max(0, prev - 1));
  };

  const handleToggle = () => {
    if (!open && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      // Cap the panel to the viewport (with 8px gutters) and clamp its right
      // offset so it never spills past the left edge on narrow screens — the
      // bell sits mid-bar, so a fixed 320px panel anchored to it would otherwise
      // run off-screen on mobile.
      const width = Math.min(320, window.innerWidth - 16);
      const rawRight = window.innerWidth - rect.right;
      const right = Math.min(Math.max(rawRight, 8), window.innerWidth - width - 8);
      setPanelPos({
        top: rect.bottom + window.scrollY + 8,
        right,
        width,
      });
    }
    setOpen((v) => !v);
  };

  return (
    <div className="relative" ref={triggerRef}>
      {/* Bell trigger */}
      <Button
        variant="ghost"
        size="icon"
        aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
        className="relative h-10 w-10"
        onClick={handleToggle}
      >
        <Bell className="w-5 h-5" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 h-4 min-w-4 px-1 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold flex items-center justify-center leading-none">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </Button>

      {/* Panel */}
      {open && panelPos && createPortal(
        <div ref={panelRef} style={{ position: 'absolute', top: panelPos.top, right: panelPos.right, width: panelPos.width, zIndex: 99999 }} className="rounded-2xl border bg-card shadow-xl overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b bg-card/80 backdrop-blur-sm">
            <span className="text-sm font-semibold">Notifications</span>
            {unreadCount > 0 && (
              <button
                className="flex items-center gap-1 text-xs text-primary hover:underline"
                onClick={markAllRead}
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Mark All Read
              </button>
            )}
          </div>

          {/* List */}
          <div className="max-h-[420px] overflow-y-auto divide-y">
            {loading ? (
              <div className="py-10 text-center text-xs text-muted-foreground">Loading…</div>
            ) : failed ? (
              <div className="py-10 text-center text-xs text-muted-foreground">Could not load your notifications. Close and open this panel to try again.</div>
            ) : notifications.length === 0 ? (
              <div className="py-10 text-center space-y-2">
                <Bell className="h-8 w-8 mx-auto text-muted-foreground/30" />
                <p className="text-xs text-muted-foreground"><NoneYet>No notifications yet</NoneYet></p>
              </div>
            ) : (
              notifications.map((n) => {
                // A row is a BUTTON only when it has somewhere to go. `video_ready` carried no
                // action_url and its dead row was pixel-identical to a live one.
                const target = resolveNotificationTarget(n.action_url);
                const canOpen = target.kind !== 'none';
                return (
                <div
                  key={n.id}
                  {...(canOpen ? {
                    role: 'button',
                    tabIndex: 0,
                    onClick: () => handleClick(n, target),
                    onKeyDown: (e: React.KeyboardEvent) => {
                      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void handleClick(n, target); }
                    },
                  } : {})}
                  className={`w-full text-left px-4 py-3 flex items-start gap-3 transition-colors group ${canOpen ? 'hover:bg-accent/50 cursor-pointer' : ''} ${!n.is_read ? 'bg-primary/5' : ''}`}
                >
                  {/* Icon */}
                  <div className="mt-0.5 shrink-0">
                    <NotificationIcon type={n.type} />
                  </div>

                  {/* Text */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <p className={`text-xs leading-snug ${!n.is_read ? 'font-semibold text-foreground' : 'text-foreground/80'}`}>
                        {n.title}
                      </p>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[10px] text-muted-foreground">{timeAgo(n.created_at)}</span>
                        {!n.is_read && (
                          <button
                            className={`transition-opacity p-0.5 rounded hover:bg-muted ${canOpen ? 'opacity-0 group-hover:opacity-100' : 'opacity-100'}`}
                            onClick={(e) => dismissOne(e, n.id)}
                            title="Dismiss"
                          >
                            <X className="h-3 w-3 text-muted-foreground" />
                          </button>
                        )}
                      </div>
                    </div>
                    {n.body && (
                      <p className="text-[11px] text-muted-foreground mt-0.5 line-clamp-2 leading-snug">
                        {n.body}
                      </p>
                    )}
                  </div>

                  {/* Unread dot */}
                  {!n.is_read && (
                    <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-[hsl(var(--accent-text))] shrink-0" />
                  )}
                </div>
                );
              })
            )}
          </div>

          {/* Footer */}
          <div className="border-t px-4 py-2 bg-muted/30">
            <button
              className="text-xs text-primary hover:underline w-full text-center"
              onClick={() => { setOpen(false); navigate('/notifications'); }}
            >
              View All Notifications
            </button>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
};
