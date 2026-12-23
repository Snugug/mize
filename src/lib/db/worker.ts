/**
 * Dedicated module Web Worker exposing all native IndexedDB operations over RPC.
 */
import * as ops from './operations';
import { serve } from './rpc';

export type WorkerAPI = typeof ops;

type Method = keyof WorkerAPI;

serve<Method, unknown[], unknown>(async (method, args) => {
  const fn = ops[method] as (...params: unknown[]) => Promise<unknown>;
  return fn(...args);
});
