import { Header } from '@/components/landing/header';
import { Features } from '@/components/landing/features';
import { AuthGate } from '@/components/auth/auth-gate';
import { DriveWorkspace } from '@/components/drive/drive-workspace';
import { getCurrentUser } from '@/lib/security/user-auth';

export const dynamic = 'force-dynamic';

interface HomePageProps {
  searchParams?: Promise<{ next?: string }>;
}

export default async function HomePage({ searchParams }: HomePageProps) {
  const user = await getCurrentUser();
  const nextUrl = (await searchParams)?.next;

  if (user) {
    return <DriveWorkspace initialUser={user} />;
  }

  return (
    <div className="flex-1 flex flex-col bg-background">
      <Header />
      <main className="flex-1">
        <AuthGate nextUrl={nextUrl} />
        <Features />
      </main>
    </div>
  );
}
