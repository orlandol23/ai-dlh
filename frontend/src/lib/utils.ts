import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * Utility function to merge Tailwind CSS classes
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Format wallet address to short version
 * @example formatAddress("0x1234...5678") => "0x1234...5678"
 */
export function formatAddress(address: string): string {
  if (!address) return '';
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

/**
 * Format timestamp to readable date
 */
export function formatDate(timestamp: number): string {
  return new Date(timestamp * 1000).toLocaleDateString('pt-BR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Get Etherscan URL for transaction
 */
export function getEtherscanUrl(txHash: string, network: string = 'sepolia'): string {
  const baseUrl = network === 'mainnet'
    ? 'https://etherscan.io'
    : `https://${network}.etherscan.io`;
  return `${baseUrl}/tx/${txHash}`;
}

/**
 * The contract the on-chain queue writes to — deployed with verified
 * source on Sepolia and cited in the README as the live receipt
 * artefact. A direct /cert/:hash link needs a live transaction hash
 * the repository does not pin, so the public screens link the contract.
 */
export const ETHERSCAN_CONTRACT_URL =
  'https://sepolia.etherscan.io/address/0x3C399AdD53c70DC828db096d6b953757494427CE';

/**
 * Copy text to clipboard
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    console.error('Failed to copy:', error);
    return false;
  }
}
