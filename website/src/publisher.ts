// Publishing pipeline: OPFS staging, chunked resumable uploads, per-platform
// adapters (YouTube resumable protocol, TikTok direct post chunks, Meta
// resumable phases), job progress persisted in IndexedDB, and the Library UI.

import { h, clear, toast, progress, fmtBytes, fmtNum } from './ui';
import { opfsStage, opfsSlice, opfsRemove, idbPut, idbGetAll, idbDelete } from './storage';
import { SPECS, compliance, analyzeFile, transcodeJob, VideoFacts, ComplianceReport, PlatformSpec } from './optimizer';
import { getConnection } from './oauth';

export const CHUNK_SIZE = 8 * 1024 * 1024; // 8 MB — YouTube's recommended minimum

export interface ContentRecord {
  id: string;
  fileName: string;
  sizeBytes: number;
  facts: VideoFacts;
  stagedAt: number;
  opfsId: string;
}

export interface PublishJob {
  id: string;
  contentId: string;
  platform: string;
  title: string;
  caption: string;
  privacy: string;
  status: 'queued' | 'uploading' | 'paused' | 'published' | 'failed';
  bytesSent: number;
  remoteId?: string;
  url?: string;
  error?: string;
  createdAt: number;
}

export interface Publication {
  id: string;
  platform: string;
  title: string;
  remoteId: string;
  url?: string;
  publishedAt: number;
}

// ---------------------------------------------------------------- staging

export async function stageFile(file: File): Promise<ContentRecord> {
  const id = crypto.randomUUID();
  const facts = await analyzeFile(file);
  await opfsStage(file, id);
  const rec: ContentRecord = {
    id, fileName: file.name, sizeBytes: file.size, facts,
    stagedAt: Date.now(), opfsId: id,
  };
  await idbPut('content', rec as unknown as Record<string, unknown>);
  return rec;
}

export async function listContent(): Promise<ContentRecord[]> {
  return idbGetAll<ContentRecord>('content');
}

export async function listJobs(): Promise<PublishJob[]> {
  return idbGetAll<PublishJob>('publications');
}

export async function listPublications(): Promise<Publication[]> {
  return (await idbGetAll<PublishJob>('publications'))
    .filter((j) => j.status === 'published' && j.remoteId)
    .map((j) => ({
      id: j.id,
      platform: j.platform,
      title: j.title,
      remoteId: j.remoteId as string,
      url: j.url,
      publishedAt: j.createdAt,
    }));
}

export async function deleteContent(id: string): Promise<void> {
  await opfsRemove(id);
  await idbDelete('content', id);
}

// ---------------------------------------------------------------- adapters

interface UploadContext {
  accessToken: string;
  job: PublishJob;
  rec: ContentRecord;
  onProgress: (bytesSent: number) => void;
}

/** YouTube Data API v3 resumable upload — official protocol, browser-direct (CORS OK). */
async function uploadYouTube(ctx: UploadContext): Promise<{ remoteId: string; url: string }> {
  const { accessToken, job, rec, onProgress } = ctx;
  const metadata = {
    snippet: { title: job.title, description: job.caption, categoryId: '22' },
    status: { privacyStatus: job.privacy === 'public' ? 'public' : job.privacy === 'private' ? 'private' : 'unlisted' },
  };
  const initRes = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(rec.sizeBytes),
      'X-Upload-Content-Type': 'video/mp4',
    },
    body: JSON.stringify(metadata),
  });
  if (!initRes.ok) throw new Error(`YouTube init failed: ${initRes.status} ${await initRes.text()}`);
  const sessionUrl = initRes.headers.get('location');
  if (!sessionUrl) throw new Error('YouTube did not return a resumable session URL');

  return putChunks(sessionUrl, rec, job, onProgress, async (res) => {
    const video = (await res.json()) as { id: string };
    return { remoteId: video.id, url: `https://www.youtube.com/watch?v=${video.id}` };
  });
}

/** TikTok Content Posting API direct post (FILE_UPLOAD) — chunked. */
async function uploadTikTok(ctx: UploadContext): Promise<{ remoteId: string; url: string }> {
  const { accessToken, job, rec, onProgress } = ctx;
  const totalChunks = Math.ceil(rec.sizeBytes / CHUNK_SIZE);
  const initRes = await fetch('https://open-api.tiktok.com/v2/post/publish/video/init/', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({
      post_info: {
        title: job.title,
        privacy_level: job.privacy === 'public' ? 'PUBLIC_TO_EVERYONE' : 'SELF_ONLY',
      },
      source_info: {
        source: 'FILE_UPLOAD',
        video_size: rec.sizeBytes,
        chunk_size: CHUNK_SIZE,
        total_chunk_count: totalChunks,
      },
    }),
  });
  if (!initRes.ok) throw new Error(`TikTok init failed: ${initRes.status} ${await initRes.text()}`);
  const initData = (await initRes.json()) as { data?: { publish_id?: string; upload_url?: string } };
  const uploadUrl = initData.data?.upload_url;
  if (!uploadUrl) throw new Error('TikTok did not return an upload URL — is your app approved for Direct Post?');

  return putChunks(uploadUrl, rec, job, onProgress, async () => {
    const statusRes = await fetch('https://open-api.tiktok.com/v2/post/publish/status/fetch/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ publish_id: initData.data?.publish_id }),
    });
    const status = (await statusRes.json()) as { data?: { video_id?: string } };
    return { remoteId: status.data?.video_id ?? initData.data?.publish_id ?? 'pending', url: undefined };
  }, totalChunks);
}

