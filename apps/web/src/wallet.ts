import { createCoinbaseWalletSDK } from '@coinbase/wallet-sdk';

export const BASE_CHAIN_ID_NUM = 8453;
export const BASE_CHAIN_ID_HEX = '0x2105'; // 8453 (Base Mainnet)
export const BASE_USDC_ADDRESS = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
export const BASE_EXPLORER_URL = 'https://basescan.org';
export const BASE_PUBLIC_RPC_URL = 'https://mainnet.base.org';

export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  disconnect?(): Promise<void>;
  isMetaMask?: boolean;
  isCoinbaseWallet?: boolean;
  isRabby?: boolean;
  isBraveWallet?: boolean;
  isPhantom?: boolean;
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

let cachedWallet: ConnectedWallet | null = null;
let activeProvider: Eip1193Provider | null = null;
let coinbaseProviderInstance: Eip1193Provider | null = null;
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

function inferLegacyWalletName(p: Eip1193Provider): string {
  if (p.isRabby) return 'Rabby Wallet';
  if (p.isCoinbaseWallet) return 'Coinbase Wallet';
  if (p.isPhantom) return 'Phantom';
  if (p.isBraveWallet) return 'Brave Wallet';
  if (p.isMetaMask) return 'MetaMask';
  return 'Browser Web3 Wallet';
}

export function listDetectedBrowserWallets(): DiscoveredWallet[] {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('eip6963:requestProvider'));
  }

  const wallets = Array.from(eip6963Wallets.values());
  if (wallets.length > 0) {
    return wallets;
  }

  if (typeof window !== 'undefined' && window.ethereum) {
    const multi = Array.isArray(window.ethereum.providers) && window.ethereum.providers.length > 0
      ? window.ethereum.providers
      : [window.ethereum];
    return multi.map((provider, idx) => ({
      id: `injected-${idx}`,
      name: inferLegacyWalletName(provider),
      provider,
    }));
  }

  return [];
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
  // balanceOf(address) selector = 0x70a08231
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
  return connectWithProvider(provider, 'Coinbase Smart Wallet');
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Opens a clean, plain-English wallet connection modal supporting:
 * 1. Coinbase Smart Wallet (Passkey / Face ID — works on any browser or phone with NO extension)
 * 2. Any detected EIP-6963 / injected browser wallet (MetaMask, Rabby, Phantom, Coinbase, Brave)
 * 3. Mobile app deep links (MetaMask / Coinbase Wallet)
 * Or if already connected, displays account details, balance, Copy, BaseScan, and Disconnect.
 */
