export type CustomerDownloadCategory = 'Documents' | 'Photos' | 'Videos' | 'Extra Docs';

export interface DownloadFolderContext {
  /** Root customer name, e.g. "Ramesh Patel" */
  customerName?: string;
  /** Category subfolder: Documents, Photos, Videos, or Extra Docs */
  category?: CustomerDownloadCategory;
  /** Person or checklist section inside Documents, e.g. "Applicant - Ramesh Patel" or "Property Documents" */
  personOrSection?: string;
  /** Specific document or folder title, e.g. "Aadhaar Card", "PAN Card" */
  documentTitle?: string;
}

export const ROOT_DOWNLOAD_FOLDER = 'CUBE';

/**
 * Sanitizes a single folder name segment so it is safe across Android MediaStore,
 * Linux, macOS, and Windows filesystems with zero path traversal risk.
 */
export function sanitizeFolderSegment(raw: string | undefined | null, fallback = ''): string {
  const cleaned = String(raw ?? '')
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, ' ')
    .replace(/\.{2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .trim();

  if (!cleaned) return fallback;
  return cleaned.slice(0, 60).trim() || fallback;
}

/**
 * Sanitizes a file name while preserving its extension cleanly.
 */
export function sanitizeDownloadFileName(raw: string | undefined | null, fallback = 'Document.pdf'): string {
  const leaf = String(raw ?? '')
    .split(/[\\/]/)
    .pop() || '';
  const cleaned = leaf
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '');

  if (!cleaned) return fallback;
  return cleaned;
}

/**
 * Builds the organized folder segments under Downloads:
 * - Customer Document: ['CUBE', '<Customer Name>', 'Documents', '<Person/Section>', '<Document Title>']
 * - Customer Photo:    ['CUBE', '<Customer Name>', 'Photos']
 * - Customer Video:    ['CUBE', '<Customer Name>', 'Videos']
 * - Extra Doc:         ['CUBE', 'Extra Docs', '<Folder Title>']
 */
export function buildCustomerFolderSegments(context?: DownloadFolderContext): string[] {
  const segments: string[] = [ROOT_DOWNLOAD_FOLDER];
  if (!context) return segments;

  const customerSeg = sanitizeFolderSegment(context.customerName);
  const categorySeg = sanitizeFolderSegment(context.category);
  const personSeg = sanitizeFolderSegment(context.personOrSection);
  const docSeg = sanitizeFolderSegment(context.documentTitle);

  if (customerSeg) {
    segments.push(customerSeg);
  }
  if (categorySeg) {
    segments.push(categorySeg);
  }
  if (personSeg && personSeg.toLowerCase() !== customerSeg.toLowerCase()) {
    segments.push(personSeg);
  }
  if (docSeg && docSeg.toLowerCase() !== categorySeg.toLowerCase()) {
    segments.push(docSeg);
  }

  return segments;
}

/**
 * Returns a clean forward-slash relative path for Android MediaStore RELATIVE_PATH and ZIP trees.
 * Example: "CUBE/Ramesh Patel/Documents/Applicant/Aadhaar Card"
 */
export function buildRelativeFolderPath(context?: DownloadFolderContext): string {
  return buildCustomerFolderSegments(context).join('/');
}

/**
 * Builds an organized ZIP entry path (e.g. "CUBE/Ramesh Patel/Photos/IMG_01.jpg").
 */
export function buildOrganizedZipEntryPath(
  fileName: string,
  context?: DownloadFolderContext,
  usedPaths?: Set<string>
): string {
  const dir = buildRelativeFolderPath(context);
  const safeName = sanitizeDownloadFileName(fileName, 'file');
  const dot = safeName.lastIndexOf('.');
  const base = dot > 0 ? safeName.slice(0, dot) : safeName;
  const ext = dot > 0 ? safeName.slice(dot) : '';

  let candidate = `${dir}/${safeName}`;
  if (!usedPaths) return candidate;

  let counter = 2;
  while (usedPaths.has(candidate.toLowerCase())) {
    candidate = `${dir}/${base}_${counter}${ext}`;
    counter += 1;
  }
  usedPaths.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Builds a clean customer-grouped filename for flat browser `<a download>` fallback
 * (since standard browsers cannot create arbitrary OS subdirectories via `<a download>`).
 * Example: "Ramesh Patel - Photos - IMG_01.jpg"
 */
export function buildBrowserFallbackFileName(
  fileName: string,
  context?: DownloadFolderContext
): string {
  const safeName = sanitizeDownloadFileName(fileName, 'Document.pdf');
  if (!context) return safeName;

  const customerSeg = sanitizeFolderSegment(context.customerName);
  const categorySeg = sanitizeFolderSegment(context.category);
  const docSeg = sanitizeFolderSegment(context.documentTitle);

  const prefixParts: string[] = [];
  const lowerName = safeName.toLowerCase();

  if (customerSeg && !lowerName.startsWith(customerSeg.toLowerCase())) {
    prefixParts.push(customerSeg);
  }
  if (docSeg && !lowerName.includes(docSeg.toLowerCase())) {
    prefixParts.push(docSeg);
  } else if (categorySeg && !lowerName.includes(categorySeg.toLowerCase())) {
    prefixParts.push(categorySeg);
  }

  if (prefixParts.length === 0) return safeName;
  return `${prefixParts.join(' - ')} - ${safeName}`;
}

/**
 * Builds a clean ZIP archive filename for multi-file downloads, e.g. "Ramesh_Patel_Photos.zip".
 */
export function buildOrganizedZipFileName(context?: DownloadFolderContext): string {
  const customerSeg = sanitizeFolderSegment(context?.customerName, 'Customer').replace(/\s+/g, '_');
  const categorySeg = sanitizeFolderSegment(context?.category, 'Files').replace(/\s+/g, '_');
  const docSeg = sanitizeFolderSegment(context?.documentTitle).replace(/\s+/g, '_');
  const suffix = docSeg ? `${categorySeg}_${docSeg}` : categorySeg;
  return `${customerSeg}_${suffix}.zip`;
}

/**
 * User-friendly toast message indicating the organized folder where the file was saved.
 */
export function formatSavedFolderMessage(
  destination: 'android' | 'directory' | 'browser',
  folderPath: string,
  itemCount = 1
): string {
  const prefix = itemCount > 1 ? `Saved ${itemCount} files` : 'Saved';
  if (destination === 'android') {
    return `${prefix} to Downloads/${folderPath}`;
  }
  if (destination === 'directory') {
    return `${prefix} to ${folderPath}`;
  }
  return itemCount > 1
    ? `Downloaded ${itemCount} files in organized folder (${folderPath})`
    : `Saved to Downloads (${folderPath})`;
}