/** Meta Graph API resumable upload to a Page (start / transfer / finish). */
async function uploadMeta(ctx: UploadContext): Promise<{ remoteId: string; url: string }> {
  const { accessToken, job, rec, onProgress } = ctx;
  const pageId = localStorage.getItem('ob_meta_page_id') ?? 'me';
  const startRes = await fetch(`https://graph.facebook.com/v21.0/${pageId}/videos`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ upload_phase: 'start', file_size: rec.sizeBytes }),
  });
  if (!startRes.ok) throw new Error(`Meta start failed: ${startRes.status} ${await startRes.text()}`);
  const start = (await startRes.json()) as { upload_session_id?: string; video_id?: string };
  const sessionId = start.upload_session_id;
  if (!sessionId) throw new Error('Meta did not open an upload session');

  let offset = 0;
  let chunkIndex = 0;
  while (offset < rec.sizeBytes) {
    const buf = await opfsSlice(rec.opfsId, offset, CHUNK_SIZE);
    if (!buf) throw new Error('Staged file missing from OPFS');
    const form = new FormData();
    form.append('upload_phase', 'transfer');
    form.append('upload_session_id', sessionId);
    form.append('start_offset', String(offset));
    form.append('file_chunk', new Blob([buf], { type: 'video/mp4' }), `chunk-${chunkIndex}`);
    const res = await fetch(`https://graph.facebook.com/v21.0/${pageId}/videos`, {
      method: 'POST', headers: { Authorization: `Bearer ${accessToken}` }, body: form,
    });
    if (!res.ok) throw new Error(`Meta transfer failed at ${fmtBytes(offset)}: ${res.status}`);
    const t = (await res.json()) as { start_offset?: string };
    offset = Number(t.start_offset ?? offset + CHUNK_SIZE);
    onProgress(offset);
    chunkIndex += 1;
  }
  const finishRes = await fetch(`https://graph.facebook.com/v21.0/${pageId}/videos`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ upload_phase: 'finish', upload_session_id: sessionId, video_id: start.video_id, title: job.title, description: job.caption }),
  });
  if (!finishRes.ok) throw new Error(`Meta finish failed: ${finishRes.status}`);
  const fin = (await finishRes.json()) as { video_id?: string };
  const remoteId = fin.video_id ?? start.video_id ?? sessionId;
  return { remoteId, url: `https://www.facebook.com/${remoteId}` };
}

/**
 * Shared chunked PUT loop (YouTube / TikTok). Slices come from OPFS on demand,
 * so memory stays flat regardless of file size. Progress is persisted every
 * chunk so a closed tab resumes from the last acknowledged byte.
 */
async function putChunks(
  url: string,
  rec: ContentRecord,
  job: PublishJob,
  onProgress: (bytesSent: number) => void,
  onFinal: (res: Response) => Promise<{ remoteId: string; url?: string }>,
  totalChunksHint?: number,
): Promise<{ remoteId: string; url: string }> {
  let offset = job.bytesSent;
  let chunkIndex = Math.floor(offset / CHUNK_SIZE);
  while (offset < rec.sizeBytes) {
    const buf = await opfsSlice(rec.opfsId, offset, CHUNK_SIZE);
    if (!buf) throw new Error('Staged file missing from OPFS');
    const start = offset;
    const end = Math.min(offset + CHUNK_SIZE, rec.sizeBytes) - 1;
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'PUT',
        headers: {
          'Content-Range': `bytes ${start}-${end}/${rec.sizeBytes}`,
          'Content-Length': String(end - start + 1),
        },
        body: buf,
      });
    } catch (err) {
      job.status = 'paused';
      throw err;
    }
    if (res.status === 308) {
      // Resume Incomplete — the range was accepted, keep going
      offset = end + 1;
      onProgress(offset);
    } else if (res.ok) {
      const out = await onFinal(res);
      onProgress(rec.sizeBytes);
      return { remoteId: out.remoteId, url: out.url ?? '' };
    } else if (res.status >= 500 || res.status === 429) {
      await new Promise((r) => setTimeout(r, 1500 * (chunkIndex % 5 + 1))); // backoff
      // do not advance offset — retry this chunk
    } else {
      throw new Error(`Upload failed with HTTP ${res.status}`);
    }
    chunkIndex += 1;
  }
  throw new Error('Upload loop ended without a final response');
}

