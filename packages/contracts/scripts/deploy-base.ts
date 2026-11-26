import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, http, type Hex } from 'viem';
import { base } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const artifactPath = resolve(__dirname, '../artifacts/LidEscrow.json');
const BASE_MAINNET_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as const;

async function main() {
  const privateKey = process.env.PRIVATE_KEY as Hex | undefined;
  if (!privateKey || !/^0x[a-fA-F0-9]{64}$/.test(privateKey)) {
    console.error('Missing PRIVATE_KEY=0x... env var (Base Mainnet deployer wallet with ~$0.05 ETH for gas).');
    process.exit(1);
  }

  const rpcUrl = process.env.LID_BASE_RPC_URL ?? 'https://mainnet.base.org';
  const artifact = JSON.parse(readFileSync(artifactPath, 'utf8')) as {
    abi: readonly unknown[];
    bytecode: Hex;
  };

  const account = privateKeyToAccount(privateKey);
  const publicClient = createPublicClient({ chain: base, transport: http(rpcUrl) });
  const walletClient = createWalletClient({ account, chain: base, transport: http(rpcUrl) });

  console.log(`Deploying LidEscrow to Base Mainnet (Chain ID 8453) from ${account.address}...`);
  console.log(`Using official Base Mainnet USDC: ${BASE_MAINNET_USDC}`);

  const hash = await walletClient.deployContract({
    abi: artifact.abi,
    bytecode: artifact.bytecode,
    args: [BASE_MAINNET_USDC],
  });

  console.log(`Broadcast tx: https://basescan.org/tx/${hash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  console.log(`\nLidEscrow deployed at: ${receipt.contractAddress}`);
  console.log(`BaseScan: https://basescan.org/address/${receipt.contractAddress}`);
  console.log(`\nSet this env var on Render to enable Smart-Contract Locked Escrow mode:`);
  console.log(`  LID_BASE_ESCROW_CONTRACT=${receipt.contractAddress}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
