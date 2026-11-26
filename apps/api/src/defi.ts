import {
  BASE_MAINNET_CHAIN_ID,
  BASE_MAINNET_EXPLORER_URL,
  BASE_MAINNET_USDC_ADDRESS,
  LidError,
} from '@lid/protocol';
import { createPublicClient, http, verifyMessage } from 'viem';
import { base } from 'viem/chains';

const ERC20_TRANSFER_TOPIC =
  '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

export interface VerifiedBaseUsdcTransfer {
  txHash: string;
  chainId: number;
  blockNumber: number;
  usdcAddress: string;
  from: string;
  to: string;
  amountAtomic: bigint;
  explorerUrl: string;
}

export interface VerifyBaseUsdcParams {
  txHash: string;
  expectedRecipient: string;
  expectedMinAtomicUsdc: bigint;
  rpcUrl?: string;
  fetchFn?: typeof fetch;
}

export type BaseUsdcVerifierFn = (
  params: VerifyBaseUsdcParams,
) => Promise<VerifiedBaseUsdcTransfer>;

export interface VerifyWalletSignatureParams {
  address: string;
  message: string;
  signature: string;
  rpcUrl?: string;
}

export type WalletSignatureVerifierFn = (
  params: VerifyWalletSignatureParams,
) => Promise<boolean>;

/**
 * Cryptographically verifies an Ethereum personal_sign / SIWE signature.
 * 1. Fast local ECDSA secp256k1 verification for standard EOA wallets (MetaMask, Rabby, Phantom, etc.).
 * 2. Automatic Base Mainnet RPC fallback for EIP-1271 / EIP-6492 Smart Contract Wallets (e.g. Coinbase Smart Wallet).
 */
export async function verifyWalletAuthSignature(
  params: VerifyWalletSignatureParams,
): Promise<boolean> {
  if (!/^0x[a-fA-F0-9]{40}$/.test(params.address)) return false;
  if (!/^0x[a-fA-F0-9]+$/.test(params.signature) || params.signature.length < 130) return false;

  const address = params.address as `0x${string}`;
  const signature = params.signature as `0x${string}`;

  try {
    const eoaOk = await verifyMessage({
      address,
      message: params.message,
      signature,
    });
    if (eoaOk) return true;
  } catch {
    // Fall through to EIP-1271/EIP-6492 check (e.g. Coinbase Smart Wallet signatures are longer than 65 bytes)
  }

  try {
    const rpcUrl = params.rpcUrl ?? process.env.LID_BASE_RPC_URL ?? 'https://mainnet.base.org';
    const client = createPublicClient({
      chain: base,
      transport: http(rpcUrl),
    });
    return await client.verifyMessage({
      address,
      message: params.message,
      signature,
    });
  } catch {
    return false;
  }
}

export function getBaseDefiConfig() {
  const rpcUrl = process.env.LID_BASE_RPC_URL ?? 'https://mainnet.base.org';
  const escrowContract = process.env.LID_BASE_ESCROW_CONTRACT ?? null;
  const walletConnectProjectId = process.env.LID_WALLETCONNECT_PROJECT_ID ?? null;
  return {
    chainId: BASE_MAINNET_CHAIN_ID,
    chainIdHex: '0x2105',
    chainName: 'Base',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrl,
    usdcAddress: BASE_MAINNET_USDC_ADDRESS,
    usdcDecimals: 6,
    explorerUrl: BASE_MAINNET_EXPLORER_URL,
    escrowContract,
    walletConnectProjectId,
    mode: escrowContract ? ('SMART_CONTRACT_ESCROW' as const) : ('DIRECT_BASE_USDC' as const),
  };
}

/**
 * Independently verifies a confirmed ERC-20 USDC Transfer on Base Mainnet (Chain ID 8453).
 *
 * Checks:
 * 1. Transaction receipt exists on Base Mainnet and status === '0x1' (not reverted)
 * 2. Receipt logs contain an ERC-20 Transfer(from, to, value) emitted by official Base USDC
 *    (0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913)
 * 3. Recipient `to` matches expectedRecipient exactly
 * 4. Transferred atomic micro-USDC >= expectedMinAtomicUsdc
 */
export async function verifyBaseMainnetUsdcTransfer(
  params: VerifyBaseUsdcParams,
): Promise<VerifiedBaseUsdcTransfer> {
  const rpcUrl = params.rpcUrl ?? process.env.LID_BASE_RPC_URL ?? 'https://mainnet.base.org';
  const fetchFn = params.fetchFn ?? fetch;

  const rpcRes = await fetchFn(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_getTransactionReceipt',
      params: [params.txHash],
    }),
  });

  if (!rpcRes.ok) {
    throw new LidError(
      'GATE_FAILED',
      `Base Mainnet RPC error (${rpcRes.status}) while verifying tx ${params.txHash}`,
      502,
    );
  }

  const rpcJson = (await rpcRes.json()) as {
    error?: { message?: string };
    result?: {
      status?: string;
      blockNumber?: string;
      logs?: Array<{
        address?: string;
        topics?: string[];
        data?: string;
      }>;
    } | null;
  };

  if (rpcJson.error) {
    throw new LidError(
      'GATE_FAILED',
      `Base Mainnet RPC returned error: ${rpcJson.error.message ?? 'unknown error'}`,
      502,
    );
  }

  const receipt = rpcJson.result;
  if (!receipt) {
    throw new LidError(
      'GATE_FAILED',
      `Transaction ${params.txHash} is not yet confirmed on Base Mainnet. Wait a few seconds and retry.`,
      400,
    );
  }

  if (receipt.status !== '0x1') {
    throw new LidError(
      'GATE_FAILED',
      `Transaction ${params.txHash} reverted on Base Mainnet (status=${String(receipt.status)})`,
      400,
    );
  }

  const usdcLower = BASE_MAINNET_USDC_ADDRESS.toLowerCase();
  const recipientHex = params.expectedRecipient.toLowerCase().replace(/^0x/, '');

  for (const log of receipt.logs ?? []) {
    if ((log.address ?? '').toLowerCase() !== usdcLower) continue;
    const topics = log.topics ?? [];
    if (topics.length < 3) continue;
    if ((topics[0] ?? '').toLowerCase() !== ERC20_TRANSFER_TOPIC) continue;

    const fromTopic = (topics[1] ?? '').toLowerCase().replace(/^0x/, '');
    const toTopic = (topics[2] ?? '').toLowerCase().replace(/^0x/, '');
    const toAddrHex = toTopic.slice(-40);
    if (toAddrHex !== recipientHex) continue;

    const amountAtomic = BigInt(log.data ?? '0x0');
    if (amountAtomic >= params.expectedMinAtomicUsdc) {
      const fromAddr = `0x${fromTopic.slice(-40)}`;
      const toAddr = `0x${toAddrHex}`;
      return {
        txHash: params.txHash,
        chainId: BASE_MAINNET_CHAIN_ID,
        blockNumber: parseInt(receipt.blockNumber ?? '0x0', 16),
        usdcAddress: BASE_MAINNET_USDC_ADDRESS,
        from: fromAddr,
        to: toAddr,
        amountAtomic,
        explorerUrl: `${BASE_MAINNET_EXPLORER_URL}/tx/${params.txHash}`,
      };
    }
  }

  throw new LidError(
    'GATE_FAILED',
    `Base Mainnet tx ${params.txHash} did not transfer at least ${params.expectedMinAtomicUsdc.toString()} micro-USDC to ${params.expectedRecipient} on official Base USDC (${BASE_MAINNET_USDC_ADDRESS})`,
    400,
  );
}
