import { getMediaRecord, saveMediaBlob } from './db';

export interface ExtraDocFolder { id: string; name: string; parentId: string | null; createdAt: number; }
export interface ExtraDocItem { id: string; folderId: string | null; name: string; uri: string; source: string; createdAt: number; }
export interface ExtraDocsData { folders: ExtraDocFolder[]; files: ExtraDocItem[]; }
const KEY = 'customer_manager_extra_docs_v1';

export function getExtraDocsData(): ExtraDocsData {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { folders: [], files: [] };
    const parsed = JSON.parse(raw);
    return {
      folders: Array.isArray(parsed.folders) ? parsed.folders : [],
      files: Array.isArray(parsed.files) ? parsed.files : [],
    };
  } catch {
    return { folders: [], files: [] };
  }
}
export function saveExtraDocsData(data: ExtraDocsData): void {
  localStorage.setItem(KEY, JSON.stringify(data));
}
export function makeExtraDocId(): string {
  return `extra_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}
export async function duplicateMedia(uri: string, name: string): Promise<string> {
  const record = await getMediaRecord(uri);
  if (!record) throw new Error('Original document file is missing.');
  return saveMediaBlob(record.blob, name || record.name, record.mimeType);
}
