import { Buffer } from 'buffer';

// Polyfill Node globals required by @coinbase/wallet-sdk & @walletconnect/ethereum-provider in browsers
const g = globalThis as unknown as {
  Buffer?: typeof Buffer;
  process?: { env: Record<string, string | undefined>; version?: string };
  global?: typeof globalThis;
};

if (!g.Buffer) {
  g.Buffer = Buffer;
}
if (!g.global) {
  g.global = globalThis;
}
if (!g.process) {
  g.process = { env: {} };
}