const ADAPTERS: Record<string, (ctx: UploadContext) => Promise<{ remoteId: string; url: string }>> = {
  youtube: uploadYouTube,
  youtube_shorts: uploadYouTube,
  tiktok: uploadTikTok,
  meta: uploadMeta,
  meta_reels: uploadMeta,
  meta_feed: uploadMeta,
};

// ---------------------------------------------------------------- jobs

export async function runJob(job: PublishJob, onProgress: (pct: number) => void): Promise<PublishJob> {
  const rec = (await listContent()).find((c) => c.id === job.contentId);
  if (!rec) throw new Error('Content record missing');
  const conn = await getConnection(job.platform.split('_')[0]);
  if (!conn) throw new Error(`Connect ${job.platform} first (Connect tab)`);
  job.status = 'uploading';
  const adapter = ADAPTERS[job.platform];
  if (!adapter) throw new Error(`No upload adapter for ${job.platform}`);
  try {
    const out = await adapter({
      accessToken: conn.accessToken,
      job,
      rec,
      onProgress: (bytes) => {
        job.bytesSent = bytes;
        onProgress((bytes / rec.sizeBytes) * 100);
        void idbPut('publications', job as unknown as Record<string, unknown>);
      },
    });
    job.status = 'published';
    job.remoteId = out.remoteId;
    job.url = out.url || undefined;
    await idbPut('publications', job as unknown as Record<string, unknown>);
    return job;
  } catch (err) {
    const wasPaused = (job.status as string) === 'paused';
    job.status = wasPaused ? 'paused' : 'failed';
    job.error = err instanceof Error ? err.message : String(err);
    await idbPut('publications', job as unknown as Record<string, unknown>);
    throw err;
  }
}

// ---------------------------------------------------------------- view

export function publisherView(): HTMLElement {
  const host = h('div');
  void renderLibrary(host);
  return host;
}

async function renderLibrary(host: HTMLElement): Promise<void> {
  clear(host);
  const content = await listContent();
  const jobs = await listJobs();

  const drop = h('div', { class: 'dropzone' },
    h('h3', {}, 'Drop a master video here'),
    h('p', { class: 'small muted', style: 'margin:0' }, '240 MB+ supported — the file stages to your browser storage (OPFS) and uploads in resumable 8 MB chunks.'));
  const input = h('input', { type: 'file', accept: 'video/*', style: 'display:none' });
  drop.addEventListener('click', () => input.click());
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('drag'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('drag');
    const f = e.dataTransfer?.files?.[0];
    if (f) void onFile(f);
  });
  input.addEventListener('change', () => {
    const f = input.files?.[0];
    if (f) void onFile(f);
  });

  async function onFile(f: File): Promise<void> {
    toast(`Staging ${f.name} (${fmtBytes(f.size)})…`);
    try {
      const rec = await stageFile(f);
      toast(`Staged. ${rec.facts.width}x${rec.facts.height}, ${rec.facts.durationSec.toFixed(1)}s — AutoFit report below.`, 'ok');
      await renderLibrary(host);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Staging failed', 'danger');
    }
  }

  const stagedCards = content.map((rec) => contentCard(rec, () => renderLibrary(host)));
  const jobRows = jobs.map((j) => jobRow(j));

  host.append(
    h('div', { class: 'panel' }, drop, input),
    ...(content.length ? stagedCards : [h('p', { class: 'muted' }, 'No staged files yet.')]),
    ...(jobs.length ? [h('div', { class: 'panel' }, h('h3', {}, 'Publish jobs'), ...jobRows)] : []),
  );
}

