'use client';

import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { Box, Download, Clock, AlertTriangle, ShieldCheck, ArrowLeft } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { formatFileSize, formatTimeRemaining } from '@/lib/utils';

interface PublicFileResponse {
  file: {
    id: string;
    name: string;
    mimeType: string;
    size: number;
    ownerName: string;
  };
  expiresAt: string;
  downloadUrl: string;
}

export default function PublicSharePage() {
  const params = useParams<{ token: string }>();
  const token = params?.token;
  const [data, setData] = useState<PublicFileResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!token) return;
    async function loadPublicFile() {
      setIsLoading(true);
      try {
        const res = await fetch(`/api/public-links/${token}`);
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(json.error || 'This link is invalid or has expired.');
        }
        setData(json);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load public file');
      } finally {
        setIsLoading(false);
      }
    }
    loadPublicFile();
  }, [token]);

  return (
    <div className="flex-1 flex flex-col bg-background">
      <header className="w-full border-b border-sb-border/80 bg-surface">
        <div className="container-wide h-16 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-primary-text flex items-center justify-center text-white">
              <Box className="w-4 h-4 text-indigo-400" />
            </div>
            <span className="font-bold tracking-tight text-base text-primary-text">SHAREBOX</span>
          </Link>
        </div>
      </header>

      <main className="container-tight py-16 flex-1 flex items-center justify-center">
        <Card className="max-w-md w-full p-8 text-center space-y-5 border-zinc-200 shadow-card">
          {isLoading ? (
            <div className="py-8 flex flex-col items-center gap-3 text-accent">
              <Spinner size="lg" />
              <p className="text-xs text-secondary-text">Verifying public share link...</p>
            </div>
          ) : error || !data ? (
            <>
              <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h1 className="text-lg font-bold text-primary-text">Link Unavailable</h1>
                <p className="text-xs text-secondary-text">{error}</p>
              </div>
              <Link href="/" className="block pt-2">
                <Button variant="secondary" fullWidth leftIcon={<ArrowLeft className="w-4 h-4" />}>
                  Go to SHAREBOX
                </Button>
              </Link>
            </>
          ) : (
            <>
              <div className="w-12 h-12 rounded-xl bg-accent-light border border-indigo-200 text-accent flex items-center justify-center mx-auto">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h1 className="text-lg font-bold text-primary-text break-all">{data.file.name}</h1>
                <p className="text-xs text-secondary-text">
                  Shared by {data.file.ownerName} • {formatFileSize(data.file.size)}
                </p>
              </div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-background border border-sb-border text-[11px] text-secondary-text">
                <Clock className="w-3.5 h-3.5 text-accent" />
                <span>Expires in {formatTimeRemaining(data.expiresAt)} (7-day public link)</span>
              </div>
              <a
                href={data.downloadUrl}
                download={data.file.name}
                target="_blank"
                rel="noopener noreferrer"
                className="block pt-2"
              >
                <Button variant="primary" fullWidth leftIcon={<Download className="w-4 h-4" />}>
                  Download File
                </Button>
              </a>
            </>
          )}
        </Card>
      </main>
    </div>
  );
}
