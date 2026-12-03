/**
 * SF-1 sac-recognition, INV-21: adapter labels survive a reload.
 *
 * Saves capabilities the way Add Contract does, reads the record back through the storage the
 * dashboard uses, and checks the dashboard's badge rows match what the success state showed.
 * (artifacts/001-sac-support/sf-1-sac-recognition/03-invariants.md)
 */
import './setup';

import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ContractSchemaInput } from '@/types/storage';

import {
  caps,
  ISSUED_ASSET_CAPABILITIES,
  NAMED_NO_ADMIN_CAPABILITIES,
} from '../../../__tests__/fixtures/capabilities';
import { resolveCapabilityBadges } from '../../../constants';
import { RecentContractsStorage } from '../RecentContractsStorage';

class TestRecentContractsStorage extends RecentContractsStorage {
  constructor(testDb: Dexie) {
    super();
    Object.assign(this, { table: testDb.table('recentContracts') });
  }
}

function createTestDatabase(): Dexie {
  const db = new Dexie(`TestDB-RecentContracts-labels-${Date.now()}-${Math.random()}`);
  db.version(1).stores({
    recentContracts: '++id, &[networkId+address], [networkId+lastAccessed]',
  });
  db.version(2).stores({
    recentContracts: '++id, &[networkId+address], [networkId+lastAccessed], source',
  });
  return db;
}

function schemaInput(overrides: Partial<ContractSchemaInput>): ContractSchemaInput {
  return {
    address: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
    networkId: 'stellar-testnet',
    ecosystem: 'stellar',
    schema: { name: 'Token', ecosystem: 'stellar', functions: [], events: [] },
    source: 'fetched',
    ...overrides,
  };
}

describe('INV-21: the label survives a reload', () => {
  let testDb: Dexie;
  let storage: TestRecentContractsStorage;

  beforeEach(async () => {
    testDb = createTestDatabase();
    storage = new TestRecentContractsStorage(testDb);
    await testDb.open();
  });

  afterEach(async () => {
    testDb.close();
    await testDb.delete();
  });

  it.each([
    ['issued asset', ISSUED_ASSET_CAPABILITIES],
    ['named, no admin', NAMED_NO_ADMIN_CAPABILITIES],
  ])(
    '%s: stored capabilities keep labels and notes and resolve to the same badges',
    async (_n, c) => {
      const input = schemaInput({ capabilities: c });
      await storage.addOrUpdateWithSchema(input);
      const record = await storage.getByAddressAndNetwork(input.address, input.networkId);

      expect(record?.capabilities).toEqual(c);
      expect(resolveCapabilityBadges(record?.capabilities)).toEqual(resolveCapabilityBadges(c));
    }
  );

  it('a record saved before 3.7.0 (no labels) resolves as it does today', async () => {
    const legacy = caps({ hasOwnable: true, hasTwoStepOwnable: true });
    const input = schemaInput({ capabilities: legacy });
    await storage.addOrUpdateWithSchema(input);
    const record = await storage.getByAddressAndNetwork(input.address, input.networkId);

    const { typeBadges, featureBadges } = resolveCapabilityBadges(record?.capabilities);
    expect(typeBadges.map((b) => b.label)).toEqual(['Ownable']);
    expect(featureBadges.map((b) => b.label)).toEqual(['Two-Step Ownership']);
  });

  it('a record with no capabilities resolves to empty rows (the card shows "Unknown")', async () => {
    const input = schemaInput({});
    await storage.addOrUpdateWithSchema(input);
    const record = await storage.getByAddressAndNetwork(input.address, input.networkId);

    expect(record?.capabilities).toBeUndefined();
    expect(resolveCapabilityBadges(record?.capabilities)).toEqual({
      typeBadges: [],
      featureBadges: [],
    });
  });
});
