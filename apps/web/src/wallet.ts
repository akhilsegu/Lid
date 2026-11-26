import './polyfills.js';
import { createCoinbaseWalletSDK } from '@coinbase/wallet-sdk';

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
}

interface CatalogWalletItem {
  id: string;
  name: string;
  subtitle: string;
  badgeColor: string;
  monogram: string;
  rdnsMatches: string[];
  installUrl: string;
  mobileDeepLink?: (url: string, hostPath: string) => string;
  mode: 'injected' | 'coinbase' | 'walletconnect';
  matchLegacy?: () => Eip1193Provider | null;
}

let cachedWallet: ConnectedWallet | null = null;
let activeProvider: Eip1193Provider | null = null;
let coinbaseProviderInstance: Eip1193Provider | null = null;
let cachedServerWcProjectId: string | null | undefined = undefined;
const eip6963Wallets = new Map<string, DiscoveredWallet>();

// Start EIP-6963 multi-wallet discovery immediately in browser environments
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
  cachedWallet = null;
  activeProvider = null;
  if (provider?.disconnect) {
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

const WALLET_CATALOG: CatalogWalletItem[] = [
  {
    id: 'metamask',
    name: 'MetaMask',
    subtitle: 'Browser extension & mobile app',
    badgeColor: '#f6851b',
    monogram: 'MM',
    rdnsMatches: ['io.metamask', 'io.metamask.flask', 'io.metamask.mmi'],
    installUrl: 'https://metamask.io/download/',
    mobileDeepLink: (_url, hostPath) => `https://metamask.app.link/dapp/${encodeURIComponent(hostPath)}`,
    mode: 'injected',
    matchLegacy: () =>
      getInjectedProviders().find(
        (p) => p.isMetaMask && !p.isRabby && !p.isBraveWallet && !p.isPhantom && !p.isOkxWallet,
      ) ?? null,
  },
  {
    id: 'coinbase',
    name: 'Coinbase Wallet',
    subtitle: 'Smart Wallet (Passkey / Face ID) · Extension · App',
    badgeColor: '#0052ff',
    monogram: 'CB',
    rdnsMatches: ['com.coinbase.wallet'],
    installUrl: 'https://www.coinbase.com/wallet/downloads',
    mobileDeepLink: (url) => `https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(url)}`,
    mode: 'coinbase',
    matchLegacy: () =>
      window.coinbaseWalletExtension ??
      getInjectedProviders().find((p) => Boolean(p.isCoinbaseWallet)) ??
      null,
  },
  {
    id: 'walletconnect',
    name: 'WalletConnect',
    subtitle: 'Scan QR code with 300+ mobile wallets',
    badgeColor: '#3b99fc',
    monogram: 'WC',
    rdnsMatches: [],
    installUrl: 'https://walletconnect.network/',
    mode: 'walletconnect',
  },
  {
    id: 'phantom',
    name: 'Phantom',
    subtitle: 'Multi-chain browser & mobile wallet',
    badgeColor: '#ab9ff2',
    monogram: 'PH',
    rdnsMatches: ['app.phantom'],
    installUrl: 'https://phantom.app/download',
    mobileDeepLink: (url) => `https://phantom.app/ul/browse/${encodeURIComponent(url)}`,
    mode: 'injected',
    matchLegacy: () =>
      window.phantom?.ethereum ??
      getInjectedProviders().find((p) => Boolean(p.isPhantom)) ??
      null,
  },
  {
    id: 'rabby',
    name: 'Rabby Wallet',
    subtitle: 'Security-focused EVM browser wallet',
    badgeColor: '#7084ff',
    monogram: 'RB',
    rdnsMatches: ['io.rabby'],
    installUrl: 'https://rabby.io/',
    mode: 'injected',
    matchLegacy: () => getInjectedProviders().find((p) => Boolean(p.isRabby)) ?? null,
  },
  {
    id: 'trust',
    name: 'Trust Wallet',
    subtitle: 'Mobile & browser crypto wallet',
    badgeColor: '#0500ff',
    monogram: 'TW',
    rdnsMatches: ['com.trustwallet.app'],
    installUrl: 'https://trustwallet.com/download',
    mobileDeepLink: (url) =>
      `https://link.trustwallet.com/open_url?coin_id=8453&url=${encodeURIComponent(url)}`,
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
    badgeColor: '#174299',
    monogram: 'RN',
    rdnsMatches: ['me.rainbow'],
    installUrl: 'https://rainbow.me/download',
    mode: 'injected',
    matchLegacy: () => getInjectedProviders().find((p) => Boolean(p.isRainbow)) ?? null,
  },
  {
    id: 'okx',
    name: 'OKX Wallet',
    subtitle: 'Web3 multi-chain wallet',
    badgeColor: '#111111',
    monogram: 'OK',
    rdnsMatches: ['com.okex.wallet'],
    installUrl: 'https://www.okx.com/web3',
    mobileDeepLink: (url) =>
      `okx://wallet/dapp/url?dappUrl=${encodeURIComponent(url)}`,
    mode: 'injected',
    matchLegacy: () =>
      window.okxwallet ??
      getInjectedProviders().find((p) => Boolean(p.isOkxWallet)) ??
      null,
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
  // If a generic window.ethereum exists and didn't match any catalog item or EIP-6963 wallet
  if (extras.length === 0 && claimedIds.size === 0 && typeof window !== 'undefined' && window.ethereum) {
    extras.push({
      id: 'browser-wallet',
      name: window.ethereum.isBraveWallet ? 'Brave Wallet' : 'Browser Wallet',
      provider: window.ethereum,
    });
  }
  return extras;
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

async function connectWalletConnect(projectId: string): Promise<ConnectedWallet> {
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
      name: 'LID v0.1 — Safe AI + Human Escrow',
      description: 'Agent-First Task, Verification & Base Mainnet USDC Escrow Protocol',
      url: window.location.origin,
      icons: [],
    },
  });

  await provider.enable();
  return connectWithProvider(provider as unknown as Eip1193Provider, 'WalletConnect');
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

export async function connectWithProvider(
  provider: Eip1193Provider,
  walletName: string,
): Promise<ConnectedWallet> {
  const accounts = (await provider.request({ method: 'eth_requestAccounts' })) as string[];
  const address = accounts?.[0];
  if (!address) {
    throw new Error('Wallet connection cancelled.');
  }
  await ensureBaseMainnet(provider);
  const usdcBalanceFormatted = await fetchBaseUsdcBalance(provider, address).catch(() => '— USDC');
  activeProvider = provider;
  cachedWallet = {
    address,
    chainIdHex: BASE_CHAIN_ID_HEX,
    usdcBalanceFormatted,
    walletName,
  };
  return cachedWallet;
}

export async function connectCoinbaseSmartWallet(): Promise<ConnectedWallet> {
  const provider = getCoinbaseSmartWalletProvider();
  return connectWithProvider(provider, 'Coinbase Wallet');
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
 * Hyperliquid-style multi-wallet selector modal:
 * - Lists MetaMask, Coinbase Wallet (Smart Wallet Passkey + Extension), WalletConnect (QR 300+ wallets),
 *   Phantom, Rabby, Trust Wallet, Rainbow, OKX Wallet, plus any other EIP-6963 browser wallet.
 * - Detected browser extensions float to the top with a green "Detected" pill.
 * - Uninstalled wallets offer 1-click Mobile App deep link or Download link right inside the modal.
 */
export function openWalletPickerModal(onChange?: () => void): Promise<ConnectedWallet | null> {
  return new Promise((resolve) => {
    document.querySelector('#lid-wallet-modal')?.remove();

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('eip6963:requestProvider'));
    }

    const existing = getConnectedWallet();
    const hostPath = `${window.location.host}${window.location.pathname}${window.location.hash}`;
    const currentUrl = window.location.href;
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
    backdrop.className = 'modal-backdrop';

    const close = (result: ConnectedWallet | null) => {
      backdrop.remove();
      resolve(result);
    };

    if (existing) {
      backdrop.innerHTML = `
        <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="wallet-modal-title">
          <div class="modal-head">
            <div>
              <h3 id="wallet-modal-title">Connected Wallet</h3>
              <p class="modal-sub">${escapeHtml(existing.walletName)} &middot; Base Mainnet (Chain ID 8453)</p>
            </div>
            <button id="wallet-modal-close" class="btn btn-sm" type="button" aria-label="Close">Close</button>
          </div>

          <div class="wallet-connected-box">
            <div class="kv-row">
              <span class="kv-key">Address</span>
              <span class="kv-val mono">${escapeHtml(existing.address)}</span>
            </div>
            <div class="kv-row">
              <span class="kv-key">Base USDC Balance</span>
              <span class="kv-val mono"><strong>${escapeHtml(existing.usdcBalanceFormatted)}</strong></span>
            </div>
          </div>

          <div class="btn-row" style="margin-top:16px;">
            <button id="btn-copy-wallet-addr" class="btn btn-sm" type="button">Copy Address</button>
            <a class="btn btn-sm" href="${BASE_EXPLORER_URL}/address/${encodeURIComponent(existing.address)}" target="_blank" rel="noopener noreferrer">View on BaseScan &#8599;</a>
            <button id="btn-disconnect-wallet" class="btn btn-sm btn-danger" type="button" style="margin-left:auto;">Disconnect</button>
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

    // Build sorted Hyperliquid-style wallet rows
    interface WalletRow {
      key: string;
      name: string;
      subtitle: string;
      iconUrl?: string;
      badgeColor: string;
      monogram: string;
      pillText: string;
      pillKind: 'detected' | 'ready' | 'qr' | 'install';
      catalog?: CatalogWalletItem;
      detected?: DiscoveredWallet | null;
    }

    const rows: WalletRow[] = [];

    // Extra EIP-6963 wallets not in static catalog (e.g. Brave, Zerion, Uniswap Wallet)
    for (const extra of listExtraDetectedWallets()) {
      rows.push({
        key: `extra:${extra.id}`,
        name: extra.name,
        subtitle: 'Detected in your browser',
        iconUrl: extra.icon,
        badgeColor: '#17191e',
        monogram: extra.name.slice(0, 2).toUpperCase(),
        pillText: 'Detected',
        pillKind: 'detected',
        detected: extra,
      });
    }

    for (const item of WALLET_CATALOG) {
      const detected = findDetectedProviderForCatalogItem(item);
      let pillText = 'Get / Mobile';
      let pillKind: WalletRow['pillKind'] = 'install';

      if (detected) {
        pillText = 'Detected';
        pillKind = 'detected';
      } else if (item.mode === 'coinbase') {
        pillText = 'Passkey Ready';
        pillKind = 'ready';
      } else if (item.mode === 'walletconnect') {
        pillText = 'QR · 300+ Apps';
        pillKind = 'qr';
      } else if (mobile && item.mobileDeepLink) {
        pillText = 'Open App';
        pillKind = 'ready';
      }

      rows.push({
        key: `cat:${item.id}`,
        name: item.name,
        subtitle: item.subtitle,
        iconUrl: detected?.icon,
        badgeColor: item.badgeColor,
        monogram: item.monogram,
        pillText,
        pillKind,
        catalog: item,
        detected,
      });
    }

    // Sort: Detected first, then Passkey Ready / QR, then Get/Install
    const rank = { detected: 0, ready: 1, qr: 2, install: 3 };
    rows.sort((a, b) => rank[a.pillKind] - rank[b.pillKind]);

    backdrop.innerHTML = `
      <div class="modal-card modal-wallet-picker" role="dialog" aria-modal="true" aria-labelledby="wallet-modal-title">
        <div class="modal-head">
          <div>
            <h3 id="wallet-modal-title">Connect a Wallet</h3>
            <p class="modal-sub">Choose your wallet to send &amp; receive real USDC on Base Mainnet (Chain 8453).</p>
          </div>
          <button id="wallet-modal-close" class="btn btn-sm" type="button" aria-label="Close">Close</button>
        </div>

        ${
          isIframe
            ? `<div class="alert alert-warn" style="margin-bottom:12px;">
                 <strong>Preview frame notice:</strong> Wallet extensions &amp; popups can be blocked inside embedded previews. For best results, open <strong>${escapeHtml(window.location.origin)}</strong> in a regular browser tab.
               </div>`
            : ''
        }

        <div id="wallet-modal-status" class="alert alert-info" style="display:none;margin-bottom:12px;"></div>
        <div id="wallet-modal-error" class="alert alert-error" style="display:none;margin-bottom:12px;"></div>
        <div id="wallet-modal-panel" style="display:none;margin-bottom:12px;"></div>

        <div class="wallet-grid">
          ${rows
            .map(
              (r, idx) => `
                <button class="wallet-row-btn" data-row-idx="${idx}" type="button">
                  ${
                    r.iconUrl
                      ? `<img class="wallet-option-icon" src="${escapeHtml(r.iconUrl)}" alt="" />`
                      : `<div class="wallet-option-icon" style="background:${escapeHtml(r.badgeColor)};">${escapeHtml(r.monogram)}</div>`
                  }
                  <div class="wallet-option-body">
                    <div class="wallet-option-name">${escapeHtml(r.name)}</div>
                    <div class="wallet-option-desc">${escapeHtml(r.subtitle)}</div>
                  </div>
                  <span class="wallet-pill wallet-pill-${r.pillKind}">${escapeHtml(r.pillText)}</span>
                </button>
              `,
            )
            .join('')}
        </div>

        <p class="wallet-footer-note">
          Non-custodial: LID never holds your private keys. Every real USDC payout is signed directly by your wallet.
        </p>
      </div>
    `;

    document.body.appendChild(backdrop);

    const statusBox = backdrop.querySelector<HTMLDivElement>('#wallet-modal-status')!;
    const errBox = backdrop.querySelector<HTMLDivElement>('#wallet-modal-error')!;
    const panelBox = backdrop.querySelector<HTMLDivElement>('#wallet-modal-panel')!;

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
      backdrop.querySelectorAll<HTMLButtonElement>('.wallet-row-btn').forEach((b) => {
        b.disabled = busy;
      });
    };

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close(null);
    });
    backdrop.querySelector('#wallet-modal-close')?.addEventListener('click', () => close(null));

    const showWalletConnectSetupPanel = () => {
      panelBox.style.display = 'block';
      panelBox.innerHTML = `
        <div class="wallet-subpanel">
          <div class="wallet-subpanel-title">Connect via WalletConnect QR (300+ Mobile Wallets)</div>
          <p class="wallet-helper-note">
            To show a live WalletConnect QR code, paste a free Project ID from
            <a href="https://cloud.reown.com" target="_blank" rel="noopener noreferrer">cloud.reown.com</a>
            (or set <code>LID_WALLETCONNECT_PROJECT_ID</code> on Render):
          </p>
          <div class="inline-form-row">
            <input id="wc-project-id-input" class="mono" type="text" placeholder="Paste Reown / WalletConnect Project ID" />
            <button id="btn-wc-start" class="btn btn-sm btn-primary" type="button">Show QR</button>
          </div>
          <div class="wallet-section-label" style="margin-top:10px;">Or open directly in a mobile wallet app</div>
          <div class="btn-row" style="margin-top:6px;">
            <a class="btn btn-sm" href="https://metamask.app.link/dapp/${encodeURIComponent(hostPath)}" target="_blank" rel="noopener noreferrer">MetaMask App &#8599;</a>
            <a class="btn btn-sm" href="https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(currentUrl)}" target="_blank" rel="noopener noreferrer">Coinbase App &#8599;</a>
            <a class="btn btn-sm" href="https://link.trustwallet.com/open_url?coin_id=8453&url=${encodeURIComponent(currentUrl)}" target="_blank" rel="noopener noreferrer">Trust App &#8599;</a>
          </div>
        </div>
      `;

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
          // ignore storage errors
        }
        setBusy(true);
        setStatus('Opening WalletConnect QR modal…');
        try {
          const wallet = await connectWalletConnect(pid);
          onChange?.();
          close(wallet);
        } catch (err) {
          setBusy(false);
          setError((err as Error).message || 'WalletConnect connection cancelled or failed.');
        }
      });
    };

    const showInstallOrMobilePanel = (item: CatalogWalletItem) => {
      const deepLink = item.mobileDeepLink?.(currentUrl, hostPath);
      panelBox.style.display = 'block';
      panelBox.innerHTML = `
        <div class="wallet-subpanel">
          <div class="wallet-subpanel-title">${escapeHtml(item.name)} isn't installed in this browser</div>
          <p class="wallet-helper-note">
            Install the ${escapeHtml(item.name)} browser extension, open this site inside the ${escapeHtml(item.name)} mobile app, or use <strong>Coinbase Wallet (Passkey)</strong> with no extension needed.
          </p>
          <div class="btn-row" style="margin-top:8px;">
            <a class="btn btn-sm btn-primary" href="${escapeHtml(item.installUrl)}" target="_blank" rel="noopener noreferrer">Install ${escapeHtml(item.name)} &#8599;</a>
            ${
              deepLink
                ? `<a class="btn btn-sm" href="${escapeHtml(deepLink)}" target="_blank" rel="noopener noreferrer">Open ${escapeHtml(item.name)} Mobile &#8599;</a>`
                : ''
            }
          </div>
        </div>
      `;
    };

    backdrop.querySelectorAll<HTMLButtonElement>('[data-row-idx]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const row = rows[Number(btn.dataset.rowIdx)];
        if (!row) return;
        clearNotices();
        panelBox.style.display = 'none';

        // 1. If a browser provider was detected for this wallet, connect directly!
        if (row.detected) {
          setBusy(true);
          setStatus(`Connecting to ${row.name}… Approve the prompt in your wallet.`);
          try {
            const wallet = await connectWithProvider(row.detected.provider, row.name);
            onChange?.();
            close(wallet);
          } catch (err) {
            setBusy(false);
            setError((err as Error).message || `Could not connect ${row.name}.`);
          }
          return;
        }

        // 2. Coinbase Smart Wallet (Passkey / Face ID — works with ZERO browser extension!)
        if (row.catalog?.mode === 'coinbase') {
          setBusy(true);
          setStatus('Opening Coinbase Smart Wallet… Complete Face ID / Passkey or sign in.');
          try {
            const wallet = await connectCoinbaseSmartWallet();
            onChange?.();
            close(wallet);
          } catch (err) {
            setBusy(false);
            const msg = (err as Error).message || 'Could not open Coinbase Smart Wallet.';
            setError(
              `${msg} (Make sure popups are allowed for this site, or open ${window.location.origin} in a regular browser tab.)`,
            );
          }
          return;
        }

        // 3. WalletConnect QR (300+ Mobile Wallets)
        if (row.catalog?.mode === 'walletconnect') {
          setStatus('Checking WalletConnect configuration…');
          const projectId = await resolveWalletConnectProjectId();
          if (!projectId) {
            clearNotices();
            showWalletConnectSetupPanel();
            return;
          }
          setBusy(true);
          setStatus('Opening WalletConnect QR code… Scan with your mobile wallet app.');
          try {
            const wallet = await connectWalletConnect(projectId);
            onChange?.();
            close(wallet);
          } catch (err) {
            setBusy(false);
            setError((err as Error).message || 'WalletConnect connection cancelled or failed.');
          }
          return;
        }

        // 4. Uninstalled browser wallet -> on mobile deep-link directly, on desktop show install/mobile options
        if (row.catalog) {
          if (mobile && row.catalog.mobileDeepLink) {
            window.location.href = row.catalog.mobileDeepLink(currentUrl, hostPath);
            return;
          }
          showInstallOrMobilePanel(row.catalog);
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
