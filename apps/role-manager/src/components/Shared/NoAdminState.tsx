/**
 * NoAdminState Component (single-admin views, SF-2)
 *
 * Empty state for a supported contract that has nothing to manage: the adapter reports no
 * access model, or a single admin that reads as none. Shows the app's generic sentence, then
 * the adapter's notes explaining why. It offers no action: there is nothing to retry or manage
 * (INV-4). Used by the Roles and Authorized Accounts pages.
 */
import { ShieldOff } from 'lucide-react';

import { Card, CardContent } from '@openzeppelin/ui-components';
import { cn } from '@openzeppelin/ui-utils';

import { NO_ADMIN_DESCRIPTION, NO_ADMIN_TITLE } from '../../constants/roles';

export interface NoAdminStateProps {
  /**
   * Adapter notes (capabilities.notes), rendered after the app's sentence, in order, as text.
   * Blank and non-string entries are dropped.
   */
  notes?: readonly string[];
  /** Additional CSS classes */
  className?: string;
}

/** Non-blank string notes in the adapter's order; anything that is not an array gives none. */
function readNotes(notes: unknown): string[] {
  if (!Array.isArray(notes)) return [];
  return notes.filter((note): note is string => typeof note === 'string' && note.trim() !== '');
}

export function NoAdminState({ notes, className }: NoAdminStateProps) {
  const visibleNotes = readNotes(notes);

  return (
    <Card className={cn('shadow-none', className)}>
      <CardContent className="p-0 min-h-[400px] flex items-center justify-center">
        <div className="flex w-full flex-col items-center justify-center text-center p-6">
          <div className="rounded-full bg-slate-100 p-3 mb-4">
            <ShieldOff className="h-6 w-6 text-slate-400" aria-hidden="true" />
          </div>
          <h3 className="text-sm font-semibold text-slate-900 mb-1">{NO_ADMIN_TITLE}</h3>
          <p className="text-sm text-slate-500 max-w-sm">{NO_ADMIN_DESCRIPTION}</p>
          {visibleNotes.map((note, index) => (
            // Index keys: two equal notes must not collide, and the list never reorders
            <p key={index} className="mt-2 text-sm text-slate-500 max-w-sm">
              {note}
            </p>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
