import { STAGES, STATUSES, type Entry, type Member, type UpdateNote } from './types';
import { nameOf } from './store';

// Plain text for pasting into Claude (or anywhere). Built on the phone from decrypted data.
export function claudeText(e: Entry, notes: UpdateNote[], members: Member[]): string {
  const d = e.data;
  const lines: string[] = [];
  lines.push(`# ${d.title}`);
  lines.push(e.kind === 'project' ? `Project, stage: ${STAGES.find((s) => s.id === d.stage)?.label}, progress: ${d.progress}%` : `Idea, status: ${STATUSES.find((s) => s.id === d.status)?.label}, impact ${d.impact}/5, effort ${d.effort}/5`);
  if (d.summary) lines.push('', d.summary);
  if (d.nextStep) lines.push('', `Next step: ${d.nextStep}`);
  if (d.owners.length) lines.push(`Owners: ${d.owners.map((o) => nameOf(o, members)).join(', ')}`);
  if (d.tags.length) lines.push(`Tags: ${d.tags.join(', ')}`);
  if (d.liveUrl) lines.push(`Live: ${d.liveUrl}`);
  for (const l of d.links) lines.push(`${l.label || 'Link'}: ${l.url}`);
  if (d.notes) lines.push('', '## Notes', d.notes);
  if (notes.length) {
    lines.push('', '## Progress log');
    for (const n of [...notes].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
      lines.push(`${n.createdAt.slice(0, 10)} ${n.viaConnector || nameOf(n.createdBy, members)}: ${n.text}${n.progress !== undefined ? ` (${n.progress}%)` : ''}`);
    }
  }
  return lines.join('\n');
}
