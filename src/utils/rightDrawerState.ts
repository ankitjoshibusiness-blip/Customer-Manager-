export interface DrawerState {
  open: boolean;
}

export const INITIAL_DRAWER_STATE: DrawerState = {
  open: false,
};

export function toggleDrawerState(state: DrawerState): DrawerState {
  return { open: !state.open };
}

export function closeDrawerState(): DrawerState {
  return { open: false };
}

export function getDrawerToggleAriaLabel(open: boolean, title: string, selectedCount: number): string {
  const base = title.trim() || 'Actions menu';
  if (open) return `Collapse ${base}`;
  if (selectedCount > 0) return `Open ${base} (${selectedCount} selected)`;
  return `Open ${base}`;
}

export function getDrawerSubtitle(selectedCount: number, defaultHint: string): string {
  if (selectedCount > 0) {
    return `${selectedCount} item${selectedCount === 1 ? '' : 's'} selected`;
  }
  return defaultHint;
}
