/**
 * Admin role utilities (single-admin views)
 *
 * Classifies a contract from its adapter capabilities into an access model, and builds the
 * synthetic admin role and admin account row from `getAdminInfo` plus the adapter's labels.
 * Roles, Authorized Accounts, the Dashboard counts and the snapshot all go through here, so
 * they cannot follow different rules.
 *
 * Every function is pure and total: it reads capabilities, AdminInfo and a custom description
 * only, never the network, the ecosystem or the address format, and never throws.
 * Contract-specific text comes from the adapter; the app keeps generic fallbacks.
 */
import type { AccessControlCapabilities, AdminInfo } from '@openzeppelin/ui-types';

import {
  ADMIN_ROLE_DESCRIPTION,
  ADMIN_ROLE_ID,
  ADMIN_ROLE_NAME,
  SINGLE_ADMIN_ROLE_DESCRIPTION,
} from '../constants/roles';
import type { RoleWithDescription } from '../types/roles';

// =============================================================================
// Types
// =============================================================================

/**
 * How the read pages present a supported contract. Derived from capabilities only.
 * - 'standard':     AccessControl, Ownable or two-step admin drive the page (today's behaviour).
 *                   A single admin reported alongside them is added as one role.
 * - 'single-admin': `hasSingleAdmin` is the contract's only access model.
 * - 'none':         the adapter reports no access model (accepted through labels.contractType).
 *                   Nothing to manage.
 */
export type AccessModel = 'standard' | 'single-admin' | 'none';

/** Display text for the synthetic admin role, tagged with where each part came from. */
export interface AdminRoleText {
  readonly name: string;
  readonly description: string;
  readonly nameSource: 'adapter' | 'app';
  readonly descriptionSource: 'adapter' | 'app';
}

/** The single admin as one Authorized Accounts row or dashboard count entry. */
export interface AdminAccountEntry {
  readonly address: string;
  /** Resolved display name of the admin role (adapter label or fallback). */
  readonly roleName: string;
}

// =============================================================================
// Readers
// =============================================================================

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A trimmed non-blank string, or null for anything else. */
function readNonBlankString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function hasSingleAdminFlag(capabilities: AccessControlCapabilities | null | undefined): boolean {
  // Strict: a truthy non-boolean such as 'true' or 1 is not a single admin
  return capabilities?.hasSingleAdmin === true;
}

/**
 * The admin address when there is one, else null. The one test for "there is an admin",
 * shared by buildAdminRole, getSingleAdminAccount and deriveNoAdminState.
 * The address is returned unchanged: not trimmed, re-cased or normalised.
 */
function readAdminAddress(adminInfo: AdminInfo | null | undefined): string | null {
  const admin: unknown = isRecord(adminInfo) ? adminInfo.admin : null;
  return typeof admin === 'string' && admin.trim().length > 0 ? admin : null;
}

// =============================================================================
// Classification
// =============================================================================

/**
 * Classify a contract. null/undefined capabilities give null.
 * 'standard' when any of hasAccessControl, hasOwnable, hasTwoStepAdmin is truthy;
 * else 'single-admin' when hasSingleAdmin === true; else 'none'.
 * No other field changes the answer. Use the result only once the contract is supported.
 */
export function getAccessModel(
  capabilities: AccessControlCapabilities | null | undefined
): AccessModel | null {
  if (!capabilities) return null;
  if (capabilities.hasAccessControl || capabilities.hasOwnable || capabilities.hasTwoStepAdmin) {
    return 'standard';
  }
  return hasSingleAdminFlag(capabilities) ? 'single-admin' : 'none';
}

/**
 * Whether the access model has no enumerated roles by design ('single-admin' or 'none'), so an
 * empty roles read is final and needs no settle poll. false for 'standard' and for null
 * (capabilities not loaded), which keep today's behaviour.
 */
export function hasNoEnumeratedRolesByDesign(accessModel: AccessModel | null): boolean {
  return accessModel === 'single-admin' || accessModel === 'none';
}

/**
 * Whether the Roles page shows a synthetic admin role and reads getAdminInfo:
 * hasTwoStepAdmin is truthy, or hasSingleAdmin === true.
 */
export function hasAdminRole(capabilities: AccessControlCapabilities | null | undefined): boolean {
  return Boolean(capabilities?.hasTwoStepAdmin) || hasSingleAdminFlag(capabilities);
}

