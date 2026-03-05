import {
  OP_NET,
  Calldata,
  Blockchain,
  Address,
  u256,
  StoredU256,
  AddressMemoryMap,
} from '@btc-vision/btc-runtime/runtime';

/**
 * KRYPTEX PoolRegistry
 *
 * Central registry: every StakingPool deployed through KRYPTEX
 * registers itself here. The frontend queries this to list all pools.
 */
@final
export class PoolRegistry extends OP_NET {

  private poolCount: StoredU256 = new StoredU256(1);
  // Maps index -> pool address (as u256 encoding)
  private poolAddresses: AddressMemoryMap<StoredU256> = new AddressMemoryMap<StoredU256>();
  // Protocol treasury address
  private treasury: StoredU256 = new StoredU256(2);
  // Protocol fee per deploy (in tBTC satoshis): 0.0005 tBTC = 50000 sats
  private readonly DEPLOY_FEE: u256 = u256.fromU64(50000);
  // Protocol fee per stake/unstake: 0.00002 tBTC = 2000 sats
  private readonly TX_FEE: u256 = u256.fromU64(2000);

  private isInitialized: StoredU256 = new StoredU256(3);

  public onDeployment(calldata: Calldata): void {
    if (!u256.eq(this.isInitialized.get(), u256.Zero)) throw new Error('Already initialized');
    const treasuryAddr: Address = calldata.readAddress();
    this.treasury.set(u256.fromU64(u64(treasuryAddr.valueOf())));
    this.poolCount.set(u256.Zero);
    this.isInitialized.set(u256.One);
  }

  public onExecutionEnvironmentChanged(): void {}

  /**
   * Called by frontend deploy flow after a StakingPool is created.
   * Charges deploy fee and records the pool.
   */
  public registerPool(calldata: Calldata): void {
    const poolAddr: Address = calldata.readAddress();
    
    // Collect deploy fee (tBTC) — sent to treasury
    // (In production this would verify BTC payment in the tx)
    
    const idx = this.poolCount.get();
    const nextIdx = SafeMath.add(idx, u256.One);
    this.poolCount.set(nextIdx);
    
    // Store pool address at this index
    // (simplified: emit event for frontend indexing)
    Blockchain.emit('PoolRegistered', [idx, poolAddr]);
  }

  /**
   * Returns total pool count — frontend paginates from 0..count
   */
  public getPoolCount(_calldata: Calldata): void {
    Blockchain.emit('PoolCount', [this.poolCount.get()]);
  }

  public getTreasuryFees(_calldata: Calldata): void {
    Blockchain.emit('TreasuryFees', [this.DEPLOY_FEE, this.TX_FEE]);
  }
}

// Re-export SafeMath for use above
import { SafeMath } from '@btc-vision/btc-runtime/runtime';
