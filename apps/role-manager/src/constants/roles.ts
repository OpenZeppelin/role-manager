/**
 * Role-related constants
 *
 * Centralized constants for role identifiers and names used across the app.
 */

// =============================================================================
// Owner Role Constants
// =============================================================================

/** Synthetic role ID for the contract owner */
export const OWNER_ROLE_ID = 'OWNER_ROLE';

/** Display name for the owner role */
export const OWNER_ROLE_NAME = 'Owner';

/** Default description for the owner role */
export const OWNER_ROLE_DESCRIPTION = 'Contract owner with full administrative privileges';

// =============================================================================
// Contract Admin Constants (Feature: 016-two-step-admin-assignment)
// =============================================================================

/**
 * Synthetic role ID for the contract admin (from getAdminInfo())
 *
 * This is DIFFERENT from the enumerated "ADMIN_ROLE" in AccessControl:
 * - CONTRACT_ADMIN: Single privileged account, transferred via two-step process
 * - ADMIN_ROLE: Standard AccessControl role that can have multiple members
 */
export const ADMIN_ROLE_ID = 'CONTRACT_ADMIN';

/** Display name for the contract admin role */
export const ADMIN_ROLE_NAME = 'Contract Admin';

/** Default description for the contract admin role */
export const ADMIN_ROLE_DESCRIPTION =
  'The Contract Admin has the highest privileges for managing access control settings. Transferred via two-step process.';

// =============================================================================
// Single Admin and No Admin Constants (single-admin views, SF-2)
// =============================================================================
// Generic copy keyed off adapter capabilities. Contract-specific text (the admin's
// name, its powers, why a contract has no admin) comes from the adapter's labels and notes.

/**
 * Fallback description for a single-admin role when the adapter sends no
 * `labels.adminDescription`. The name fallback is ADMIN_ROLE_NAME.
 */
export const SINGLE_ADMIN_ROLE_DESCRIPTION =
  'The single address that holds admin control of this contract.';

/** Title of the no-admin empty state on Roles and Authorized Accounts */
export const NO_ADMIN_TITLE = 'No Admin';

/** The app's own sentence in the no-admin empty state; the adapter's notes follow it */
export const NO_ADMIN_DESCRIPTION = 'This contract has no admin. There is nothing to manage.';

/**
 * Error shown when the adapter reports a single admin but returns no admin info
 * (no getAdminInfo, or an empty result). Showing "no admin" there would be false.
 */
export const ADMIN_UNREADABLE_MESSAGE = 'The admin of this contract could not be read.';