export function openWalletPickerModal(onChange?: () => void): Promise<ConnectedWallet | null> {
  return new Promise((resolve, reject) => {
    // Remove any existing modal
    document.querySelector('#lid-wallet-modal')?.remove();

    const existing = getConnectedWallet();
    const detected = listDetectedBrowserWallets();
    const hostPath = `${window.location.host}${window.location.pathname}${window.location.hash}`;
    const currentUrl = window.location.href;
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
              <h3 id="wallet-modal-title">Connected Base Wallet</h3>
              <p class="modal-sub">${escapeHtml(existing.walletName)} &middot; Base Mainnet (Chain ID 8453)</p>
            </div>
            <button id="wallet-modal-close" class="btn btn-sm" type="button" aria-label="Close">Close</button>
          </div>

          <div class="wallet-connected-box">
            <div class="kv-row">
              <span class="kv-key">Wallet Address</span>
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
          // ignore clipboard errors
        }
      });
      backdrop.querySelector('#btn-disconnect-wallet')?.addEventListener('click', () => {
        disconnectBaseWallet();
        onChange?.();
        close(null);
      });
      return;
    }

    backdrop.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="wallet-modal-title">
        <div class="modal-head">
          <div>
            <h3 id="wallet-modal-title">Connect Base Mainnet Wallet</h3>
            <p class="modal-sub">Send &amp; receive real USDC on Base (Chain ID 8453). No extension required with Smart Wallet.</p>
          </div>
          <button id="wallet-modal-close" class="btn btn-sm" type="button" aria-label="Close">Close</button>
        </div>

        ${
          isIframe
            ? `<div class="alert alert-warn" style="margin-bottom:12px;">
                 <strong>Tip:</strong> Embedded previews can block wallet extensions or popups. If connection doesn't open, open <strong>${escapeHtml(window.location.origin)}</strong> directly in a regular browser tab.
               </div>`
            : ''
        }

        <div id="wallet-modal-error" class="alert alert-error" style="display:none;margin-bottom:12px;"></div>

        <div class="wallet-option-list">
          <button id="btn-wallet-smart" class="wallet-option wallet-option-featured" type="button">
            <div class="wallet-option-icon wallet-icon-base">CB</div>
            <div class="wallet-option-body">
              <div class="wallet-option-name">
                Coinbase Smart Wallet
                <span class="badge badge-completed">No Extension Needed</span>
              </div>
              <div class="wallet-option-desc">Sign in or create a Base wallet in 1 tap with Face ID, Touch ID, or Passkey — works on Chrome, Safari &amp; mobile.</div>
            </div>
          </button>

          ${
            detected.length > 0
              ? `
                <div class="wallet-section-label">Detected in Your Browser</div>
                ${detected
                  .map(
                    (w, idx) => `
                      <button class="wallet-option" data-wallet-idx="${idx}" type="button">
                        ${
                          w.icon
                            ? `<img class="wallet-option-icon" src="${escapeHtml(w.icon)}" alt="" />`
                            : `<div class="wallet-option-icon">W3</div>`
                        }
                        <div class="wallet-option-body">
                          <div class="wallet-option-name">${escapeHtml(w.name)}</div>
                          <div class="wallet-option-desc">Installed browser extension</div>
                        </div>
                      </button>
                    `,
                  )
                  .join('')}
              `
              : `
                <div class="wallet-section-label">No browser extension detected?</div>
                <p class="wallet-helper-note">
                  Use <strong>Coinbase Smart Wallet</strong> above right now with zero downloads, or open this page inside your mobile wallet app:
                </p>
                <div class="btn-row">
                  <a class="btn btn-sm" href="https://metamask.app.link/dapp/${encodeURIComponent(hostPath)}" target="_blank" rel="noopener noreferrer">Open in MetaMask App &#8599;</a>
                  <a class="btn btn-sm" href="https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(currentUrl)}" target="_blank" rel="noopener noreferrer">Open in Coinbase App &#8599;</a>
                </div>
              `
          }
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);

    const errBox = backdrop.querySelector<HTMLDivElement>('#wallet-modal-error')!;
    const setModalError = (msg: string) => {
      errBox.textContent = msg;
      errBox.style.display = 'block';
    };

    const setBusy = (busy: boolean) => {
      backdrop.querySelectorAll<HTMLButtonElement>('.wallet-option').forEach((b) => {
        b.disabled = busy;
      });
    };

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close(null);
    });
    backdrop.querySelector('#wallet-modal-close')?.addEventListener('click', () => close(null));

    backdrop.querySelector('#btn-wallet-smart')?.addEventListener('click', async () => {
      setBusy(true);
      errBox.style.display = 'none';
      try {
        const wallet = await connectCoinbaseSmartWallet();
        onChange?.();
        close(wallet);
      } catch (err) {
        setBusy(false);
        setModalError((err as Error).message || 'Could not connect Coinbase Smart Wallet.');
      }
    });

    backdrop.querySelectorAll<HTMLButtonElement>('[data-wallet-idx]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const idx = Number(btn.dataset.walletIdx);
        const chosen = detected[idx];
        if (!chosen) return;
        setBusy(true);
        errBox.style.display = 'none';
        try {
          const wallet = await connectWithProvider(chosen.provider, chosen.name);
          onChange?.();
          close(wallet);
        } catch (err) {
          setBusy(false);
          setModalError((err as Error).message || `Could not connect ${chosen.name}.`);
        }
      });
    });

    // Ensure promise never leaks unhandled rejections
    void reject;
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

  // Wait up to 45s for Base Mainnet receipt (~2s typical block time) using public Base RPC first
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
