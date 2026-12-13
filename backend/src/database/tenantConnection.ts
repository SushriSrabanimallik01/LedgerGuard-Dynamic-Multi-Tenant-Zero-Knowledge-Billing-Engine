import mongoose, { Connection } from 'mongoose';

const TENANT_ID_PATTERN = /^[a-zA-Z0-9_-]{2,64}$/;

/**
 * Derives a safe, isolated MongoDB database name for a given authenticated tenant ID.
 * Rejects invalid characters to prevent database-name traversal or injection.
 */
export function resolveTenantDbName(tenantId: string): string {
  const trimmed = tenantId?.trim();
  if (!trimmed || !TENANT_ID_PATTERN.test(trimmed)) {
    throw new Error(`Invalid tenant identifier for database routing: "${tenantId}"`);
  }
  return `ledgerguard_tenant_${trimmed.toLowerCase()}`;
}

/**
 * Dynamic Multi-Tenant Database Connection Router.
 * Uses Mongoose's `useDb(..., { useCache: true })` on top of the pooled primary connection
 * so each tenant accesses a logically isolated database namespace without spawning
 * unbounded connection pools.
 */
export function getTenantConnection(tenantId: string): Connection {
  if (mongoose.connection.readyState !== 1) {
    throw new Error('Primary MongoDB connection is not active. Call connectDatabase() first.');
  }
  const dbName = resolveTenantDbName(tenantId);
  return mongoose.connection.useDb(dbName, { useCache: true });
}
