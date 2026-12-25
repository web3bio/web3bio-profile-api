import {
  createPublicClient,
  decodeEventLog,
  http,
  parseAbiItem,
  recoverMessageAddress,
  type Hex,
} from "viem";
import { base, baseSepolia } from "viem/chains";
import { BillingServiceError } from "./service";

const TRANSFER_EVENT = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 value)",
);
const RPC_TIMEOUT_MS = 8_000;

export type UsdcTransferVerification =
  | {
      status: "confirmed";
      logIndex: number;
      amountRaw: string;
      blockNumber: string;
      confirmations: number;
    }
  | {
      status: "confirming";
      confirmations: number;
      required: number;
    }
  | {
      status: "invalid";
      reason: string;
    };

export interface VerifyUsdcTransferInput {
  txHash: Hex;
  expectedFrom: `0x${string}`;
  expectedTo: `0x${string}`;
  usdcAddress: `0x${string}`;
  minAmountRaw: bigint;
  chainId: number;
  rpcUrl: string;
  minConfirmations: number;
}

function createBillingPublicClient(chainId: number, rpcUrl: string) {
  return createPublicClient({
    chain: chainId === base.id ? base : baseSepolia,
    transport: http(rpcUrl, {
      timeout: RPC_TIMEOUT_MS,
      retryCount: 0,
    }),
  });
}

export async function verifyWalletSignature(params: {
  address: `0x${string}`;
  message: string;
  signature: Hex;
  chainId: number;
  rpcUrl: string;
}): Promise<boolean> {
  // Fast zero-RPC path for standard EOA wallets.
  try {
    const recovered = await recoverMessageAddress({
      message: params.message,
      signature: params.signature,
    });
    if (recovered.toLowerCase() === params.address.toLowerCase()) {
      return true;
    }
  } catch {
    // Fall through to ERC-1271 smart wallet verification.
  }

  try {
    const client = createBillingPublicClient(params.chainId, params.rpcUrl);
    return await client.verifyMessage({
      address: params.address,
      message: params.message,
      signature: params.signature,
    });
  } catch {
    return false;
  }
}

export async function verifyUsdcTransferOnchain(
  input: VerifyUsdcTransferInput,
): Promise<UsdcTransferVerification> {
  const client = createBillingPublicClient(input.chainId, input.rpcUrl);

  let receipt;
  let latestBlock;
  try {
    receipt = await client.getTransactionReceipt({ hash: input.txHash });
    if (receipt.status !== "success") {
      return {
        status: "invalid",
        reason: "Transaction failed or reverted onchain.",
      };
    }
    latestBlock = await client.getBlockNumber();
  } catch (error) {
    if (
      error instanceof Error &&
      (error.name === "TransactionReceiptNotFoundError" ||
        error.name === "TransactionNotFoundError")
    ) {
      return {
        status: "confirming",
        confirmations: 0,
        required: input.minConfirmations,
      };
    }
    throw new BillingServiceError(
      503,
      "RPC_UNAVAILABLE",
      "Unable to reach the RPC node to verify this transaction. Retrying shortly.",
    );
  }

  const confirmations =
    latestBlock >= receipt.blockNumber
      ? Number(latestBlock - receipt.blockNumber) + 1
      : 0;

  if (confirmations < input.minConfirmations) {
    return {
      status: "confirming",
      confirmations,
      required: input.minConfirmations,
    };
  }

  const expectedToken = input.usdcAddress.toLowerCase();
  const expectedFrom = input.expectedFrom.toLowerCase();
  const expectedTo = input.expectedTo.toLowerCase();

  let matchedWrongSender = false;
  let matchedUnderpaid = false;

  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== expectedToken) continue;
    try {
      const decoded = decodeEventLog({
        abi: [TRANSFER_EVENT],
        data: log.data,
        topics: log.topics,
      });
      if (decoded.eventName !== "Transfer") continue;
      const from = decoded.args.from.toLowerCase();
      const to = decoded.args.to.toLowerCase();
      const value = decoded.args.value;

      if (to !== expectedTo) continue;
      if (from !== expectedFrom) {
        matchedWrongSender = true;
        continue;
      }
      if (value < input.minAmountRaw) {
        matchedUnderpaid = true;
        continue;
      }
      return {
        status: "confirmed",
        logIndex: Number(log.logIndex),
        amountRaw: value.toString(),
        blockNumber: receipt.blockNumber.toString(),
        confirmations,
      };
    } catch {
      continue;
    }
  }

  if (matchedUnderpaid) {
    return {
      status: "invalid",
      reason: "USDC transfer amount is lower than the selected plan price.",
    };
  }
  if (matchedWrongSender) {
    return {
      status: "invalid",
      reason:
        "USDC transfer sender does not match your signed-in wallet address.",
    };
  }
  return {
    status: "invalid",
    reason: `No matching ${input.chainId === base.id ? "Base" : "Base Sepolia"} USDC transfer to the treasury address was found in this transaction.`,
  };
}
