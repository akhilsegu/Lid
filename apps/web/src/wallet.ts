import './polyfills.js';
import { createCoinbaseWalletSDK } from '@coinbase/wallet-sdk';
import QRCode from 'qrcode';

export const BASE_CHAIN_ID_NUM = 8453;
export const BASE_CHAIN_ID_HEX = '0x2105'; // 8453 (Base Mainnet)
export const BASE_USDC_ADDRESS = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
export const BASE_EXPLORER_URL = 'https://basescan.org';
export const BASE_PUBLIC_RPC_URL = 'https://mainnet.base.org';
const WC_PROJECT_ID_STORAGE_KEY = 'lid_wc_project_id';

export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  disconnect?(): Promise<void>;
  isMetaMask?: boolean;
  isCoinbaseWallet?: boolean;
  isRabby?: boolean;
  isBraveWallet?: boolean;
  isPhantom?: boolean;
  isTrust?: boolean;
  isTrustWallet?: boolean;
  isRainbow?: boolean;
  isOkxWallet?: boolean;
}

interface Eip6963ProviderInfo {
  uuid: string;
  name: string;
  icon: string;
  rdns: string;
}

interface Eip6963ProviderDetail {
  info: Eip6963ProviderInfo;
  provider: Eip1193Provider;
}

interface Eip6963AnnounceEvent extends Event {
  detail: Eip6963ProviderDetail;
}

declare global {
  interface Window {
    ethereum?: Eip1193Provider & { providers?: Eip1193Provider[] };
    phantom?: { ethereum?: Eip1193Provider };
    trustwallet?: Eip1193Provider;
    okxwallet?: Eip1193Provider;
    coinbaseWalletExtension?: Eip1193Provider;
  }
}

export interface DiscoveredWallet {
  id: string;
  name: string;
  icon?: string;
  rdns?: string;
  provider: Eip1193Provider;
}

export interface ConnectedWallet {
  address: string;
  chainIdHex: string;
  usdcBalanceFormatted: string;
  walletName: string;
  signature: string;
  signedAt: string;
}

interface CatalogWalletItem {
  id: string;
  name: string;
  subtitle: string;
  logoSvg: string;
  rdnsMatches: string[];
  installUrl: string;
  mode: 'metamask' | 'coinbase' | 'walletconnect' | 'injected';
  matchLegacy?: () => Eip1193Provider | null;
}

let cachedWallet: ConnectedWallet | null = null;
let activeProvider: Eip1193Provider | null = null;
let activeDisconnectFn: (() => Promise<void>) | null = null;
let coinbaseProviderInstance: Eip1193Provider | null = null;
let cachedServerWcProjectId: string | null | undefined = undefined;
const eip6963Wallets = new Map<string, DiscoveredWallet>();

if (typeof window !== 'undefined') {
  window.addEventListener('eip6963:announceProvider', (event: Event) => {
    const detail = (event as Eip6963AnnounceEvent).detail;
    if (!detail?.info?.uuid || !detail.provider) return;
    const key = detail.info.rdns || detail.info.uuid;
    eip6963Wallets.set(key, {
      id: key,
      name: detail.info.name,
      icon: detail.info.icon,
      rdns: detail.info.rdns,
      provider: detail.provider,
    });
  });
  window.dispatchEvent(new Event('eip6963:requestProvider'));
}

export function getConnectedWallet(): ConnectedWallet | null {
  return cachedWallet;
}

export function disconnectBaseWallet(): void {
  const provider = activeProvider;
  const disconnectFn = activeDisconnectFn;
  cachedWallet = null;
  activeProvider = null;
  activeDisconnectFn = null;
  if (disconnectFn) {
    void disconnectFn().catch(() => {});
  } else if (provider?.disconnect) {
    void provider.disconnect().catch(() => {});
  }
}

