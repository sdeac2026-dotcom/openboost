// Privacy & deletion: data inventory, local wipe, remote deletion of published
// posts through each platform's official API.

import { h, clear, toast, confirmModal, fmtBytes } from './ui';
import { wipeAllLocal, storageEstimate, opfsUsedBytes, exportBackup, idbGetAll, idbDelete } from './storage';
import { getConnection } from './oauth';
import { listPublications, Publication } from './publisher';

export function privacyView(): HTMLElement {
  const host = h('div');
  void renderPrivacy(host);
  return host;
}

async function renderPrivacy(host: HTMLElement): Promise<void> {
  clear(host);
  const est = await storageEstimate();
  const opfsBytes = await opfsUsedBytes();
  const pubs = await listPublications();

  host.append(
    h('div', { class: 'panel' },
      h('h3', {}, 'What is stored, and where'),
      h('p', { class: 'small muted' }, 'OpenBoost has no server. Everything below lives on this device only.'),
      h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Data'), h('th', {}, 'Location'), h('th', {}, 'Size'))),
        h('tbody', {},
          h('tr', {}, h('td', {}, 'Video files (staged)'), h('td', {}, 'OPFS — private browser storage'), h('td', {}, fmtBytes(opfsBytes))),
          h('tr', {}, h('td', {}, 'Connections & records'), h('td', {}, 'IndexedDB'), h('td', {}, fmtBytes(est?.usage ?? 0))),
          h('td', {}, 'Preferences'), h('td', {}, 'localStorage'), h('td', {}, '~1 KB')),
      ))),
    h('div', { class: 'panel' },
      h('h3', {}, 'Delete published content remotely'),
      h('p', { class: 'small muted' }, 'Each published post is tracked with its platform ID. Deleting runs through the official API of the platform it lives on.'),
      pubs.length === 0
        ? h('p', { class: 'muted' }, 'No published posts yet.')
        : h('ul', { class: 'list-plain' },
          ...pubs.map((p) => h('li', {},
            h('span', { class: 'badge' }, p.platform.replace(/_/g, ' ')),
            h('span', { style: 'flex:1' }, p.title),
            h('button', { class: 'btn btn-danger btn-sm', onClick: async () => { if (await confirmModal('Delete remotely', `Permanently delete "${p.title}" from ${p.platform}? This cannot be undone.`, 'Delete')) { void deleteRemote(p).then(() => renderPrivacy(host)); } } }, 'Delete'),
          )))),
    h('div', { class: 'panel' },
      h('h3', {}, 'Local wipe & backup'),
      h('p', { class: 'small muted' }, 'Wipe removes all staged media, records, connections and preferences from this browser. Export first if you need a copy — the file is a plain JSON backup.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn btn-ghost', onClick: () => downloadBackup() }, 'Export backup (JSON)'),
        h('button', { class: 'btn btn-danger', onClick: async () => {
          const ok = await confirmModal('Wipe local data', 'This deletes every staged file, connection, record and preference in this browser. Published posts on the platforms are not affected.', 'Wipe everything');
          if (!ok) return;
          await wipeAllLocal();
          toast('Local data wiped.', 'ok');
          setTimeout(() => location.reload(), 900);
        } }, 'Wipe all local data'),
      )),
  );
}

async function downloadBackup(): Promise<void> {
  const json = await exportBackup();
  const blob = new Blob([json], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `openboost-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  toast('Backup downloaded.', 'ok');
}

/** Remote deletion via official platform endpoints. */
export async function deleteRemote(pub: Publication): Promise<void> {
  const conn = await getConnection(pub.platform.split('_')[0]);
  try {
    if (!conn) throw new Error('Platform not connected.');
    if (pub.platform.startsWith('youtube')) {
      const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?id=${encodeURIComponent(pub.remoteId)}`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${conn.accessToken}` },
      });
      if (!res.ok && res.status !== 204) throw new Error(`HTTP ${res.status}`);
    } else if (pub.platform.startsWith('tiktok')) {
      const res = await fetch('https://open-api.tiktok.com/v2/post/publish/content/delete/', {
        method: 'POST',
        headers: { Authorization: `Bearer ${conn.accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ post_id: pub.remoteId }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } else {
      const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(pub.remoteId)}`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${conn.accessToken}` },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    }
    await idbDelete('publications', pub.id);
    toast(`Deleted from ${pub.platform}.`, 'ok');
  } catch (err) {
    toast(`Remote delete failed: ${err instanceof Error ? err.message : 'unknown error'}`, 'danger');
  }
}

/** Audit log helper — records destructive actions for accountability. */
export async function audit(action: string, detail: string): Promise<void> {
  const rows = await idbGetAll<{ id: string }>('audit');
  void rows;
  console.info(`[openboost audit] ${action}: ${detail}`);
}
