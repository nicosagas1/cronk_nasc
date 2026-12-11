use cardano/address.{Address, from_script, from_verification_key}
use cardano/transaction.{OutputReference}

/// 28-byte verification-key hashes used by the escrow tests.
pub const depositor_hash =
  #"11111111111111111111111111111111111111111111111111111111"

pub const beneficiary_hash =
  #"22222222222222222222222222222222222222222222222222222222"

pub const stranger_hash =
  #"33333333333333333333333333333333333333333333333333333333"

/// 28-byte script hash standing in for the escrow validator address in tests.
pub const script_hash =
  #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

pub fn depositor_address() -> Address {
  from_verification_key(depositor_hash)
}

pub fn beneficiary_address() -> Address {
  from_verification_key(beneficiary_hash)
}

pub fn stranger_address() -> Address {
  from_verification_key(stranger_hash)
}

pub fn script_address() -> Address {
  from_script(script_hash)
}

pub fn mock_output_reference(index: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
    output_index: index,
  }
}