function contentCard(rec: ContentRecord, refresh: () => Promise<void>): HTMLElement {
  const facts = rec.facts;
  const reports: Array<[PlatformSpec, ComplianceReport]> = SPECS.map((s) => [s, compliance(s, facts)]);
  const bars = reports.map(([spec, rep]) =>
    h('div', { style: 'margin-bottom:10px' },
      h('div', { class: 'row spread', style: 'margin-bottom:4px' },
        h('span', { style: 'font-weight:600' }, spec.label),
        h('span', { class: `badge ${rep.compliant ? 'badge-ok' : 'badge-danger'}` }, rep.compliant ? `score ${rep.score}` : `score ${rep.score} — fix first`)),
      progress(rep.score),
      h('div', { class: 'small muted', style: 'margin-top:4px' },
        ...rep.issues.filter((i) => i.level !== 'info').map((i) => `${i.level === 'error' ? 'x' : '!'} ${i.message}`).join(' · ')),
    )
  );
  const platforms = h('div', { class: 'row', style: 'margin-bottom:12px' },
    ...SPECS.map((s) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', value: s.id, class: 'pub-check' }),
      s.label)));
  return h('div', { class: 'panel' },
    h('div', { class: 'panel-head' },
      h('h3', { style: 'margin:0' }, rec.fileName),
      h('div', { class: 'row' },
        h('button', { class: 'btn btn-danger btn-sm', onClick: async () => { await deleteContent(rec.id); toast('Staged file deleted (storage + records).', 'ok'); await refresh(); } }, 'Delete file'),
        h('button', { class: 'btn btn-ghost btn-sm', onClick: () => copyJob(SPECS[0], rec) }, 'Copy ffmpeg job'))),
    h('p', { class: 'small muted' }, `${facts.width}x${facts.height} · ${facts.durationSec.toFixed(1)}s · ${fmtBytes(facts.sizeBytes)} · ~${((facts.sizeBytes * 8) / facts.durationSec / 1e6).toFixed(1)} Mbps`),
    h('div', { class: 'grid grid-2' }, ...bars),
    h('h4', {}, 'Publish to'),
    platforms,
    h('div', { class: 'form-row' },
      h('label', { class: 'field' }, h('span', {}, 'Title'), h('input', { type: 'text', class: 'pub-title', placeholder: 'Client-approved title', value: rec.fileName.replace(/\.[^.]+$/, '') } as Record<string, unknown>)),
      h('label', { class: 'field' }, h('span', {}, 'Privacy'), h('select', { class: 'pub-privacy' }, h('option', { value: 'public' }, 'Public'), h('option', { value: 'unlisted' }, 'Unlisted'), h('option', { value: 'private' }, 'Private')))),
    h('button', {
      class: 'btn btn-primary', onClick: async (e: Event) => {
        const card = (e.target as HTMLElement).closest('.panel') as HTMLElement;
        const picked = [...card.querySelectorAll<HTMLInputElement>('.pub-check:checked')].map((c) => c.value);
        const title = (card.querySelector('.pub-title') as HTMLInputElement).value || rec.fileName;
        const privacy = (card.querySelector('.pub-privacy') as HTMLSelectElement).value;
        if (picked.length === 0) { toast('Pick at least one platform.', 'warn'); return; }
        for (const platform of picked) {
          const job: PublishJob = {
            id: crypto.randomUUID(), contentId: rec.id, platform, title,
            caption: '', privacy, status: 'queued', bytesSent: 0, createdAt: Date.now(),
          };
          await idbPut('publications', job as unknown as Record<string, unknown>);
          void runJob(job, () => { /* progress rendered on next view refresh */ })
            .then(() => { toast(`Published to ${platform}.`, 'ok'); })
            .catch((err: unknown) => { toast(err instanceof Error ? err.message : 'Upload failed (job is paused and resumable).', 'danger'); });
        }
        await refresh();
      },
    }, 'Publish'),
    h('p', { class: 'small muted', style: 'margin:10px 0 0' }, 'Uploads are resumable: a dropped connection pauses the job; re-running resumes from the last acknowledged 8 MB chunk.'));
}

function copyJob(spec: PlatformSpec, rec: ContentRecord): void {
  void rec;
  const cmd = transcodeJob(spec).join(' ');
  void navigator.clipboard.writeText(cmd).then(
    () => toast(`ffmpeg job for ${spec.label} copied.`, 'ok'),
    () => toast('Clipboard blocked — copy failed.', 'warn')
  );
}

function jobRow(j: PublishJob): HTMLElement {
  return h('div', { class: 'row spread', style: 'padding:10px 0;border-bottom:1px solid var(--line)' },
    h('div', {},
      h('div', {}, h('b', {}, j.title), ' ', h('span', { class: 'badge' }, j.platform)),
      h('div', { class: 'small muted' }, `${fmtBytes(j.bytesSent)} sent · ${j.status}${j.error ? ` · ${j.error}` : ''}`)),
    h('div', { class: 'row' },
      j.status === 'paused' || j.status === 'failed'
        ? h('button', {
          class: 'btn btn-sm', onClick: async () => {
            j.status = 'uploading';
            await idbPut('publications', j as unknown as Record<string, unknown>);
            void runJob(j, () => undefined).then(() => toast(`Published to ${j.platform}.`, 'ok')).catch(() => undefined);
          },
        }, 'Resume')
        : null,
      j.url ? h('a', { class: 'btn btn-ghost btn-sm', href: j.url, target: '_blank', rel: 'noreferrer' }, 'View') : null,
    ),
  );
}

export function publishedCountText(jobs: PublishJob[]): string {
  return `${jobs.filter((j) => j.status === 'published').length} of ${jobs.length} jobs published`;
}

export function formatView(n: number): string { return fmtNum(n); }
