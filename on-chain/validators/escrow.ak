use cardano/transaction.{OutputReference, Transaction}
use cronk/rules.{EscrowAction, EscrowDatum, validate}

/// Escrow spending validator.
///
/// The datum fixes the depositor, the beneficiary, the lovelace amount, the
/// POSIX-millisecond deadline and the payment rule. `Approval` pays the
/// beneficiary when the depositor signs. `Code` pays the beneficiary when the
/// redeemer reveals the blake2b-256 preimage. Refund pays the depositor at or
/// after the deadline and still needs the depositor credential from
/// `contracts_library/authorization`.
validator escrow {
  spend(
    datum: Option<EscrowDatum>,
    redeemer: EscrowAction,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    validate(datum, redeemer, own_ref, tx)
  }

  else(_) {
    fail
  }
}
