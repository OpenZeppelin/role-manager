/**
 * ImmediateTransferAcknowledgment Component (SF-3)
 *
 * Warning, repeated address and required tick for a transfer that takes effect at once and
 * cannot be undone. It knows nothing about admins or owners: the parent supplies every string
 * and derives the tick, so this component holds no state and the tick can never outlive the
 * address it was made for (INV-2, INV-9, INV-31).
 */
import { AlertTriangle } from 'lucide-react';
import { useId } from 'react';

import { Alert, AlertDescription, AlertTitle, Checkbox, Label } from '@openzeppelin/ui-components';
import { cn } from '@openzeppelin/ui-utils';

/**
 * Props for ImmediateTransferAcknowledgment component
 */
export interface ImmediateTransferAcknowledgmentProps {
  /** Warning heading. */
  title: string;
  /** Warning body: what happens and that it cannot be undone. */
  description: string;
  /** Label above the repeated address, e.g. "New admin". */
  addressLabel: string;
  /** The address to acknowledge, shown in full. null while there is no valid, allowed address. */
  address: string | null;
  /** Checkbox label. */
  acknowledgmentLabel: string;
  /** Whether the tick is on. The parent derives it; this component holds no state. */
  acknowledged: boolean;
  /** Called when the user ticks or unticks. */
  onAcknowledgedChange: (acknowledged: boolean) => void;
  /** Additional CSS classes */
  className?: string;
}

/**
 * Warning block with the full address and a required acknowledgment checkbox.
 *
 * @example
 * ```tsx
 * <ImmediateTransferAcknowledgment
 *   title="This transfer is immediate and cannot be undone"
 *   description="The new address takes over as soon as the transaction confirms."
 *   addressLabel="New admin"
 *   address={reviewAddress}
 *   acknowledgmentLabel="I have checked this address."
 *   acknowledged={acknowledged}
 *   onAcknowledgedChange={setAcknowledged}
 * />
 * ```
 */
export function ImmediateTransferAcknowledgment({
  title,
  description,
  addressLabel,
  address,
  acknowledgmentLabel,
  acknowledged,
  onAcknowledgedChange,
  className,
}: ImmediateTransferAcknowledgmentProps): React.ReactElement {
  const checkboxId = useId();
  const hasAddress = address !== null;

  return (
    <div className={cn('flex flex-col gap-3', className)}>
      <Alert variant="destructive" aria-live="polite">
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>{description}</AlertDescription>
      </Alert>

      {hasAddress && (
        <div className="rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">{addressLabel}</p>
          {/* Shown in full and wrapped: the user verifies every character (INV-2) */}
          <p className="mt-1 font-mono text-sm break-all">{address}</p>
        </div>
      )}

      <div className="flex items-start gap-2">
        <Checkbox
          id={checkboxId}
          checked={hasAddress && acknowledged}
          disabled={!hasAddress}
          onCheckedChange={(checked) => onAcknowledgedChange(checked === true)}
          className="mt-0.5"
        />
        <Label htmlFor={checkboxId} className="text-sm font-normal leading-snug">
          {acknowledgmentLabel}
        </Label>
      </div>
    </div>
  );
}
