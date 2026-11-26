'use client';
import { createContext, useContext } from 'react';
import type { Role } from '../lib/models';
import type { UserStatusType } from '../lib/chatPresence';

export interface PortalProfile {
  id: string;
  user_id: string;
  nome: string;
  email: string;
  cargo: Role;
  setor: string;
  status?: string;
  avatar_url?: string;
  status_presenca?: UserStatusType;
  last_seen?: string;
  read_receipts?: boolean;
  email_notifications?: boolean;
}

// Supplied only after the layout validates the current session and permissions.
// Keeping access in the layout avoids a new profile/permission round trip per page.
export const PortalAccessContext = createContext<{ profile: PortalProfile; allowed: string[] } | null>(null);
export function usePortalAccess() {
  const access = useContext(PortalAccessContext);
  if (!access) throw new Error('Portal access is not available outside the authenticated layout.');
  return access;
}
