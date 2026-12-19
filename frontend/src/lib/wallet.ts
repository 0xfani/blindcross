// #9 Wallet connect — injected EIP-1193 provider (MetaMask & friends).
// Reown/WalletConnect is DEFERRED: it requires a projectId (i.e. an account
// on walletconnect.com) — that is Fani's call ("jangan bikin akun sendiri").
// Injected wallets need no account at all, so they are the Stage 3a path.
import { ethers } from "ethers";
import { CHAIN_ID, RPC } from "./chain";

export interface WalletState {
  address: string;
  chainId: number;
  provider: ethers.BrowserProvider;
  signer: ethers.Signer;
}

interface Eip1193 {
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>;
  on?(event: string, handler: (...args: any[]) => void): void;
  removeListener?(event: string, handler: (...args: any[]) => void): void;
}

export function injected(): Eip1193 | null {
  const eth = (window as unknown as { ethereum?: Eip1193 }).ethereum;
  return eth ?? null;
}

export const CHAIN_ID_HEX = "0x" + CHAIN_ID.toString(16);

export async function connectWallet(): Promise<WalletState> {
  const eth = injected();
  if (!eth) {
    throw new Error("No injected wallet detected. Install MetaMask, or use Demo mode below.");
  }
  // Best-effort: land on BSC testnet. Wallet may prompt to add the chain.
  try {
    await eth.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: CHAIN_ID_HEX }],
    });
  } catch (e) {
    const code = (e as { code?: number })?.code;
    if (code === 4902) {
      await eth.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: CHAIN_ID_HEX,
            chainName: "BNB Smart Chain Testnet",
            nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 },
            rpcUrls: [RPC],
            blockExplorerUrls: ["https://testnet.bscscan.com"],
          },
        ],
      });
    }
    // Other errors (user rejected, etc.): proceed — getNetwork below reports.
  }
  const accounts = (await eth.request({ method: "eth_requestAccounts" })) as string[];
  if (!accounts || accounts.length === 0) throw new Error("Wallet returned no accounts.");
  const provider = new ethers.BrowserProvider(eth as unknown as ethers.Eip1193Provider);
  const net = await provider.getNetwork();
  const signer = await provider.getSigner(); // throws if no provider attached — correct here
  return { address: accounts[0], chainId: Number(net.chainId), provider, signer };
}

// Subscribe to account/chain changes; returns an unsubscribe function.
export function subscribeWallet(
  onAccounts: (accounts: string[]) => void,
  onChain: (chainId: number) => void,
): () => void {
  const eth = injected();
  if (!eth?.on) return () => {};
  const accH = (a: unknown) => onAccounts(Array.isArray(a) ? (a as string[]) : []);
  const chainH = (hex: unknown) => onChain(parseInt(String(hex), 16));
  eth.on("accountsChanged", accH);
  eth.on("chainChanged", chainH);
  return () => {
    eth.removeListener?.("accountsChanged", accH);
    eth.removeListener?.("chainChanged", chainH);
  };
}