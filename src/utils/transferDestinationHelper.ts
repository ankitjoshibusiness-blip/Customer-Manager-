export type TransferMode = 'copy' | 'move';

export type TransferDestinationKind =
  | 'person_doc'
  | 'property_doc'
  | 'other_doc'
  | 'extra_doc'
  | 'customer_media';

export interface TransferDestinationOption {
  value: string;
  title: string;
  subtitle?: string;
  groupId: string;
  groupLabel: string;
  scopeId: string;
  kind: TransferDestinationKind;
  searchText?: string;
}

export interface TransferScopeTab {
  id: string;
  label: string;
}

export interface TransferDestinationGroup {
  groupId: string;
  groupLabel: string;
  items: TransferDestinationOption[];
}

export function filterTransferDestinations(
  options: TransferDestinationOption[],
  query: string,
  scopeId: string,
  excludedValue?: string
): TransferDestinationOption[] {
  const normalizedQuery = query.trim().toLowerCase();
  return options.filter((opt) => {
    if (excludedValue && opt.value === excludedValue) return false;
    if (scopeId && scopeId !== 'all' && opt.scopeId !== scopeId) return false;
    if (!normalizedQuery) return true;
    const haystack = [opt.title, opt.subtitle || '', opt.groupLabel, opt.searchText || '']
      .join(' ')
      .toLowerCase();
    return haystack.includes(normalizedQuery);
  });
}

export function groupTransferDestinations(
  options: TransferDestinationOption[]
): TransferDestinationGroup[] {
  const groups = new Map<string, TransferDestinationGroup>();
  for (const item of options) {
    const existing = groups.get(item.groupId);
    if (existing) {
      existing.items.push(item);
    } else {
      groups.set(item.groupId, {
        groupId: item.groupId,
        groupLabel: item.groupLabel,
        items: [item],
      });
    }
  }
  return Array.from(groups.values());
}

export function buildTransferCtaLabel(
  mode: TransferMode,
  itemCount: number,
  itemNounSingular: string,
  itemNounPlural: string,
  selectedOption?: TransferDestinationOption | null
): string {
  const verb = mode === 'copy' ? 'Copy' : 'Move';
  const count = Math.max(1, itemCount);
  if (selectedOption?.title) {
    const targetName =
      selectedOption.title.length > 22
        ? `${selectedOption.title.slice(0, 21).trimEnd()}…`
        : selectedOption.title;
    return count > 1 ? `${verb} ${count} to ${targetName}` : `${verb} to ${targetName}`;
  }
  const noun = count === 1 ? itemNounSingular : itemNounPlural;
  return count > 1 ? `${verb} ${count} ${noun}` : `${verb} ${noun}`;
}
