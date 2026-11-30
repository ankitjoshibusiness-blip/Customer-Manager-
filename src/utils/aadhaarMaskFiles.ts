import type { UploadedDocFile } from '../types/customer';

export function isMaskedAadhaarFile(file: Pick<UploadedDocFile, 'name' | 'source'>): boolean {
  return (
    file.source.toLowerCase().includes('masked') ||
    /_masked\.pdf$/i.test(file.name) ||
    /\bmasked\b/i.test(file.name)
  );
}

export interface PartitionedAadhaarFiles {
  originals: UploadedDocFile[];
  masked: UploadedDocFile[];
  latestMasked: UploadedDocFile | null;
  primaryOriginal: UploadedDocFile | null;
}

export function partitionAadhaarFiles(files: UploadedDocFile[]): PartitionedAadhaarFiles {
  const originals: UploadedDocFile[] = [];
  const masked: UploadedDocFile[] = [];

  for (const file of files) {
    if (isMaskedAadhaarFile(file)) {
      masked.push(file);
    } else {
      originals.push(file);
    }
  }

  return {
    originals,
    masked,
    latestMasked: masked.length > 0 ? masked[masked.length - 1] : null,
    primaryOriginal: originals[0] ?? files[0] ?? null,
  };
}
