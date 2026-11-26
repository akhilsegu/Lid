import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import solc from 'solc';

const __dirname = dirname(fileURLToPath(import.meta.url));
const contractPath = resolve(__dirname, '../contracts/LidEscrow.sol');
const outPath = resolve(__dirname, '../artifacts/LidEscrow.json');

const source = readFileSync(contractPath, 'utf8');

const input = {
  language: 'Solidity',
  sources: {
    'LidEscrow.sol': { content: source },
  },
  settings: {
    optimizer: { enabled: true, runs: 200 },
    outputSelection: {
      '*': {
        '*': ['abi', 'evm.bytecode.object'],
      },
    },
  },
};

const output = JSON.parse(solc.compile(JSON.stringify(input))) as {
  errors?: Array<{ severity: string; formattedMessage: string }>;
  contracts?: {
    'LidEscrow.sol'?: {
      LidEscrow?: {
        abi: unknown[];
        evm: { bytecode: { object: string } };
      };
    };
  };
};

const errors = (output.errors ?? []).filter((e) => e.severity === 'error');
if (errors.length > 0) {
  for (const e of errors) console.error(e.formattedMessage);
  process.exit(1);
}

const compiled = output.contracts?.['LidEscrow.sol']?.LidEscrow;
if (!compiled || !compiled.evm.bytecode.object) {
  throw new Error('Failed to produce LidEscrow bytecode');
}

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(
  outPath,
  JSON.stringify(
    {
      contractName: 'LidEscrow',
      compilerVersion: solc.version(),
      baseMainnetChainId: 8453,
      baseMainnetUsdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      abi: compiled.abi,
      bytecode: `0x${compiled.evm.bytecode.object}`,
    },
    null,
    2,
  ),
);

console.log(`Compiled LidEscrow.sol -> ${outPath} (${compiled.evm.bytecode.object.length / 2} bytes)`);
