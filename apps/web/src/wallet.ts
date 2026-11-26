export const BASE_CHAIN_ID_HEX = '0x2105'; // 8453 (Base Mainnet)
export const BASE_USDC_ADDRESS = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
export const BASE_EXPLORER_URL = 'https://basescan.org';

interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
}

declare global {
  interface Window {
    ethereum?: Eip1193Provider;
  }
}

export interface ConnectedWallet {
  address: string;
  chainIdHex: string;
  usdcBalanceFormatted: string;
}

let cachedWallet: ConnectedWallet | null = null;

export function getConnectedWallet(): ConnectedWallet | null {
  return cachedWallet;
}

export function shortAddress(addr: string): string {
  if (!addr || addr.length < 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function getProvider(): Eip1193Provider {
  if (!window.ethereum) {
    throw new Error(
      'No Web3 wallet detected. Install MetaMask, Coinbase Wallet, or Rabby to send real Base Mainnet USDC.',
    );
  }
  return window.ethereum;
}

export async function ensureBaseMainnet(provider: Eip1193Provider): Promise<void> {
  const currentChain = (await provider.request({ method: 'eth_chainId' })) as string;
  if (currentChain?.toLowerCase() === BASE_CHAIN_ID_HEX) return;

  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: BASE_CHAIN_ID_HEX }],
    });
  } catch (err) {
    const code = (err as { code?: number })?.code;
    if (code === 4902) {
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: BASE_CHAIN_ID_HEX,
            chainName: 'Base',
            nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
            rpcUrls: ['https://mainnet.base.org'],
            blockExplorerUrls: [BASE_EXPLORER_URL],
          },
        ],
      });
    } else {
      throw new Error('Please switch your wallet network to Base Mainnet (Chain ID 8453).');
    }
  }
}

function pad32(hexWithoutPrefix: string): string {
  return hexWithoutPrefix.toLowerCase().padStart(64, '0');
}

export async function fetchBaseUsdcBalance(
  provider: Eip1193Provider,
  address: string,
): Promise<string> {
  // balanceOf(address) selector = 0x70a08231
  const data = `0x70a08231${pad32(address.replace(/^0x/, ''))}`;
  const raw = (await provider.request({
    method: 'eth_call',
    params: [{ to: BASE_USDC_ADDRESS, data }, 'latest'],
  })) as string;
  const atomic = BigInt(raw && raw !== '0x' ? raw : '0x0');
  const whole = atomic / 1_000_000n;
  const cents = (atomic % 1_000_000n) / 10_000n;
  return `${whole.toLocaleString('en-US')}.${String(cents).padStart(2, '0')} USDC`;
}

export async function connectBaseWallet(): Promise<ConnectedWallet> {
  const provider = getProvider();
  const accounts = (await provider.request({ method: 'eth_requestAccounts' })) as string[];
  const address = accounts[0];
  if (!address) {
    throw new Error('Wallet connection cancelled.');
  }
  await ensureBaseMainnet(provider);
  const usdcBalanceFormatted = await fetchBaseUsdcBalance(provider, address).catch(() => '— USDC');
  cachedWallet = {
    address,
    chainIdHex: BASE_CHAIN_ID_HEX,
    usdcBalanceFormatted,
  };
  return cachedWallet;
}

/**
 * Prompts the Principal's connected wallet to send real ERC-20 USDC on Base Mainnet
 * directly to the worker's verified wallet address, then waits for on-chain confirmation.
 */
export async function sendBaseMainnetUsdc(
  recipientAddress: string,
  amountMinorCents: number,
): Promise<{ txHash: string; explorerUrl: string }> {
  if (!/^0x[a-fA-F0-9]{40}$/.test(recipientAddress)) {
    throw new Error(`Invalid recipient Base wallet address: ${recipientAddress}`);
  }
  const provider = getProvider();
  const wallet = cachedWallet ?? (await connectBaseWallet());
  await ensureBaseMainnet(provider);

  const amountAtomic = BigInt(amountMinorCents) * 10_000n; // 6-decimal USDC
  // ERC-20 transfer(address,uint256) selector = 0xa9059cbb
  const data = `0xa9059cbb${pad32(recipientAddress.replace(/^0x/, ''))}${pad32(amountAtomic.toString(16))}`;

  const txHash = (await provider.request({
    method: 'eth_sendTransaction',
    params: [
      {
        from: wallet.address,
        to: BASE_USDC_ADDRESS,
        value: '0x0',
        data,
      },
    ],
  })) as string;

  if (!txHash || !/^0x[a-fA-F0-9]{64}$/.test(txHash)) {
    throw new Error('Wallet did not return a valid transaction hash.');
  }

  // Wait up to 45s for Base Mainnet receipt (~2s typical block time)
  for (let i = 0; i < 30; i += 1) {
    const receipt = (await provider.request({
      method: 'eth_getTransactionReceipt',
      params: [txHash],
    })) as { status?: string } | null;
    if (receipt) {
      if (receipt.status !== '0x1') {
        throw new Error(`Transaction reverted on Base Mainnet (${txHash})`);
      }
      // Refresh cached balance after settlement
      cachedWallet = {
        ...wallet,
        usdcBalanceFormatted: await fetchBaseUsdcBalance(provider, wallet.address).catch(
          () => wallet.usdcBalanceFormatted,
        ),
      };
      return {
        txHash,
        explorerUrl: `${BASE_EXPLORER_URL}/tx/${txHash}`,
      };
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  return {
    txHash,
    explorerUrl: `${BASE_EXPLORER_URL}/tx/${txHash}`,
  };
}
