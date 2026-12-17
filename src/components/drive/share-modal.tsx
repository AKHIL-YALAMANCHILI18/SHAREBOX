'use client';

import React, { useState, useEffect } from 'react';
import { X, UserPlus, Link2, Trash2, Clock, Shield, Check, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { CopyButton } from '@/components/ui/copy-button';
import { formatTimeRemaining } from '@/lib/utils';
import type { AppUser, DriveFile, FileShareRecord, PublicLinkRecord, ShareRole } from '@/types';

export interface ShareModalProps {
  file: DriveFile;
  onClose: () => void;
  onUpdated: () => void;
}

export function ShareModal({ file, onClose, onUpdated }: ShareModalProps) {
  const [targetUsername, setTargetUsername] = useState('');
  const [role, setRole] = useState<ShareRole>('viewer');
  const [shares, setShares] = useState<FileShareRecord[]>(file.shares || []);
  const [publicLinks, setPublicLinks] = useState<PublicLinkRecord[]>(file.public_links || []);
  const [suggestedUsers, setSuggestedUsers] = useState<AppUser[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isCreatingLink, setIsCreatingLink] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const loadPermissions = async () => {
    try {
      const res = await fetch(`/api/drive/files/${file.id}/shares`);
      if (!res.ok) return;
      const data = await res.json();
      setShares(data.shares || []);
      setPublicLinks(data.publicLinks || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadPermissions();
    fetch('/api/users/search')
      .then((r) => (r.ok ? r.json() : { users: [] }))
      .then((d) => setSuggestedUsers(d.users || []))
      .catch(() => {});
  }, [file.id]);

  const handleShareUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetUsername.trim()) return;
    setIsLoading(true);
    setError(null);
    setStatusMessage(null);

    try {
      const res = await fetch(`/api/drive/files/${file.id}/shares`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: targetUsername.trim(), role }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to share file');
      }

      setTargetUsername('');
      setStatusMessage(`Shared with @${data.share.shared_with_username} as ${role}.`);
      await loadPermissions();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to share file');
    } finally {
      setIsLoading(false);
    }
  };

  const handleRevokeShare = async (shareId: string) => {
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/drive/files/${file.id}/shares/${shareId}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to revoke access');
      }
      setStatusMessage('User access revoked.');
      await loadPermissions();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke access');
    }
  };

  const handleCreatePublicLink = async () => {
    setIsCreatingLink(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/drive/files/${file.id}/public-link`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create public link');
      }
      setStatusMessage('Public link created (automatically expires in 7 days).');
      await loadPermissions();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create public link');
    } finally {
      setIsCreatingLink(false);
    }
  };

  const handleRevokePublicLink = async (linkId: string) => {
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/drive/files/${file.id}/public-link/${linkId}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to revoke public link');
      }
      setStatusMessage('Public link revoked.');
      await loadPermissions();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke public link');
    }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-surface border border-sb-border rounded-2xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-primary-text flex items-center gap-2">
              <Shield className="w-4 h-4 text-accent" />
              <span>Share & Access Control</span>
            </h3>
            <p className="text-xs text-secondary-text truncate max-w-sm mt-0.5">{file.original_name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-secondary-text hover:text-primary-text hover:bg-zinc-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="flex items-start gap-2 p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-error">
            <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {statusMessage && (
          <div className="flex items-center gap-2 p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
            <Check className="w-4 h-4 flex-shrink-0" />
            <span>{statusMessage}</span>
          </div>
        )}

        {/* Section 1: Share with User */}
        <form onSubmit={handleShareUser} className="space-y-3">
          <label className="block text-xs font-semibold text-primary-text">
            Share with a user
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="flex-1">
              <Input
                placeholder="Enter username"
                value={targetUsername}
                onChange={(e) => setTargetUsername(e.target.value)}
              />
            </div>
            <select
              aria-label="Permission role"
              value={role}
              onChange={(e) => setRole(e.target.value as ShareRole)}
              className="h-10 px-3 rounded-lg border border-sb-border bg-surface text-xs font-medium text-primary-text focus:outline-none focus:ring-2 focus:ring-accent/20"
            >
              <option value="viewer">Viewer (Read only)</option>
              <option value="editor">Editor (Can edit)</option>
            </select>
            <Button type="submit" variant="primary" isLoading={isLoading} leftIcon={<UserPlus className="w-3.5 h-3.5" />}>
              Share
            </Button>
          </div>

          {suggestedUsers.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[11px] text-secondary-text">Users:</span>
              {suggestedUsers.slice(0, 6).map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => setTargetUsername(u.username)}
                  className="text-[11px] px-2 py-0.5 rounded-full bg-zinc-100 hover:bg-indigo-50 hover:text-accent text-secondary-text border border-sb-border transition-colors"
                >
                  @{u.username}
                </button>
              ))}
            </div>
          )}
        </form>

        {/* Active User Shares */}
        <div className="space-y-2 border-t border-sb-border pt-4">
          <p className="text-xs font-semibold text-primary-text">
            People with access ({shares.length})
          </p>
          {shares.length === 0 ? (
            <p className="text-xs text-secondary-text">Not shared with any specific users yet.</p>
          ) : (
            <div className="space-y-2">
              {shares.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-background border border-sb-border"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-primary-text truncate">
                      {s.shared_with_display_name || s.shared_with_username}{' '}
                      <span className="text-secondary-text">(@{s.shared_with_username})</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <Badge variant={s.role === 'editor' ? 'accent' : 'default'}>
                      {s.role === 'editor' ? 'Editor' : 'Viewer'}
                    </Badge>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleRevokeShare(s.id)}
                      className="text-error hover:bg-red-50 h-7 px-2"
                      title="Revoke user access"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span className="ml-1 text-[11px]">Revoke</span>
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Section 2: Public Link (SA-03: 7-Day Expiry) */}
        <div className="space-y-3 border-t border-sb-border pt-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-primary-text">Public Link</p>
              <p className="text-[11px] text-secondary-text">
                Automatically expires after 7 days. Can be revoked anytime.
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              isLoading={isCreatingLink}
              onClick={handleCreatePublicLink}
              leftIcon={<Link2 className="w-3.5 h-3.5" />}
            >
              Create 7-Day Link
            </Button>
          </div>

          {publicLinks.length === 0 ? (
            <p className="text-xs text-secondary-text">No active public links.</p>
          ) : (
            <div className="space-y-2">
              {publicLinks.map((l) => {
                const fullUrl = `${origin}/s/${l.token}`;
                return (
                  <div
                    key={l.id}
                    className="p-2.5 rounded-lg bg-background border border-sb-border space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-primary-text truncate">
                        {fullUrl}
                      </span>
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <CopyButton value={fullUrl} label="Copy" copiedLabel="Copied" size="sm" variant="secondary" />
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleRevokePublicLink(l.id)}
                          className="text-error hover:bg-red-50 h-7 px-2"
                          title="Revoke public link"
                        >
                          Revoke
                        </Button>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 text-[11px] text-secondary-text">
                      <Clock className="w-3 h-3 text-accent" />
                      <span>Expires in {formatTimeRemaining(l.expires_at)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
