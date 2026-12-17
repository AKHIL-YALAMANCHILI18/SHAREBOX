'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Box,
  FolderOpen,
  Users,
  Share2,
  ShieldCheck,
  Upload,
  Download,
  Pencil,
  Trash2,
  LogOut,
  FileText,
  KeyRound,
  Activity,
  Lock,
  Link2,
  AlertCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { Hero } from '@/components/landing/hero';
import { ShareModal } from './share-modal';
import { EditFileModal } from './edit-file-modal';
import { formatFileSize } from '@/lib/utils';
import type { AppUser, AuditLogRecord, DriveFile } from '@/types';

type ActiveTab = 'mine' | 'shared' | 'team' | 'rooms' | 'audit';

export interface DriveWorkspaceProps {
  initialUser: AppUser;
}

export function DriveWorkspace({ initialUser }: DriveWorkspaceProps) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('mine');
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shareModalFile, setShareModalFile] = useState<DriveFile | null>(null);
  const [editModalFile, setEditModalFile] = useState<DriveFile | null>(null);

  const loadTabContent = useCallback(async (tab: ActiveTab) => {
    if (tab === 'rooms') {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      if (tab === 'audit') {
        const res = await fetch('/api/drive/audit');
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load audit logs');
        setAuditLogs(data.logs || []);
      } else {
        const res = await fetch(`/api/drive/files?scope=${tab}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load files');
        setFiles(data.files || []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load data');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTabContent(activeTab);
  }, [activeTab, loadTabContent]);

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setIsUploading(true);
    setError(null);
    const target = activeTab === 'team' ? 'team' : 'mine';

    try {
      for (const file of Array.from(fileList)) {
        // 1. Initialize upload & get signed URL
        const initRes = await fetch('/api/drive/files', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileName: file.name,
            fileSize: file.size,
            mimeType: file.type || 'application/octet-stream',
            target,
          }),
        });
        const initData = await initRes.json().catch(() => ({}));
        if (!initRes.ok) {
          throw new Error(initData.error || `Failed to initiate upload for ${file.name}`);
        }

        // 2. PUT directly to private Supabase Storage signed URL
        const putRes = await fetch(initData.signedUrl, {
          method: 'PUT',
          headers: { 'Content-Type': file.type || 'application/octet-stream' },
          body: file,
        });
        if (!putRes.ok) {
          throw new Error(`Storage upload failed for ${file.name}`);
        }

        // 3. Confirm completion
        const confirmRes = await fetch(`/api/drive/files/${initData.file.id}/confirm`, {
          method: 'POST',
        });
        if (!confirmRes.ok) {
          throw new Error(`Failed to finalize upload for ${file.name}`);
        }
      }

      await loadTabContent(activeTab);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDownload = async (file: DriveFile) => {
    setError(null);
    try {
      const res = await fetch(`/api/drive/files/${file.id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Download failed');

      const a = document.createElement('a');
      a.href = data.downloadUrl;
      a.download = file.original_name;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed');
    }
  };

  const handleDelete = async (file: DriveFile) => {
    setError(null);
    try {
      const res = await fetch(`/api/drive/files/${file.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to delete file');
      await loadTabContent(activeTab);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete file');
    }
  };

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.refresh();
  };

  const navItems: { id: ActiveTab; label: string; icon: React.ReactNode }[] = [
    { id: 'mine', label: 'My Files', icon: <FolderOpen className="w-4 h-4" /> },
    { id: 'shared', label: 'Shared with me', icon: <Share2 className="w-4 h-4" /> },
    { id: 'team', label: 'Customer Shifts Team', icon: <Users className="w-4 h-4" /> },
    { id: 'rooms', label: 'Quick Transfer Rooms', icon: <KeyRound className="w-4 h-4" /> },
    { id: 'audit', label: 'Security & Audit', icon: <Activity className="w-4 h-4" /> },
  ];

  return (
    <div className="flex-1 flex flex-col bg-background">
      {/* Sticky Workspace Header */}
      <header className="w-full border-b border-sb-border/80 bg-surface sticky top-0 z-40">
        <div className="container-wide h-16 flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-primary-text flex items-center justify-center text-white shadow-subtle">
              <Box className="w-4 h-4 text-indigo-400" />
            </div>
            <span className="font-bold tracking-tight text-base text-primary-text">
              SHAREBOX
            </span>
            <Badge variant="accent" className="hidden sm:inline-flex">
              Access Control
            </Badge>
          </Link>

          <div className="flex items-center gap-3">
            <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-background border border-sb-border text-xs">
              <Lock className="w-3.5 h-3.5 text-accent" />
              <span className="font-semibold text-primary-text">{initialUser.display_name}</span>
              <span className="text-secondary-text">(@{initialUser.username})</span>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleLogout}
              leftIcon={<LogOut className="w-3.5 h-3.5" />}
              className="text-secondary-text hover:text-error"
            >
              Sign Out
            </Button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="container-wide py-6 sm:py-8 space-y-6 flex-1">
        {/* Responsive Navigation Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none border-b border-sb-border">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium border-b-2 whitespace-nowrap transition-colors ${
                  active
                    ? 'border-accent text-accent font-semibold'
                    : 'border-transparent text-secondary-text hover:text-primary-text'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {error && (
          <div className="flex items-center gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-error">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Quick Transfer Rooms Tab */}
        {activeTab === 'rooms' && <Hero />}

        {/* Drive Views: My Files, Shared with me, Customer Shifts Team */}
        {(activeTab === 'mine' || activeTab === 'shared' || activeTab === 'team') && (
          <div className="space-y-5">
            {/* Section Banner + Upload Control */}
            <Card className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-zinc-200">
              <div className="space-y-1">
                <h1 className="text-lg font-bold text-primary-text flex items-center gap-2">
                  {activeTab === 'mine' && 'My Files'}
                  {activeTab === 'shared' && 'Shared with me'}
                  {activeTab === 'team' && 'Customer Shifts Team — Shared Folder'}
                </h1>
                <p className="text-xs text-secondary-text">
                  {activeTab === 'mine' &&
                    'Upload files, assign Viewer or Editor permissions, create 7-day public links, or revoke access anytime.'}
                  {activeTab === 'shared' &&
                    'Files shared with you by other users. Editors can rename or update notes; Viewers have read-only access.'}
                  {activeTab === 'team' &&
                    'Shared team folder where every Customer Shifts Team member can add, view, edit, and download files.'}
                </p>
              </div>

              {(activeTab === 'mine' || activeTab === 'team') && (
                <div className="flex-shrink-0">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => handleUploadFiles(e.target.files)}
                  />
                  <Button
                    variant="primary"
                    isLoading={isUploading}
                    onClick={() => fileInputRef.current?.click()}
                    leftIcon={<Upload className="w-4 h-4" />}
                  >
                    {activeTab === 'team' ? 'Add File to Team Folder' : 'Upload File'}
                  </Button>
                </div>
              )}
            </Card>

            {/* File List */}
            {isLoading ? (
              <div className="py-12 flex justify-center text-accent">
                <Spinner size="lg" />
              </div>
            ) : files.length === 0 ? (
              <Card className="p-10 text-center space-y-2 border-dashed border-zinc-300 bg-surface/60">
                <FileText className="w-8 h-8 text-secondary-text mx-auto opacity-60" />
                <p className="text-sm font-medium text-primary-text">
                  {activeTab === 'mine' && 'No files uploaded yet'}
                  {activeTab === 'shared' && 'No files have been shared with you yet'}
                  {activeTab === 'team' && 'The Customer Shifts Team folder is currently empty'}
                </p>
                <p className="text-xs text-secondary-text">
                  {activeTab === 'shared'
                    ? 'When someone shares a file with your username, it will appear here.'
                    : 'Upload a file above to get started.'}
                </p>
              </Card>
            ) : (
              <div className="space-y-2.5">
                {files.map((file) => {
                  const canEdit = file.my_role === 'owner' || file.my_role === 'editor';
                  const isOwner = file.my_role === 'owner';
                  const activeSharesCount = file.shares?.length || 0;
                  const activeLinksCount = file.public_links?.length || 0;

                  return (
                    <Card
                      key={file.id}
                      className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 border-zinc-200 hover:border-zinc-300 transition-colors"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-lg bg-accent-light border border-indigo-100 flex items-center justify-center text-accent flex-shrink-0">
                          <FileText className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-primary-text truncate max-w-xs sm:max-w-md">
                              {file.original_name}
                            </p>
                            <Badge variant={file.my_role === 'viewer' ? 'default' : 'accent'}>
                              {file.my_role === 'owner'
                                ? 'Owner'
                                : file.my_role === 'editor'
                                ? 'Editor'
                                : 'Viewer'}
                            </Badge>
                            {file.is_team_file && <Badge variant="success">Team Folder</Badge>}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-secondary-text">
                            <span>{formatFileSize(file.size)}</span>
                            <span>v{file.version}</span>
                            {file.shared_by && <span>Shared by {file.shared_by}</span>}
                            {activeTab === 'team' && file.owner_display_name && (
                              <span>Added by {file.owner_display_name} (@{file.owner_username})</span>
                            )}
                            {isOwner && activeSharesCount > 0 && (
                              <span className="text-accent font-medium">
                                {activeSharesCount} user {activeSharesCount === 1 ? 'share' : 'shares'}
                              </span>
                            )}
                            {isOwner && activeLinksCount > 0 && (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                <Link2 className="w-3 h-3" />
                                {activeLinksCount} public {activeLinksCount === 1 ? 'link' : 'links'}
                              </span>
                            )}
                          </div>

                          {file.notes && (
                            <p className="text-xs text-secondary-text bg-background px-2.5 py-1 rounded-md border border-sb-border/60">
                              {file.notes}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => handleDownload(file)}
                          leftIcon={<Download className="w-3.5 h-3.5" />}
                        >
                          Download
                        </Button>

                        {canEdit && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setEditModalFile(file)}
                            leftIcon={<Pencil className="w-3.5 h-3.5" />}
                          >
                            Edit
                          </Button>
                        )}

                        {isOwner && (
                          <>
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() => setShareModalFile(file)}
                              leftIcon={<Share2 className="w-3.5 h-3.5" />}
                            >
                              Share
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleDelete(file)}
                              className="text-error hover:bg-red-50"
                              title="Delete file"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </>
                        )}
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Security & Audit Tab (SA-01) */}
        {activeTab === 'audit' && (
          <div className="space-y-5">
            <Card className="p-5 space-y-3 border-zinc-200">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-accent" />
                <h1 className="text-lg font-bold text-primary-text">
                  Security & Regulatory Compliance (SA-01 – SA-04)
                </h1>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="p-3 rounded-lg bg-background border border-sb-border">
                  <p className="font-semibold text-primary-text">SA-01 Compliance</p>
                  <p className="text-secondary-text mt-0.5">scrypt password hashing, strict RLS, private signed URLs & audit logging.</p>
                </div>
                <div className="p-3 rounded-lg bg-background border border-sb-border">
                  <p className="font-semibold text-primary-text">SA-02 Password Auth</p>
                  <p className="text-secondary-text mt-0.5">Username & password authentication required to access shared content.</p>
                </div>
                <div className="p-3 rounded-lg bg-background border border-sb-border">
                  <p className="font-semibold text-primary-text">SA-03 7-Day Link Expiry</p>
                  <p className="text-secondary-text mt-0.5">Every public link automatically expires 7 days after creation.</p>
                </div>
                <div className="p-3 rounded-lg bg-background border border-sb-border">
                  <p className="font-semibold text-primary-text">SA-04 Team Folder</p>
                  <p className="text-secondary-text mt-0.5">Customer Shifts Team shared folder enabled for all members.</p>
                </div>
              </div>
            </Card>

            <Card className="p-5 space-y-3 border-zinc-200">
              <h2 className="text-sm font-bold text-primary-text">Recent Security Audit Events</h2>
              {isLoading ? (
                <div className="py-8 flex justify-center text-accent">
                  <Spinner />
                </div>
              ) : auditLogs.length === 0 ? (
                <p className="text-xs text-secondary-text">No audit events recorded yet.</p>
              ) : (
                <div className="divide-y divide-sb-border">
                  {auditLogs.map((log) => (
                    <div key={log.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                      <div className="flex items-center gap-2">
                        <Badge variant="default">{log.action}</Badge>
                        <span className="text-primary-text font-medium">
                          {log.details?.fileName || log.details?.username || log.target_type || 'system'}
                        </span>
                        {log.details?.sharedWith && (
                          <span className="text-secondary-text">
                            → @{log.details.sharedWith} ({log.details.role})
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-secondary-text font-mono">
                        {new Date(log.created_at).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        )}
      </main>

      {shareModalFile && (
        <ShareModal
          file={shareModalFile}
          onClose={() => setShareModalFile(null)}
          onUpdated={() => loadTabContent(activeTab)}
        />
      )}

      {editModalFile && (
        <EditFileModal
          file={editModalFile}
          onClose={() => setEditModalFile(null)}
          onSaved={() => loadTabContent(activeTab)}
        />
      )}
    </div>
  );
}