export function shortAddress(addr: string): string {
  if (!addr || addr.length < 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function getInjectedProviders(): Eip1193Provider[] {
  if (typeof window === 'undefined' || !window.ethereum) return [];
  if (Array.isArray(window.ethereum.providers) && window.ethereum.providers.length > 0) {
    return window.ethereum.providers;
  }
  return [window.ethereum];
}

// Crisp inline SVG icons for the Hyperliquid-style Connect modal
const LOGOS = {
  metamask: `<svg viewBox="0 0 36 36" width="32" height="32" fill="none"><rect width="36" height="36" rx="9" fill="#1b262c"/><path d="M27.5 8.5L19.9 14.2L21.3 10.9L27.5 8.5Z" fill="#E17726"/><path d="M8.5 8.5L16 14.3L14.7 10.9L8.5 8.5Z" fill="#E27625"/><path d="M24.8 22.9L22.8 26L27.1 27.2L28.3 23L24.8 22.9Z" fill="#E27625"/><path d="M7.7 23L8.9 27.2L13.2 26L11.2 22.9L7.7 23Z" fill="#E27625"/><path d="M13 16.5L11.8 18.3L16 18.5L15.9 13.9L13 16.5Z" fill="#E27625"/><path d="M23 16.5L20 13.8L19.9 18.5L24.2 18.3L23 16.5Z" fill="#E27625"/><path d="M13.2 26L15.8 24.7L13.6 23L13.2 26Z" fill="#E27625"/><path d="M20.2 24.7L22.8 26L22.4 23L20.2 24.7Z" fill="#E27625"/><path d="M16 18.5L13.6 23L15.8 24.7L18 23.6L20.2 24.7L22.4 23L19.9 18.5H16Z" fill="#F5841F"/></svg>`,
  coinbase: `<svg viewBox="0 0 36 36" width="32" height="32" fill="none"><rect width="36" height="36" rx="9" fill="#0052FF"/><circle cx="18" cy="18" r="10" fill="#FFFFFF"/><rect x="14.5" y="14.5" width="7" height="7" rx="1.6" fill="#0052FF"/></svg>`,
  walletconnect: `<svg viewBox="0 0 36 36" width="32" height="32" fill="none"><rect width="36" height="36" rx="9" fill="#3B99FC"/><path d="M12.2 14.7C15.4 11.6 20.6 11.6 23.8 14.7L24.2 15.1C24.4 15.3 24.4 15.6 24.2 15.8L22.9 17C22.8 17.1 22.6 17.1 22.5 17L22 16.5C19.8 14.3 16.2 14.3 14 16.5L13.4 17.1C13.3 17.2 13.1 17.2 13 17.1L11.7 15.8C11.5 15.6 11.5 15.3 11.7 15.1L12.2 14.7ZM26.5 17.4L27.7 18.5C27.9 18.7 27.9 19 27.7 19.2L22.5 24.3C22.3 24.5 22 24.5 21.8 24.3L18.1 20.7C18.05 20.65 17.95 20.65 17.9 20.7L14.2 24.3C14 24.5 13.7 24.5 13.5 24.3L8.3 19.2C8.1 19 8.1 18.7 8.3 18.5L9.5 17.4C9.7 17.2 10 17.2 10.2 17.4L13.9 21C13.95 21.05 14.05 21.05 14.1 21L17.8 17.4C18 17.2 18.3 17.2 18.5 17.4L22.2 21C22.25 21.05 22.35 21.05 22.4 21L26.1 17.4C26.2 17.2 26.4 17.2 26.5 17.4Z" fill="#FFFFFF"/></svg>`,
  rabby: `<svg viewBox="0 0 36 36" width="32" height="32" fill="none"><rect width="36" height="36" rx="9" fill="#7084FF"/><path d="M11 22.5C11 18.4 14.4 15.5 19.5 15.5C23.5 15.5 26 17.6 26 20.6C26 23.2 23.6 25 20.2 25H13.5C12.1 25 11 23.9 11 22.5Z" fill="#FFFFFF"/><path d="M14.2 16.5C12.3 14.3 11.4 11.8 12.5 10.7C13.6 9.6 16.2 11.3 18 14.2" fill="#FFFFFF"/><path d="M18.6 15.6C18.2 12.6 18.9 10.2 20.4 10.1C21.8 10 22.7 12.5 22 15.7" fill="#D9E0FF"/><circle cx="22.1" cy="19.6" r="1.2" fill="#7084FF"/></svg>`,
  phantom: `<svg viewBox="0 0 36 36" width="32" height="32" fill="none"><rect width="36" height="36" rx="9" fill="#AB9FF2"/><path d="M26.5 18.2C26.5 13.4 22.8 10 18.2 10C13.2 10 9.5 13.9 9.5 19.2C9.5 23.4 12.2 26 15.4 26C17.4 26 18.8 24.8 19.6 23.7C20.2 24.8 21.4 25.5 22.8 25.5C25.2 25.5 26.5 22.4 26.5 18.2Z" fill="#FFFFFF"/><circle cx="16.2" cy="17.3" r="1.4" fill="#2E2252"/><circle cx="21" cy="17.3" r="1.4" fill="#2E2252"/></svg>`,
  okx: `<svg viewBox="0 0 36 36" width="32" height="32" fill="none"><rect width="36" height="36" rx="9" fill="#0B0E11"/><rect x="9.5" y="9.5" width="5.3" height="5.3" rx="1" fill="#FFFFFF"/><rect x="21.2" y="9.5" width="5.3" height="5.3" rx="1" fill="#FFFFFF"/><rect x="15.35" y="15.35" width="5.3" height="5.3" rx="1" fill="#FFFFFF"/><rect x="9.5" y="21.2" width="5.3" height="5.3" rx="1" fill="#FFFFFF"/><rect x="21.2" y="21.2" width="5.3" height="5.3" rx="1" fill="#FFFFFF"/></svg>`,
  trust: `<svg viewBox="0 0 36 36" width="32" height="32" fill="none"><rect width="36" height="36" rx="9" fill="#0500FF"/><path d="M18 8.5L26 11.8V18.3C26 23.1 22.5 26.7 18 28.2C13.5 26.7 10 23.1 10 18.3V11.8L18 8.5Z" stroke="#FFFFFF" stroke-width="2.4" fill="none"/></svg>`,
  rainbow: `<svg viewBox="0 0 36 36" width="32" height="32" fill="none"><rect width="36" height="36" rx="9" fill="#174299"/><path d="M10 24C10 16.8 15.8 11 23 11H26V14.5H23C17.8 14.5 13.5 18.8 13.5 24V26H10V24Z" fill="#FF494A"/><path d="M14.5 24C14.5 19.3 18.3 15.5 23 15.5H26V19H23C20.2 19 18 21.2 18 24V26H14.5V24Z" fill="#FFD029"/><path d="M19 24C19 21.8 20.8 20 23 20H26V23.5H23C22.7 23.5 22.5 23.7 22.5 24V26H19V24Z" fill="#32D583"/></svg>`,
};

const WALLET_CATALOG: CatalogWalletItem[] = [
  {
    id: 'metamask',
    name: 'MetaMask',
    subtitle: 'Connect & Sign directly in MetaMask app or extension',
    logoSvg: LOGOS.metamask,
    rdnsMatches: ['io.metamask', 'io.metamask.flask', 'io.metamask.mmi'],
    installUrl: 'https://metamask.io/download/',
    mode: 'metamask',
    matchLegacy: () =>
      getInjectedProviders().find(
        (p) => p.isMetaMask && !p.isRabby && !p.isBraveWallet && !p.isPhantom && !p.isOkxWallet,
      ) ?? null,
  },
  {
    id: 'coinbase',
    name: 'Coinbase Wallet',
    subtitle: 'Smart Wallet (Passkey / Face ID) · Extension · App',
    logoSvg: LOGOS.coinbase,
    rdnsMatches: ['com.coinbase.wallet'],
    installUrl: 'https://www.coinbase.com/wallet/downloads',
    mode: 'coinbase',
    matchLegacy: () =>
      window.coinbaseWalletExtension ??
      getInjectedProviders().find((p) => Boolean(p.isCoinbaseWallet)) ??
      null,
  },
  {
    id: 'walletconnect',
    name: 'WalletConnect',
    subtitle: 'Scan QR or pair 300+ mobile wallets directly',
    logoSvg: LOGOS.walletconnect,
    rdnsMatches: [],
    installUrl: 'https://walletconnect.network/',
    mode: 'walletconnect',
  },
  {
    id: 'rabby',
    name: 'Rabby Wallet',
    subtitle: 'EVM browser wallet',
    logoSvg: LOGOS.rabby,
    rdnsMatches: ['io.rabby'],
    installUrl: 'https://rabby.io/',
    mode: 'injected',
    matchLegacy: () => getInjectedProviders().find((p) => Boolean(p.isRabby)) ?? null,
  },
  {
    id: 'phantom',
    name: 'Phantom',
    subtitle: 'Multi-chain browser wallet',
    logoSvg: LOGOS.phantom,
    rdnsMatches: ['app.phantom'],
    installUrl: 'https://phantom.app/download',
    mode: 'injected',
    matchLegacy: () =>
      window.phantom?.ethereum ??
      getInjectedProviders().find((p) => Boolean(p.isPhantom)) ??
      null,
  },
  {
    id: 'okx',
    name: 'OKX Wallet',
    subtitle: 'Web3 wallet extension',
    logoSvg: LOGOS.okx,
    rdnsMatches: ['com.okex.wallet'],
    installUrl: 'https://www.okx.com/web3',
    mode: 'injected',
    matchLegacy: () =>
      window.okxwallet ??
      getInjectedProviders().find((p) => Boolean(p.isOkxWallet)) ??
      null,
  },
  {
    id: 'trust',
    name: 'Trust Wallet',
    subtitle: 'Browser & mobile wallet',
    logoSvg: LOGOS.trust,
    rdnsMatches: ['com.trustwallet.app'],
    installUrl: 'https://trustwallet.com/download',
    mode: 'injected',
    matchLegacy: () =>
      window.trustwallet ??
      getInjectedProviders().find((p) => Boolean(p.isTrust || p.isTrustWallet)) ??
      null,
  },
  {
    id: 'rainbow',
    name: 'Rainbow',
    subtitle: 'Ethereum & Base wallet',
    logoSvg: LOGOS.rainbow,
    rdnsMatches: ['me.rainbow'],
    installUrl: 'https://rainbow.me/download',
    mode: 'injected',
    matchLegacy: () => getInjectedProviders().find((p) => Boolean(p.isRainbow)) ?? null,
  },
];

function findDetectedProviderForCatalogItem(item: CatalogWalletItem): DiscoveredWallet | null {
  for (const w of eip6963Wallets.values()) {
    const rdns = (w.rdns ?? '').toLowerCase();
    const name = w.name.toLowerCase();
    if (
      item.rdnsMatches.some((m) => rdns === m || rdns.startsWith(m)) ||
      name.includes(item.name.toLowerCase().split(' ')[0]!)
    ) {
      return w;
    }
  }
  const legacy = item.matchLegacy?.() ?? null;
  if (legacy) {
    return { id: item.id, name: item.name, provider: legacy };
  }
  return null;
}

function listExtraDetectedWallets(): DiscoveredWallet[] {
  const claimedIds = new Set<string>();
  for (const item of WALLET_CATALOG) {
    const found = findDetectedProviderForCatalogItem(item);
    if (found) claimedIds.add(found.id);
  }
  const extras: DiscoveredWallet[] = [];
  for (const w of eip6963Wallets.values()) {
    if (!claimedIds.has(w.id)) {
      extras.push(w);
    }
  }
  if (extras.length === 0 && claimedIds.size === 0 && typeof window !== 'undefined' && window.ethereum) {
    extras.push({
      id: 'browser-wallet',
      name: window.ethereum.isBraveWallet ? 'Brave Wallet' : 'Browser Wallet',
      provider: window.ethereum,
    });
  }
  return extras;
}

function randomNonceHex(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function buildSignInMessage(address?: string): { message: string; issuedAt: string } {
  const issuedAt = new Date().toISOString();
  const domain = typeof window !== 'undefined' ? window.location.host : 'lid-v01.onrender.com';
  const nonce = randomNonceHex();
  const lines = [
    'Sign in to LID v0.1 Protocol',
    '',
    `Domain: ${domain}`,
    ...(address ? [`Wallet: ${address}`] : []),
    'Network: Base Mainnet (Chain ID 8453)',
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt}`,
    '',
    'This signature is free (no gas) and only verifies wallet ownership.',
  ];
  return { message: lines.join('\n'), issuedAt };
}

function utf8ToHex(str: string): string {
  const bytes = new TextEncoder().encode(str);
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function getCoinbaseSmartWalletProvider(): Eip1193Provider {
  if (!coinbaseProviderInstance) {
    const sdk = createCoinbaseWalletSDK({
      appName: 'LID v0.1 — Safe AI + Human Escrow',
      appChainIds: [BASE_CHAIN_ID_NUM],
      preference: {
        options: 'all',
      },
    });
    coinbaseProviderInstance = sdk.getProvider() as unknown as Eip1193Provider;
  }
  return coinbaseProviderInstance;
}

async function resolveWalletConnectProjectId(): Promise<string | null> {
  const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(WC_PROJECT_ID_STORAGE_KEY) : null;
  if (stored && stored.trim().length >= 16) return stored.trim();

  if (cachedServerWcProjectId !== undefined) {
    return cachedServerWcProjectId;
  }
  try {
    const res = await fetch('/v1/defi/config');
    if (res.ok) {
      const json = (await res.json()) as { defi?: { walletConnectProjectId?: string | null } };
      cachedServerWcProjectId = json.defi?.walletConnectProjectId ?? null;
      return cachedServerWcProjectId;
    }
  } catch {
    // ignore fetch failures
  }
  cachedServerWcProjectId = null;
  return null;
}

async function connectMetaMaskSdk(
  onDisplayUri: (uri: string) => void,
  onStatus: (msg: string) => void,
): Promise<ConnectedWallet> {
  onStatus('Starting MetaMask secure pairing…');
  const { createEVMClient } = await import('@metamask/connect-evm');
  const { message, issuedAt } = buildSignInMessage();

  const client = await createEVMClient({
    dapp: {
      name: 'LID v0.1 Protocol',
      url: window.location.origin,
    },
    api: {
      supportedNetworks: {
        '0x2105': BASE_PUBLIC_RPC_URL,
        '0x1': 'https://ethereum-rpc.publicnode.com',
      },
    },
    ui: {
      headless: true,
      preferExtension: true,
      showInstallModal: false,
    },
    mobile: {
      useDeeplink: true,
    },
    eventHandlers: {
      displayUri: (uri: string) => {
        onDisplayUri(uri);
      },
    },
    skipAutoAnnounce: true,
  });

  onStatus('Approve Connect & Sign in your MetaMask app…');
  const result = await client.connectAndSign({
    message,
    chainIds: ['0x2105'],
  });

  const address = result.accounts?.[0];
  if (!address) {
    throw new Error('MetaMask connection was cancelled.');
  }

  const provider = client.getProvider() as unknown as Eip1193Provider;
  const usdcBalanceFormatted = await fetchBaseUsdcBalance(provider, address).catch(() => '— USDC');
  activeProvider = provider;
  activeDisconnectFn = () => client.disconnect();
  cachedWallet = {
    address,
    chainIdHex: BASE_CHAIN_ID_HEX,
    usdcBalanceFormatted,
    walletName: 'MetaMask',
    signature: result.signature,
    signedAt: issuedAt,
  };
  return cachedWallet;
}

async function connectWalletConnect(
  projectId: string,
  onStatus: (msg: string) => void,
): Promise<ConnectedWallet> {
  const { EthereumProvider } = await import('@walletconnect/ethereum-provider');
  const provider = await EthereumProvider.init({
    projectId,
    chains: [BASE_CHAIN_ID_NUM],
    optionalChains: [1, BASE_CHAIN_ID_NUM],
    showQrModal: true,
    rpcMap: {
      [BASE_CHAIN_ID_NUM]: BASE_PUBLIC_RPC_URL,
    },
    metadata: {
      name: 'LID v0.1 Protocol',
      description: 'Agent-First Task, Verification & Base Mainnet USDC Escrow Protocol',
      url: window.location.origin,
      icons: [],
    },
  });

  onStatus('Scan QR code or approve in your mobile wallet…');
  await provider.enable();
  return connectAndSignWithProvider(provider as unknown as Eip1193Provider, 'WalletConnect', onStatus);
}

async function basePublicRpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(BASE_PUBLIC_RPC_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) {
    throw new Error(`Base RPC HTTP ${res.status}`);
  }
  const json = (await res.json()) as { result?: T; error?: { message?: string } };
  if (json.error) {
    throw new Error(json.error.message ?? 'Base RPC error');
  }
  return json.result as T;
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
            rpcUrls: [BASE_PUBLIC_RPC_URL],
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
  provider: Eip1193Provider | null,
  address: string,
): Promise<string> {
  const data = `0x70a08231${pad32(address.replace(/^0x/, ''))}`;
  let raw: string | null = null;
  try {
    raw = await basePublicRpc<string>('eth_call', [{ to: BASE_USDC_ADDRESS, data }, 'latest']);
  } catch {
    if (provider) {
      raw = (await provider.request({
        method: 'eth_call',
        params: [{ to: BASE_USDC_ADDRESS, data }, 'latest'],
      })) as string;
    }
  }
  const atomic = BigInt(raw && raw !== '0x' ? raw : '0x0');
  const whole = atomic / 1_000_000n;
  const cents = (atomic % 1_000_000n) / 10_000n;
  return `${whole.toLocaleString('en-US')}.${String(cents).padStart(2, '0')} USDC`;
}

/**
 * Connects an EIP-1193 wallet, switches to Base Mainnet (8453), and immediately
 * requests a gas-free personal_sign ownership signature (Hyperliquid-style Connect + Sign).
 */
export async function connectAndSignWithProvider(
  provider: Eip1193Provider,
  walletName: string,
  onStatus?: (msg: string) => void,
): Promise<ConnectedWallet> {
  onStatus?.(`Step 1/2: Approve connection in ${walletName}…`);
  const accounts = (await provider.request({ method: 'eth_requestAccounts' })) as string[];
  const address = accounts?.[0];
  if (!address) {
    throw new Error('Wallet connection cancelled.');
  }

  await ensureBaseMainnet(provider);

  onStatus?.(`Step 2/2: Tap "Sign" in ${walletName} to verify wallet ownership (free, no gas)…`);
  const { message, issuedAt } = buildSignInMessage(address);
  let signature = '';
  try {
    signature = (await provider.request({
      method: 'personal_sign',
      params: [utf8ToHex(message), address],
    })) as string;
  } catch (err) {
    const code = (err as { code?: number })?.code;
    if (code === 4001) {
      throw new Error('Signature request rejected in wallet.');
    }
    // Retry with plain UTF-8 message for wallets that don't decode hex personal_sign
    signature = (await provider.request({
      method: 'personal_sign',
      params: [message, address],
    })) as string;
  }

  if (!signature || typeof signature !== 'string') {
    throw new Error('Wallet did not return a valid ownership signature.');
  }

  const usdcBalanceFormatted = await fetchBaseUsdcBalance(provider, address).catch(() => '— USDC');
  activeProvider = provider;
  activeDisconnectFn = provider.disconnect ? () => provider.disconnect!() : null;
  cachedWallet = {
    address,
    chainIdHex: BASE_CHAIN_ID_HEX,
    usdcBalanceFormatted,
    walletName,
    signature,
    signedAt: issuedAt,
  };
  return cachedWallet;
}

export async function connectCoinbaseSmartWallet(
  onStatus?: (msg: string) => void,
): Promise<ConnectedWallet> {
  const provider = getCoinbaseSmartWalletProvider();
  return connectAndSignWithProvider(provider, 'Coinbase Wallet', onStatus);
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function isMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

/**
 * Hyperliquid-style sleek dark obsidian & mint-teal "Connect" modal:
 * - MetaMask uses @metamask/connect-evm connectAndSign (opens native MetaMask Connect + Sign prompt
 *   directly on mobile — NEVER opens MetaMask's in-app browser! — or shows a scannable QR code on desktop).
 * - Coinbase Wallet supports Passkey / Face ID Smart Wallet (zero extension) + Sign.
 * - WalletConnect supports 300+ mobile wallets via QR code + Sign.
 * - Every wallet completes a gas-free ownership signature (personal_sign) on connect.
 */
export function openWalletPickerModal(onChange?: () => void): Promise<ConnectedWallet | null> {
  return new Promise((resolve) => {
    document.querySelector('#lid-wallet-modal')?.remove();

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('eip6963:requestProvider'));
    }

    const existing = getConnectedWallet();
    const mobile = isMobileBrowser();
    const isIframe = (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

    const backdrop = document.createElement('div');
    backdrop.id = 'lid-wallet-modal';
    backdrop.className = 'hl-modal-backdrop';

    const close = (result: ConnectedWallet | null) => {
      backdrop.remove();
      resolve(result);
    };

    if (existing) {
      backdrop.innerHTML = `
        <div class="hl-modal-card" role="dialog" aria-modal="true" aria-labelledby="wallet-modal-title">
          <div class="hl-modal-head">
            <div>
              <h3 id="wallet-modal-title">Wallet Connected</h3>
              <p class="hl-modal-sub">${escapeHtml(existing.walletName)} &middot; Base Mainnet (8453) &middot; <span class="hl-mint-text">Verified Signature</span></p>
            </div>
            <button id="wallet-modal-close" class="hl-close-btn" type="button" aria-label="Close">&times;</button>
          </div>

          <div class="hl-connected-box">
            <div class="hl-kv">
              <span>Address</span>
              <strong class="mono">${escapeHtml(existing.address)}</strong>
            </div>
            <div class="hl-kv">
              <span>Base USDC</span>
              <strong class="mono hl-mint-text">${escapeHtml(existing.usdcBalanceFormatted)}</strong>
            </div>
            <div class="hl-kv">
              <span>Sign Proof</span>
              <span class="mono hl-dim">${escapeHtml(shortAddress(existing.signature))}</span>
            </div>
          </div>

          <div class="hl-btn-row">
            <button id="btn-copy-wallet-addr" class="hl-action-btn" type="button">Copy Address</button>
            <a class="hl-action-btn" href="${BASE_EXPLORER_URL}/address/${encodeURIComponent(existing.address)}" target="_blank" rel="noopener noreferrer">BaseScan &#8599;</a>
            <button id="btn-disconnect-wallet" class="hl-action-btn hl-danger-btn" type="button">Disconnect</button>
          </div>
        </div>
      `;

      document.body.appendChild(backdrop);

      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) close(existing);
      });
      backdrop.querySelector('#wallet-modal-close')?.addEventListener('click', () => close(existing));
      backdrop.querySelector('#btn-copy-wallet-addr')?.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(existing.address);
          const btn = backdrop.querySelector<HTMLButtonElement>('#btn-copy-wallet-addr');
          if (btn) btn.textContent = 'Copied!';
        } catch {
          // ignore
        }
      });
      backdrop.querySelector('#btn-disconnect-wallet')?.addEventListener('click', () => {
        disconnectBaseWallet();
        onChange?.();
        close(null);
      });
      return;
    }

    interface WalletRow {
      key: string;
      name: string;
      subtitle: string;
      iconUrl?: string;
      logoSvg?: string;
      pillText: string;
      pillKind: 'detected' | 'ready' | 'qr' | 'install';
      catalog?: CatalogWalletItem;
      detected?: DiscoveredWallet | null;
    }

    const rows: WalletRow[] = [];

    for (const extra of listExtraDetectedWallets()) {
      rows.push({
        key: `extra:${extra.id}`,
        name: extra.name,
        subtitle: 'Detected in browser · Connect & Sign',
        iconUrl: extra.icon,
        pillText: 'Installed',
        pillKind: 'detected',
        detected: extra,
      });
    }

    for (const item of WALLET_CATALOG) {
      const detected = findDetectedProviderForCatalogItem(item);
      let pillText = 'Extension';
      let pillKind: WalletRow['pillKind'] = 'install';

      if (detected) {
        pillText = 'Installed';
        pillKind = 'detected';
      } else if (item.mode === 'metamask') {
        pillText = mobile ? 'App · Sign' : 'QR · Sign';
        pillKind = 'ready';
      } else if (item.mode === 'coinbase') {
        pillText = 'Passkey';
        pillKind = 'ready';
      } else if (item.mode === 'walletconnect') {
        pillText = 'QR · 300+';
        pillKind = 'qr';
      }

      rows.push({
        key: `cat:${item.id}`,
        name: item.name,
        subtitle: item.subtitle,
        iconUrl: detected?.icon,
        logoSvg: item.logoSvg,
        pillText,
        pillKind,
        catalog: item,
        detected,
      });
    }

    // Hyperliquid order: Installed extensions first, then MetaMask, Coinbase, WalletConnect, then others
    const rank = { detected: 0, ready: 1, qr: 2, install: 3 };
    rows.sort((a, b) => rank[a.pillKind] - rank[b.pillKind]);

    backdrop.innerHTML = `
      <div class="hl-modal-card" role="dialog" aria-modal="true" aria-labelledby="wallet-modal-title">
        <div class="hl-modal-head">
          <div>
            <h3 id="wallet-modal-title">Connect</h3>
            <p class="hl-modal-sub">Connect your wallet &amp; sign a gas-free message to verify ownership on Base Mainnet.</p>
          </div>
          <button id="wallet-modal-close" class="hl-close-btn" type="button" aria-label="Close">&times;</button>
        </div>

        ${
          isIframe
            ? `<div class="hl-notice hl-notice-warn">
                 Open <strong>${escapeHtml(window.location.origin)}</strong> in a regular browser tab if popups or extensions are blocked in this preview frame.
               </div>`
            : ''
        }

        <div id="hl-status" class="hl-notice hl-notice-info" style="display:none;"></div>
        <div id="hl-error" class="hl-notice hl-notice-error" style="display:none;"></div>
        <div id="hl-panel" style="display:none;"></div>

        <div id="hl-wallet-list" class="hl-wallet-list">
          ${rows
            .map(
              (r, idx) => `
                <button class="hl-wallet-row" data-row-idx="${idx}" type="button">
                  <div class="hl-wallet-icon">
                    ${
                      r.iconUrl
                        ? `<img src="${escapeHtml(r.iconUrl)}" alt="" width="32" height="32" />`
                        : r.logoSvg ?? `<span class="hl-mono-icon">${escapeHtml(r.name.slice(0, 2).toUpperCase())}</span>`
                    }
                  </div>
                  <div class="hl-wallet-meta">
                    <div class="hl-wallet-name">${escapeHtml(r.name)}</div>
                    <div class="hl-wallet-desc">${escapeHtml(r.subtitle)}</div>
                  </div>
                  <span class="hl-pill hl-pill-${r.pillKind}">${escapeHtml(r.pillText)}</span>
                </button>
              `,
            )
            .join('')}
        </div>

        <div class="hl-modal-footer">
          Base Mainnet (Chain ID 8453) &middot; Gas-free Connect &amp; Sign &middot; Self-custodial
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);

    const statusBox = backdrop.querySelector<HTMLDivElement>('#hl-status')!;
    const errBox = backdrop.querySelector<HTMLDivElement>('#hl-error')!;
    const panelBox = backdrop.querySelector<HTMLDivElement>('#hl-panel')!;
    const listBox = backdrop.querySelector<HTMLDivElement>('#hl-wallet-list')!;

    const clearNotices = () => {
      statusBox.style.display = 'none';
      errBox.style.display = 'none';
    };

    const setStatus = (msg: string) => {
      errBox.style.display = 'none';
      statusBox.textContent = msg;
      statusBox.style.display = 'block';
    };

    const setError = (msg: string) => {
      statusBox.style.display = 'none';
      errBox.textContent = msg;
      errBox.style.display = 'block';
    };

    const setBusy = (busy: boolean) => {
      backdrop.querySelectorAll<HTMLButtonElement>('.hl-wallet-row').forEach((b) => {
        b.disabled = busy;
      });
    };

    const showBackToList = () => {
      panelBox.style.display = 'none';
      listBox.style.display = 'flex';
      setBusy(false);
    };

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close(null);
    });
    backdrop.querySelector('#wallet-modal-close')?.addEventListener('click', () => close(null));

    const renderMetaMaskQrOrDeepLink = async (uri: string) => {
      listBox.style.display = 'none';
      panelBox.style.display = 'block';
      let qrDataUrl = '';
      try {
        qrDataUrl = await QRCode.toDataURL(uri, {
          width: 220,
          margin: 2,
          color: { dark: '#0b1418', light: '#ffffff' },
        });
      } catch {
        // ignore QR generation errors
      }

      panelBox.innerHTML = `
        <div class="hl-qr-card">
          <div class="hl-qr-title">Approve Connect &amp; Sign in MetaMask</div>
          <p class="hl-qr-sub">
            ${
              mobile
                ? 'Tap the button below to open MetaMask straight to the <strong>Connect &amp; Sign</strong> prompt (not the browser), then return here.'
                : 'Scan this QR code with the <strong>MetaMask mobile app</strong> to open the native Connect &amp; Sign prompt.'
            }
          </p>
          ${
            !mobile && qrDataUrl
              ? `<div class="hl-qr-wrap"><img src="${qrDataUrl}" alt="MetaMask Connect QR Code" width="220" height="220" /></div>`
              : ''
          }
          <div class="hl-btn-row" style="justify-content:center;">
            ${
              mobile
                ? `<a class="hl-primary-btn" href="${escapeHtml(uri)}">Open MetaMask to Sign &#8599;</a>`
                : ''
            }
            <button id="btn-hl-back" class="hl-action-btn" type="button">Back to Wallets</button>
          </div>
        </div>
      `;

      panelBox.querySelector('#btn-hl-back')?.addEventListener('click', () => {
        clearNotices();
        showBackToList();
      });
    };

    const showWalletConnectSetupPanel = () => {
      listBox.style.display = 'none';
      panelBox.style.display = 'block';
      panelBox.innerHTML = `
        <div class="hl-qr-card" style="text-align:left;">
          <div class="hl-qr-title">WalletConnect QR (300+ Wallets)</div>
          <p class="hl-qr-sub">
            Paste a free Reown / WalletConnect Project ID from
            <a class="hl-link" href="https://cloud.reown.com" target="_blank" rel="noopener noreferrer">cloud.reown.com</a>
            (or set <code>LID_WALLETCONNECT_PROJECT_ID</code> on Render) to show a live QR code for Trust, Rainbow, Phantom, Ledger, OKX &amp; more:
          </p>
          <div class="hl-input-row">
            <input id="wc-project-id-input" class="hl-input mono" type="text" placeholder="Paste Reown Project ID…" />
            <button id="btn-wc-start" class="hl-primary-btn" type="button">Open QR</button>
          </div>
          <div class="hl-btn-row" style="margin-top:12px;">
            <button id="btn-hl-back" class="hl-action-btn" type="button">Back to Wallets</button>
          </div>
        </div>
      `;

      panelBox.querySelector('#btn-hl-back')?.addEventListener('click', () => {
        clearNotices();
        showBackToList();
      });

      panelBox.querySelector('#btn-wc-start')?.addEventListener('click', async () => {
        const input = panelBox.querySelector<HTMLInputElement>('#wc-project-id-input');
        const pid = input?.value.trim() ?? '';
        if (pid.length < 16) {
          setError('Please enter a valid Reown / WalletConnect Project ID (at least 16 characters).');
          return;
        }
        try {
          localStorage.setItem(WC_PROJECT_ID_STORAGE_KEY, pid);
        } catch {
          // ignore
        }
        setBusy(true);
        try {
          const wallet = await connectWalletConnect(pid, setStatus);
          onChange?.();
          close(wallet);
        } catch (err) {
          setBusy(false);
          setError((err as Error).message || 'WalletConnect connection cancelled or failed.');
        }
      });
    };

    const showInstallPanel = (item: CatalogWalletItem) => {
      listBox.style.display = 'none';
      panelBox.style.display = 'block';
      panelBox.innerHTML = `
        <div class="hl-qr-card" style="text-align:left;">
          <div class="hl-qr-title">${escapeHtml(item.name)} is not detected in this browser</div>
          <p class="hl-qr-sub">
            Install the ${escapeHtml(item.name)} browser extension, OR go back and pick <strong>MetaMask</strong> (native mobile Connect &amp; Sign), <strong>Coinbase Wallet</strong> (Passkey), or <strong>WalletConnect QR</strong>.
          </p>
          <div class="hl-btn-row" style="margin-top:12px;">
            <a class="hl-primary-btn" href="${escapeHtml(item.installUrl)}" target="_blank" rel="noopener noreferrer">Install ${escapeHtml(item.name)} &#8599;</a>
            <button id="btn-hl-back" class="hl-action-btn" type="button">Back to Wallets</button>
          </div>
        </div>
      `;
      panelBox.querySelector('#btn-hl-back')?.addEventListener('click', () => {
        clearNotices();
        showBackToList();
      });
    };

    backdrop.querySelectorAll<HTMLButtonElement>('[data-row-idx]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const row = rows[Number(btn.dataset.rowIdx)];
        if (!row) return;
        clearNotices();

        // 1. Detected browser extension -> Connect + Sign directly!
        if (row.detected) {
          setBusy(true);
          try {
            const wallet = await connectAndSignWithProvider(row.detected.provider, row.name, setStatus);
            onChange?.();
            close(wallet);
          } catch (err) {
            setBusy(false);
            setError((err as Error).message || `Could not connect ${row.name}.`);
          }
          return;
        }

        // 2. MetaMask (no extension) -> Official @metamask/connect-evm connectAndSign (NO in-app browser redirect!)
        if (row.catalog?.mode === 'metamask') {
          setBusy(true);
          try {
            const wallet = await connectMetaMaskSdk(
              (uri) => {
                void renderMetaMaskQrOrDeepLink(uri);
              },
              setStatus,
            );
            onChange?.();
            close(wallet);
          } catch (err) {
            showBackToList();
            setError((err as Error).message || 'MetaMask Connect & Sign was cancelled or timed out.');
          }
          return;
        }

        // 3. Coinbase Wallet (Smart Wallet Passkey / Face ID + Sign)
        if (row.catalog?.mode === 'coinbase') {
          setBusy(true);
          try {
            const wallet = await connectCoinbaseSmartWallet(setStatus);
            onChange?.();
            close(wallet);
          } catch (err) {
            setBusy(false);
            const msg = (err as Error).message || 'Could not connect Coinbase Wallet.';
            setError(`${msg} (Ensure popups are allowed for this site.)`);
          }
          return;
        }

        // 4. WalletConnect QR (300+ wallets + Sign)
        if (row.catalog?.mode === 'walletconnect') {
          setStatus('Checking WalletConnect configuration…');
          const projectId = await resolveWalletConnectProjectId();
          if (!projectId) {
            clearNotices();
            showWalletConnectSetupPanel();
            return;
          }
          setBusy(true);
          try {
            const wallet = await connectWalletConnect(projectId, setStatus);
            onChange?.();
            close(wallet);
          } catch (err) {
            setBusy(false);
            setError((err as Error).message || 'WalletConnect connection cancelled or failed.');
          }
          return;
        }

        // 5. Other uninstalled extension -> show install / alternatives panel
        if (row.catalog) {
          showInstallPanel(row.catalog);
        }
      });
    });
  });
}

export async function connectBaseWallet(): Promise<ConnectedWallet> {
  const wallet = await openWalletPickerModal();
  if (!wallet) {
    throw new Error('Wallet connection cancelled.');
  }
  return wallet;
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

  let wallet = cachedWallet;
  if (!wallet || !activeProvider) {
    wallet = await connectBaseWallet();
  }
  const provider = activeProvider;
  if (!provider) {
    throw new Error('No active wallet connected. Please connect a Base wallet and try again.');
  }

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

  for (let i = 0; i < 30; i += 1) {
    let receipt: { status?: string } | null = null;
    try {
      receipt = await basePublicRpc<{ status?: string } | null>('eth_getTransactionReceipt', [
        txHash,
      ]);
    } catch {
      receipt = (await provider
        .request({
          method: 'eth_getTransactionReceipt',
          params: [txHash],
        })
        .catch(() => null)) as { status?: string } | null;
    }

    if (receipt) {
      if (receipt.status !== '0x1') {
        throw new Error(`Transaction reverted on Base Mainnet (${txHash})`);
      }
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
