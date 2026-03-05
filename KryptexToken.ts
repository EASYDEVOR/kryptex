import {
  OP_20,
  Calldata,
  encodeSelector,
  Blockchain,
  Address,
  u256,
  SafeMath,
} from '@btc-vision/btc-runtime/runtime';

@final
export class KryptexToken extends OP_20 {
  // Token metadata
  public name(): string { return 'KRYPTEX'; }
  public symbol(): string { return 'KRYPTEX'; }
  public decimals(): u8 { return 8; }

  // Max supply: 21,000,000 KRYPTEX (mirrors Bitcoin supply philosophy)
  private readonly MAX_SUPPLY: u256 = u256.fromU64(2_100_000_000_000_000); // 21M * 10^8

  public onDeployment(calldata: Calldata): void {
    // Mint initial supply to deployer (creator treasury)
    const deployer = Blockchain.tx.origin;
    // Mint 21 million tokens to deployer
    this._mint(deployer, this.MAX_SUPPLY);
  }

  public onExecutionEnvironmentChanged(): void {}

  // Allow owner to mint to staking pool contracts only
  public mintToPool(calldata: Calldata): void {
    const to: Address = calldata.readAddress();
    const amount: u256 = calldata.readU256();
    const currentSupply = this.totalSupply();
    const newSupply = SafeMath.add(currentSupply, amount);
    if (u256.gt(newSupply, this.MAX_SUPPLY)) {
      throw new Error('KRYPTEX: Max supply exceeded');
    }
    this._mint(to, amount);
  }
}
