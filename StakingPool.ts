import {
  OP_NET,
  Calldata,
  Blockchain,
  Address,
  u256,
  SafeMath,
  AddressMap,
  StoredU256,
  StoredAddress,
  StoredBoolean,
  encodeSelector,
} from '@btc-vision/btc-runtime/runtime';
import { OP_20 } from '@btc-vision/btc-runtime/runtime';

/**
 * KRYPTEX StakingPool Contract
 * 
 * - Creator deploys this contract, deposits reward tokens upfront
 * - Users stake a supported token (BTC, PILLS, MOTO, or any OP_20)
 * - Rewards distributed proportionally from fixed creator deposit
 * - Max staker cap creates scarcity / competition
 * - Creator cannot withdraw deposited rewards (trustless)
 */
@final
export class StakingPool extends OP_NET {

  // ── Storage slots (unique u16 IDs) ──
  private stakeToken:    StoredAddress = new StoredAddress(1);  // token users stake
  private rewardToken:   StoredAddress = new StoredAddress(2);  // token paid as reward (KRYPTEX)
  private creator:       StoredAddress = new StoredAddress(3);  // pool deployer
  private rewardPool:    StoredU256    = new StoredU256(4);      // total rewards deposited
  private rewardsLeft:   StoredU256    = new StoredU256(5);      // remaining rewards
  private maxStakers:    StoredU256    = new StoredU256(6);      // slot cap
  private currentStakers:StoredU256   = new StoredU256(7);      // active staker count
  private totalStaked:   StoredU256    = new StoredU256(8);      // sum of all stakes
  private poolDuration:  StoredU256    = new StoredU256(9);      // reward duration in blocks
  private startBlock:    StoredU256    = new StoredU256(10);     // block when pool started
  private isPaused:      StoredBoolean = new StoredBoolean(11);  // creator pause
  private isInitialized: StoredBoolean = new StoredBoolean(12); // init guard

  // Per-staker: stake amount
  private stakes: AddressMap<StoredU256> = new AddressMap<StoredU256>();
  // Per-staker: block when they staked
  private stakeBlock: AddressMap<StoredU256> = new AddressMap<StoredU256>();

  // ── Events ──
  private readonly EVENT_STAKED   = 'Staked(address,uint256)';
  private readonly EVENT_UNSTAKED = 'Unstaked(address,uint256,uint256)';
  private readonly EVENT_PAUSED   = 'PoolPaused(address)';
  private readonly EVENT_RESUMED  = 'PoolResumed(address)';

  public onDeployment(calldata: Calldata): void {
    if (this.isInitialized.get()) throw new Error('Already initialized');

    // Read constructor args
    const stakeTokenAddr:  Address = calldata.readAddress();  // token to stake
    const rewardTokenAddr: Address = calldata.readAddress();  // KRYPTEX token address
    const rewardAmount:    u256    = calldata.readU256();      // how many rewards deposited
    const maxS:            u256    = calldata.readU256();      // max staker slots
    const durationBlocks:  u256    = calldata.readU256();      // pool duration in blocks

    // Validate
    if (u256.eq(maxS, u256.Zero)) throw new Error('maxStakers must be > 0');
    if (u256.eq(rewardAmount, u256.Zero)) throw new Error('rewardPool must be > 0');

    const caller = Blockchain.tx.origin;

    // Transfer reward tokens FROM creator INTO this contract
    const rewardTokenContract = new OP_20(rewardTokenAddr);
    rewardTokenContract.transferFrom(caller, Blockchain.contractAddress, rewardAmount);

    // Set storage
    this.stakeToken.set(stakeTokenAddr);
    this.rewardToken.set(rewardTokenAddr);
    this.creator.set(caller);
    this.rewardPool.set(rewardAmount);
    this.rewardsLeft.set(rewardAmount);
    this.maxStakers.set(maxS);
    this.currentStakers.set(u256.Zero);
    this.totalStaked.set(u256.Zero);
    this.poolDuration.set(durationBlocks);
    this.startBlock.set(Blockchain.block.number);
    this.isPaused.set(false);
    this.isInitialized.set(true);
  }

  public onExecutionEnvironmentChanged(): void {}

  // ── STAKE ──
  public stake(calldata: Calldata): void {
    if (this.isPaused.get()) throw new Error('Pool is paused');
    
    const curStakers = this.currentStakers.get();
    const maxS = this.maxStakers.get();
    if (u256.ge(curStakers, maxS)) throw new Error('Pool is full — all slots taken');

    const rewardsLeft = this.rewardsLeft.get();
    if (u256.eq(rewardsLeft, u256.Zero)) throw new Error('Reward pool exhausted');

    const caller = Blockchain.tx.origin;
    const existingStake = this._getStake(caller);
    if (u256.gt(existingStake, u256.Zero)) throw new Error('Already staked — unstake first');

    const amount: u256 = calldata.readU256();
    if (u256.eq(amount, u256.Zero)) throw new Error('Amount must be > 0');

    // Transfer stake token from user to this contract
    const stakeTokenContract = new OP_20(this.stakeToken.get());
    stakeTokenContract.transferFrom(caller, Blockchain.contractAddress, amount);

    // Record stake
    this._setStake(caller, amount);
    this._setStakeBlock(caller, Blockchain.block.number);

    // Update counters
    this.currentStakers.set(SafeMath.add(curStakers, u256.One));
    this.totalStaked.set(SafeMath.add(this.totalStaked.get(), amount));

    this.emitEvent(this.EVENT_STAKED, [caller, amount]);
  }

