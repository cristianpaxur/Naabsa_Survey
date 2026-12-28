import type { ServerClient } from './supabase/server';
import { isReportWord as belongsToReport } from '@naabsa/core/report-word';

export { belongsToReport };

/** A cópia anterior pertence à geração atual mesmo após substituir a planilha na revisão. */
export async function previousWordPath(
  client: ServerClient,
  id: string,
  generation: string,
): Promise<string | null> {
  if (!generation) return null;
  const { data, error } = await client.from('audit_log')
    .select('payload')
    .eq('report_id', id)
    .eq('action', 'word_version_archived')
    .eq('payload->>nextGeneration', generation)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  const entry = (data as { payload?: { nextGeneration?: string; path?: unknown } } | null)?.payload;
  return !error && entry?.nextGeneration === generation && belongsToReport(id, entry.path)
    ? entry.path : null;
}
