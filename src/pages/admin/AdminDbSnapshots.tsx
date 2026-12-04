import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Database, Download, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { LogsTabs } from '@/components/admin/LogsTabs';
import { Button } from '@/components/ui/button';
import { useAdminPermissions } from '@/hooks/useAdminPermissions';
import { logsApi } from '@/lib/api';

const size = (n: number) => (n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });

const AdminDbSnapshots = () => {
  const { isMainAdmin } = useAdminPermissions();
  const [busy, setBusy] = useState<string | null>(null);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['db-snapshots'],
    queryFn: () => logsApi.listDbSnapshots(),
    enabled: isMainAdmin,
  });

  const download = async (name: string) => {
    setBusy(name);
    try {
      await logsApi.downloadDbSnapshot(name);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Download failed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        <LogsTabs />
        <div>
          <h1 className="font-semibold text-4xl lg:text-5xl mb-2">DB <span className="text-primary">Snapshots</span></h1>
          <p className="max-w-3xl text-muted-foreground">
            A full copy of the database is saved on the server every night at 11:00 PM IST. The last 7 days are kept.
            Restore with <code className="rounded bg-muted px-1">pg_restore</code>.
          </p>
        </div>

        {!isMainAdmin ? (
          <p className="text-sm text-muted-foreground">Only the main admin can view and download database snapshots.</p>
        ) : isLoading ? (
          <Loader2 className="h-5 w-5 animate-spin" />
        ) : isError ? (
          <p className="text-sm text-red-600">Could not load snapshots.</p>
        ) : !data?.length ? (
          <p className="text-sm text-muted-foreground">No snapshots yet. The first one is created at 11:00 PM IST.</p>
        ) : (
          <div className="divide-y rounded-xl border border-border bg-white shadow-sm">
            {data.map((s) => (
              <div key={s.name} className="flex items-center justify-between gap-3 p-4">
                <div className="flex min-w-0 items-center gap-3">
                  <Database className="h-5 w-5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <div className="truncate font-mono text-sm">{s.name}</div>
                    <div className="text-xs text-muted-foreground">{when(s.createdAt)} · {size(s.sizeBytes)}</div>
                  </div>
                </div>
                <Button size="sm" variant="outline" disabled={busy === s.name} onClick={() => download(s.name)}>
                  {busy === s.name ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Download className="mr-1 h-4 w-4" />}
                  Download
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </AdminLayout>
  );
};

export default AdminDbSnapshots;