// =============================================================================
// Admin role text and shape
// =============================================================================

/**
 * Name and description of the admin role. The only reader of labels.adminName and
 * labels.adminDescription. The adapter's text is used as given, trimmed only.
 * name:        labels.adminName → ADMIN_ROLE_NAME.
 * description: labels.adminDescription → ADMIN_ROLE_DESCRIPTION when hasTwoStepAdmin
 *              → SINGLE_ADMIN_ROLE_DESCRIPTION.
 * With no labels and hasTwoStepAdmin, the result equals today's constants exactly.
 */
export function resolveAdminRoleText(
  capabilities: AccessControlCapabilities | null | undefined
): AdminRoleText {
  const labels: unknown = capabilities?.labels;
  const adapterName = isRecord(labels) ? readNonBlankString(labels.adminName) : null;
  const adapterDescription = isRecord(labels) ? readNonBlankString(labels.adminDescription) : null;

  const fallbackDescription = capabilities?.hasTwoStepAdmin
    ? ADMIN_ROLE_DESCRIPTION
    : SINGLE_ADMIN_ROLE_DESCRIPTION;

  return {
    name: adapterName ?? ADMIN_ROLE_NAME,
    description: adapterDescription ?? fallbackDescription,
    nameSource: adapterName !== null ? 'adapter' : 'app',
    descriptionSource: adapterDescription !== null ? 'adapter' : 'app',
  };
}

/**
 * The synthetic admin role for the Roles page, or null.
 * null when !hasAdminRole(capabilities) or adminInfo is null.
 * With an admin: one member, exactly adminInfo.admin.
 * Without an admin: a role with no members when hasTwoStepAdmin (today's "No Admin (Renounced)"),
 * otherwise null, so a single-admin page shows the no-admin state instead.
 * Description priority: user's custom description > adapter > app fallback.
 */
export function buildAdminRole(input: {
  capabilities: AccessControlCapabilities | null | undefined;
  adminInfo: AdminInfo | null | undefined;
  customDescription?: string;
}): RoleWithDescription | null {
  const { capabilities, adminInfo, customDescription } = input;
  if (!hasAdminRole(capabilities) || !adminInfo) return null;

  const admin = readAdminAddress(adminInfo);
  // An empty admin role exists only for two-step contracts
  if (admin === null && !capabilities?.hasTwoStepAdmin) return null;

  const text = resolveAdminRoleText(capabilities);
  return {
    roleId: ADMIN_ROLE_ID,
    roleName: text.name,
    description: customDescription ?? text.description,
    isCustomDescription: !!customDescription,
    members: admin === null ? [] : [admin],
    isOwnerRole: false,
    isAdminRole: true,
    isHashDisplay: false,
  };
}

/**
 * The single admin as an Authorized Accounts row / dashboard count entry, or null.
 * Non-null only when hasSingleAdmin === true and there is an admin. Gated on the flag, not on
 * adminInfo being present, because the admin query is shared by key across pages.
 */
export function getSingleAdminAccount(
  capabilities: AccessControlCapabilities | null | undefined,
  adminInfo: AdminInfo | null | undefined
): AdminAccountEntry | null {
  if (!hasSingleAdminFlag(capabilities)) return null;
  const admin = readAdminAddress(adminInfo);
  if (admin === null) return null;
  return { address: admin, roleName: resolveAdminRoleText(capabilities).name };
}

// =============================================================================
// No-admin state
// =============================================================================

/**
 * Whether Roles and Authorized Accounts show the no-admin state.
 * true only when the contract is supported and either the access model is 'none', or it is
 * 'single-admin' and the admin read settled without error to an object with no admin.
 * false while the admin read is pending, on any error, and when it settled with nothing
 * (that is an error), so a failing read never looks like "no admin".
 * Never true for 'standard'. The caller still renders loading and error first.
 */
export function deriveNoAdminState(input: {
  isSupported: boolean;
  accessModel: AccessModel | null;
  adminInfo: AdminInfo | null | undefined;
  isAdminPending: boolean;
  hasAdminError: boolean;
}): boolean {
  const { isSupported, accessModel, adminInfo, isAdminPending, hasAdminError } = input;
  if (!isSupported) return false;
  if (accessModel === 'none') return true;
  if (accessModel !== 'single-admin') return false;
  if (isAdminPending || hasAdminError || !isRecord(adminInfo)) return false;
  return readAdminAddress(adminInfo) === null;
}