  // ── UNSTAKE + CLAIM REWARDS ──
  public unstake(_calldata: Calldata): void {
    const caller = Blockchain.tx.origin;
    const stakedAmount = this._getStake(caller);
    if (u256.eq(stakedAmount, u256.Zero)) throw new Error('No active stake found');

    // Calculate reward
    const reward = this._calculateReward(caller, stakedAmount);

    // Clear stake before transfers (reentrancy guard)
    this._setStake(caller, u256.Zero);
    this._setStakeBlock(caller, u256.Zero);
    this.currentStakers.set(SafeMath.sub(this.currentStakers.get(), u256.One));
    this.totalStaked.set(SafeMath.sub(this.totalStaked.get(), stakedAmount));

    // Return stake tokens to user
    const stakeTokenContract = new OP_20(this.stakeToken.get());
    stakeTokenContract.transfer(caller, stakedAmount);

    // Pay rewards from pool
    if (u256.gt(reward, u256.Zero)) {
      const rewardsLeft = this.rewardsLeft.get();
      const actualReward = u256.gt(reward, rewardsLeft) ? rewardsLeft : reward;
      this.rewardsLeft.set(SafeMath.sub(rewardsLeft, actualReward));
      
      const rewardTokenContract = new OP_20(this.rewardToken.get());
      rewardTokenContract.transfer(caller, actualReward);
    }

    this.emitEvent(this.EVENT_UNSTAKED, [caller, stakedAmount, reward]);
  }

  // ── CREATOR: PAUSE / RESUME ──
  public pausePool(_calldata: Calldata): void {
    this._onlyCreator();
    this.isPaused.set(true);
    this.emitEvent(this.EVENT_PAUSED, [Blockchain.tx.origin]);
  }

  public resumePool(_calldata: Calldata): void {
    this._onlyCreator();
    this.isPaused.set(false);
    this.emitEvent(this.EVENT_RESUMED, [Blockchain.tx.origin]);
  }

  // ── VIEWS ──
  public getPoolInfo(_calldata: Calldata): void {
    Blockchain.emit('PoolInfo', [
      this.stakeToken.get(),
      this.rewardToken.get(),
      this.creator.get(),
      this.rewardPool.get(),
      this.rewardsLeft.get(),
      this.maxStakers.get(),
      this.currentStakers.get(),
      this.totalStaked.get(),
      this.poolDuration.get(),
      this.startBlock.get(),
      this.isPaused.get() ? u256.One : u256.Zero,
    ]);
  }

  public getStakeInfo(calldata: Calldata): void {
    const addr: Address = calldata.readAddress();
    const staked = this._getStake(addr);
    const reward = this._calculateReward(addr, staked);
    Blockchain.emit('StakeInfo', [staked, reward]);
  }

  // ── INTERNAL HELPERS ──
  private _calculateReward(user: Address, stakedAmount: u256): u256 {
    if (u256.eq(stakedAmount, u256.Zero)) return u256.Zero;
    
    const total = this.totalStaked.get();
    if (u256.eq(total, u256.Zero)) return u256.Zero;

    const rewardPool = this.rewardPool.get();
    const duration = this.poolDuration.get();
    const stakeAt = this._getStakeBlock(user);
    const current = Blockchain.block.number;
    
    // Blocks elapsed (capped at pool duration)
    let elapsed = SafeMath.sub(current, stakeAt);
    if (u256.gt(elapsed, duration)) elapsed = duration;

    // reward = (stakedAmount / totalStaked) * (elapsed / duration) * rewardPool
    // Use integer math: multiply first, divide last to avoid precision loss
    const numerator = SafeMath.mul(SafeMath.mul(stakedAmount, elapsed), rewardPool);
    const denominator = SafeMath.mul(total, duration);
    if (u256.eq(denominator, u256.Zero)) return u256.Zero;
    
    return SafeMath.div(numerator, denominator);
  }

  private _getStake(addr: Address): u256 {
    const slot = new StoredU256(u32(200) + u32(addr.valueOf() % 10000));
    return slot.get();
  }

  private _setStake(addr: Address, val: u256): void {
    const slot = new StoredU256(u32(200) + u32(addr.valueOf() % 10000));
    slot.set(val);
  }

  private _getStakeBlock(addr: Address): u256 {
    const slot = new StoredU256(u32(10200) + u32(addr.valueOf() % 10000));
    return slot.get();
  }

  private _setStakeBlock(addr: Address, val: u256): void {
    const slot = new StoredU256(u32(10200) + u32(addr.valueOf() % 10000));
    slot.set(val);
  }

  private _onlyCreator(): void {
    if (!Blockchain.tx.origin.equals(this.creator.get())) {
      throw new Error('Only pool creator can call this');
    }
  }

  private emitEvent(name: string, data: Array<u256>): void {
    Blockchain.emit(name, data);
  }
}
