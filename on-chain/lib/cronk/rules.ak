use aiken/builtin
use aiken/collection/list
use aiken/interval.{Interval}
use aiken/primitive/bytearray
use cardano/address.{Address, Credential}
use aiken/crypto.{VerificationKeyHash, blake2b_256}
use cardano/assets.{
  Assets, from_asset, from_lovelace, is_zero, lovelace_of, merge, without_lovelace,
  zero,
}
use cardano/transaction.{
  DatumHash, InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
  placeholder,
}
use contracts_library/authorization.{is_authorized}
use helpers.{
  beneficiary_address, depositor_address, depositor_hash, mock_output_reference,
  script_address, stranger_address, stranger_hash,
}

/// Cap for the agreement text and for a collection code, in bytes.
pub const max_condition_bytes = 128

/// Floor for a collection-code preimage. Sixteen bytes is the length of a
/// 128-bit random value. It does not prove the bytes were random: a short
/// password still fails, and a long guessable one can still pass this check.
pub const min_code_bytes = 16

/// How this payment can be collected before the deadline.
pub type PaymentRule {
  /// The payer signs the release. `detail` is the agreement, 1–128 bytes.
  Approval { detail: ByteArray }
  /// `code_hash` is blake2b-256 of the collection code. The redeemer reveals it.
  Code { code_hash: ByteArray }
}

/// Parameters of one payment. They live in the inline datum of the locked
/// UTxO. Spending the UTxO consumes it, so these fields cannot be rewritten.
pub type EscrowDatum {
  depositor: Address,
  beneficiary: Address,
  /// Lovelace locked in this UTxO. Must match the output value exactly.
  amount: Int,
  /// POSIX time in milliseconds. Collection is valid only while the whole
  /// validity range is strictly before this instant. Refund is valid only
  /// when the whole range is at or after this instant.
  deadline: Int,
  rule: PaymentRule,
}

pub type EscrowAction {
  /// Payer-approved release. Requires `Approval` and the depositor credential.
  Release
  /// Collect a `Code` payment by revealing the preimage of `code_hash`.
  Claim { preimage: ByteArray }
  Refund
}

/// Agreement text or collection code: non-empty and at most `max_condition_bytes`.
pub fn condition_is_valid(condition: ByteArray) -> Bool {
  let size = bytearray.length(condition)
  size > 0 && size <= max_condition_bytes
}

/// Spend predicate. `True` means the transaction may consume the escrow.
pub fn validate(
  datum: Option<EscrowDatum>,
  redeemer: EscrowAction,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  expect Some(agreement) = datum
  expect Some(own_input) =
    list.find(tx.inputs, fn(input) { input.output_reference == own_ref })
  let script_address = own_input.output.address
  and {
    inline_matches(own_input, agreement),
    lovelace_matches(own_input.output.value, agreement.amount),
    exactly_one_input_at(tx.inputs, script_address),
    no_output_at(tx.outputs, script_address),
    !interval.is_empty(tx.validity_range),
    signer_ok(redeemer, agreement, tx),
    action_allows(redeemer, agreement, own_input.output.value, tx),
  }
}

/// A collection code authorises `Claim` by itself. Release and refund still
/// need the depositor credential from Contracts Library.
fn signer_ok(action: EscrowAction, agreement: EscrowDatum, tx: Transaction) -> Bool {
  when action is {
    Claim { .. } -> True
    _ ->
      is_authorized(
        payment_of(agreement.depositor),
        tx.extra_signatories,
        tx.withdrawals,
      )
  }
}

fn payment_of(address: Address) -> Credential {
  address.payment_credential
}

fn inline_matches(input: Input, agreement: EscrowDatum) -> Bool {
  when input.output.datum is {
    InlineDatum(data) -> {
      expect decoded: EscrowDatum = data
      decoded == agreement
    }
    _ -> False
  }
}

fn lovelace_matches(value: Assets, amount: Int) -> Bool {
  amount > 0 && lovelace_of(value) == amount && is_zero(without_lovelace(value))
}

fn exactly_one_input_at(inputs: List<Input>, address: Address) -> Bool {
  list.length(
    list.filter(inputs, fn(input) { input.output.address == address }),
  ) == 1
}

fn no_output_at(outputs: List<Output>, address: Address) -> Bool {
  list.any(outputs, fn(output) { output.address == address }) == False
}

/// Lovelace paid to `payee` must cover the locked amount.
///
/// Equality is too strict: a refund pays the depositor, and that same address
/// also receives the caller's change, so the total is larger than the escrow.
/// `>=` is safe together with the single-script-input rule. Lovelace is
/// fungible and the ledger balances the transaction, so an output of at least
/// the locked amount to the authorised address is the escrow leaving to them.
/// Any surplus is the caller's own input. No output may be recreated at the
/// script address, so the datum cannot be rewritten on the way out.
fn paid_at_least(outputs: List<Output>, payee: Address, expected: Assets) -> Bool {
  let paid =
    list.foldl(
      list.filter(outputs, fn(output) { output.address == payee }),
      zero,
      fn(output, total) { merge(total, output.value) },
    )
  lovelace_of(paid) >= lovelace_of(expected)
}

fn before_deadline(tx: Transaction, deadline: Int) -> Bool {
  interval.is_entirely_before(tx.validity_range, deadline)
}

fn code_preimage_ok(preimage: ByteArray) -> Bool {
  let size = bytearray.length(preimage)
  size >= min_code_bytes && size <= max_condition_bytes
}

fn code_matches(preimage: ByteArray, code_hash: ByteArray) -> Bool {
  code_preimage_ok(preimage) && bytearray.length(code_hash) == 32 && blake2b_256(preimage) == code_hash
}

fn action_allows(
  action: EscrowAction,
  agreement: EscrowDatum,
  locked: Assets,
  tx: Transaction,
) -> Bool {
  when action is {
    Release ->
      when agreement.rule is {
        Approval { detail } ->
          condition_is_valid(detail) && before_deadline(tx, agreement.deadline) && paid_at_least(
            tx.outputs,
            agreement.beneficiary,
            locked,
          )
        Code { .. } -> False
      }
    Claim { preimage } ->
      when agreement.rule is {
        Code { code_hash } ->
          code_matches(preimage, code_hash) && before_deadline(tx, agreement.deadline) && paid_at_least(
            tx.outputs,
            agreement.beneficiary,
            locked,
          )
        Approval { .. } -> False
      }
    Refund ->
      interval.is_entirely_after(tx.validity_range, agreement.deadline - 1) && paid_at_least(
        tx.outputs,
        agreement.depositor,
        locked,
      )
  }
}

// --- Test fixtures -----------------------------------------------------------

const amount = 5_000_000

const deadline = 1_700_000_000_000

const condition = #"6163756572646f"

fn agreement() -> EscrowDatum {
  EscrowDatum {
    depositor: depositor_address(),
    beneficiary: beneficiary_address(),
    amount,
    deadline,
    rule: Approval { detail: condition },
  }
}

fn locked_output(datum: EscrowDatum, value: Assets) -> Output {
  Output {
    address: script_address(),
    value,
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

fn payment(address: Address, value: Assets) -> Output {
  Output { address, value, datum: NoDatum, reference_script: None }
}

fn escrow_input(reference: OutputReference, output: Output) -> Input {
  Input { output_reference: reference, output }
}

fn transaction(
  range: Interval,
  signers: List<VerificationKeyHash>,
  inputs: List<Input>,
  outputs: List<Output>,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs,
    outputs,
    validity_range: range,
    extra_signatories: signers,
  }
}

fn happy(action: EscrowAction, range: Interval) -> Bool {
  let reference = mock_output_reference(0)
  let datum = agreement()
  let value = from_lovelace(amount)
  let payee =
    when action is {
      Release -> datum.beneficiary
      Claim { .. } -> datum.beneficiary
      Refund -> datum.depositor
    }
  validate(
    Some(datum),
    action,
    reference,
    transaction(
      range,
      [depositor_hash],
      [escrow_input(reference, locked_output(datum, value))],
      [payment(payee, value)],
    ),
  )
}

test condition_bounds() {
  condition_is_valid(condition) && !condition_is_valid(#"") && !condition_is_valid(
    bytearray.replicate(max_condition_bytes + 1, 97),
  )
}

test code_length_floor() {
  code_preimage_ok(bytearray.replicate(min_code_bytes, 97)) && code_preimage_ok(
    bytearray.replicate(max_condition_bytes, 97),
  ) && !code_preimage_ok(bytearray.replicate(min_code_bytes - 1, 97)) && !code_preimage_ok(
    bytearray.replicate(max_condition_bytes + 1, 97),
  )
}

test success_release_before_deadline() {
  happy(Release, interval.entirely_before(deadline))
}

test success_refund_at_deadline() {
  happy(Refund, interval.after(deadline))
}

test success_release_with_caller_change() {
  let reference = mock_output_reference(0)
  let datum = agreement()
  let value = from_lovelace(amount)
  // Change to the depositor is not the escrow's money. The ledger, not this
  // predicate, checks that the extra output is funded by other inputs.
  validate(
    Some(datum),
    Release,
    reference,
    transaction(
      interval.entirely_before(deadline),
      [depositor_hash],
      [escrow_input(reference, locked_output(datum, value))],
      [payment(datum.beneficiary, value), payment(datum.depositor, from_lovelace(2_000_000))],
    ),
  )
}

test fail_release_without_depositor_signature() fail {
  let reference = mock_output_reference(0)
  let datum = agreement()
  let value = from_lovelace(amount)
  validate(
    Some(datum),
    Release,
    reference,
    transaction(
      interval.entirely_before(deadline),
      [],
      [escrow_input(reference, locked_output(datum, value))],
      [payment(datum.beneficiary, value)],
    ),
  )
}

test fail_release_signed_by_stranger() fail {
  let reference = mock_output_reference(0)
  let datum = agreement()
  let value = from_lovelace(amount)
  validate(
    Some(datum),
    Release,
    reference,
    transaction(
      interval.entirely_before(deadline),
      [stranger_hash],
      [escrow_input(reference, locked_output(datum, value))],
      [payment(datum.beneficiary, value)],
    ),
  )
}

test fail_release_to_other_address() fail {
  let reference = mock_output_reference(0)
  let datum = agreement()
  let value = from_lovelace(amount)
  validate(
    Some(datum),
    Release,
    reference,
    transaction(
      interval.entirely_before(deadline),
      [depositor_hash],
      [escrow_input(reference, locked_output(datum, value))],
      [payment(stranger_address(), value)],
    ),
  )
}

test fail_release_with_wrong_amount() fail {
  let reference = mock_output_reference(0)
  let datum = agreement()
  let value = from_lovelace(amount)
  validate(
    Some(datum),
    Release,
    reference,
    transaction(
      interval.entirely_before(deadline),
      [depositor_hash],
      [escrow_input(reference, locked_output(datum, value))],
      [payment(datum.beneficiary, from_lovelace(amount - 1))],
    ),
  )
}

test fail_release_when_datum_amount_disagrees_with_value() fail {
  let reference = mock_output_reference(0)
  let datum = EscrowDatum { ..agreement(), amount: amount - 1 }
  let value = from_lovelace(amount)
  validate(
    Some(datum),
    Release,
    reference,
    transaction(
      interval.entirely_before(deadline),
      [depositor_hash],
      [escrow_input(reference, locked_output(datum, value))],
      [payment(datum.beneficiary, value)],
    ),
  )
}

test fail_release_with_native_asset() fail {
  let reference = mock_output_reference(0)
  let datum = agreement()
  let value =
    merge(
      from_lovelace(amount),
      assets_from_token(),
    )
  validate(
    Some(datum),
    Release,
    reference,
    transaction(
      interval.entirely_before(deadline),
      [depositor_hash],
      [escrow_input(reference, locked_output(datum, value))],
      [payment(datum.beneficiary, value)],
    ),
  )
}

fn assets_from_token() -> Assets {
  from_asset(
    #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    #"746f6b656e",
    1,
  )
}

test fail_datum_does_not_match_inline_datum() fail {
  let reference = mock_output_reference(0)
  let stored = agreement()
  let claimed =
    EscrowDatum { ..stored, beneficiary: stranger_address() }
  let value = from_lovelace(amount)
  validate(
    Some(claimed),
    Release,
    reference,
    transaction(
      interval.entirely_before(deadline),
      [depositor_hash],
      [escrow_input(reference, locked_output(stored, value))],
      [payment(stranger_address(), value)],
    ),
  )
}

test fail_rewritten_escrow_output() fail {
  let reference = mock_output_reference(0)
  let datum = agreement()
  let value = from_lovelace(amount)
  let rewritten =
    EscrowDatum { ..datum, beneficiary: stranger_address() }
  validate(
    Some(datum),
    Release,
    reference,
    transaction(
      interval.entirely_before(deadline),
      [depositor_hash],
      [escrow_input(reference, locked_output(datum, value))],
      [locked_output(rewritten, value)],
    ),
  )
}

test fail_refund_before_deadline() fail {
  happy(Refund, interval.entirely_before(deadline))
}

test fail_release_at_or_after_deadline() fail {
  happy(Release, interval.after(deadline))
}

test fail_release_range_includes_deadline() fail {
  happy(Release, interval.between(deadline - 1_000, deadline + 1_000))
}

test fail_refund_range_includes_time_before_deadline() fail {
  happy(Refund, interval.after(deadline - 1))
}

test fail_empty_validity_range() fail {
  happy(Release, interval.empty)
}

test fail_unbounded_release_range() fail {
  happy(Release, interval.everything)
}

test fail_missing_datum() fail {
  let reference = mock_output_reference(0)
  let datum = agreement()
  let value = from_lovelace(amount)
  validate(
    None,
    Release,
    reference,
    transaction(
      interval.entirely_before(deadline),
      [depositor_hash],
      [escrow_input(reference, locked_output(datum, value))],
      [payment(datum.beneficiary, value)],
    ),
  )
}

test fail_hash_datum_instead_of_inline() fail {
  let reference = mock_output_reference(0)
  let datum = agreement()
  let value = from_lovelace(amount)
  let hidden =
    Output {
      address: script_address(),
      value,
      datum: DatumHash(#"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"),
      reference_script: None,
    }
  validate(
    Some(datum),
    Release,
    reference,
    transaction(
      interval.entirely_before(deadline),
      [depositor_hash],
      [escrow_input(reference, hidden)],
      [payment(datum.beneficiary, value)],
    ),
  )
}

test fail_two_script_inputs() fail {
  let first = mock_output_reference(0)
  let second = mock_output_reference(1)
  let datum = agreement()
  let value = from_lovelace(amount)
  validate(
    Some(datum),
    Release,
    first,
    transaction(
      interval.entirely_before(deadline),
      [depositor_hash],
      [
        escrow_input(first, locked_output(datum, value)),
        escrow_input(second, locked_output(datum, value)),
      ],
      [payment(datum.beneficiary, value)],
    ),
  )
}

test fail_same_utxo_referenced_twice() fail {
  let reference = mock_output_reference(0)
  let datum = agreement()
  let value = from_lovelace(amount)
  validate(
    Some(datum),
    Release,
    reference,
    transaction(
      interval.entirely_before(deadline),
      [depositor_hash],
      [
        escrow_input(reference, locked_output(datum, value)),
        escrow_input(reference, locked_output(datum, value)),
      ],
      [payment(datum.beneficiary, value)],
    ),
  )
}

test fail_release_with_empty_condition() fail {
  let reference = mock_output_reference(0)
  let datum = EscrowDatum { ..agreement(), rule: Approval { detail: #"" } }
  let value = from_lovelace(amount)
  validate(
    Some(datum),
    Release,
    reference,
    transaction(
      interval.entirely_before(deadline),
      [depositor_hash],
      [escrow_input(reference, locked_output(datum, value))],
      [payment(datum.beneficiary, value)],
    ),
  )
}

test success_refund_with_change_to_depositor() {
  let reference = mock_output_reference(0)
  let datum = agreement()
  let value = from_lovelace(amount)
  validate(
    Some(datum),
    Refund,
    reference,
    transaction(
      interval.after(deadline),
      [depositor_hash],
      [escrow_input(reference, locked_output(datum, value))],
      [payment(datum.depositor, from_lovelace(amount + 1_500_000))],
    ),
  )
}

test success_refund_with_empty_condition_after_deadline() {
  let reference = mock_output_reference(0)
  let datum = EscrowDatum { ..agreement(), rule: Approval { detail: #"" } }
  let value = from_lovelace(amount)
  validate(
    Some(datum),
    Refund,
    reference,
    transaction(
      interval.after(deadline),
      [depositor_hash],
      [escrow_input(reference, locked_output(datum, value))],
      [payment(datum.depositor, value)],
    ),
  )
}

test fail_invalid_redeemer_tag() fail {
  expect _unused: EscrowAction = builtin.constr_data(7, [])
}

const preimage = #"61616161616161616161616161616161"

fn code_agreement() -> EscrowDatum {
  EscrowDatum {
    ..agreement(),
    rule: Code { code_hash: blake2b_256(preimage) },
  }
}

fn spend_code(action: EscrowAction, range: Interval, payee: Address, signers: List<VerificationKeyHash>) -> Bool {
  let reference = mock_output_reference(0)
  let datum = code_agreement()
  let value = from_lovelace(amount)
  validate(
    Some(datum),
    action,
    reference,
    transaction(
      range,
      signers,
      [escrow_input(reference, locked_output(datum, value))],
      [payment(payee, value)],
    ),
  )
}

test success_claim_with_code_and_without_depositor_signature() {
  spend_code(
    Claim { preimage },
    interval.entirely_before(deadline),
    beneficiary_address(),
    [],
  )
}

test success_refund_code_payment_after_deadline() {
  spend_code(Refund, interval.after(deadline), depositor_address(), [depositor_hash])
}

test fail_claim_with_short_code() fail {
  let short = #"7061676f"
  let reference = mock_output_reference(0)
  let datum =
    EscrowDatum { ..agreement(), rule: Code { code_hash: blake2b_256(short) } }
  let value = from_lovelace(amount)
  validate(
    Some(datum),
    Claim { preimage: short },
    reference,
    transaction(
      interval.entirely_before(deadline),
      [],
      [escrow_input(reference, locked_output(datum, value))],
      [payment(datum.beneficiary, value)],
    ),
  )
}

test fail_claim_with_wrong_code() fail {
  spend_code(
    Claim { preimage: #"00" },
    interval.entirely_before(deadline),
    beneficiary_address(),
    [],
  )
}

test fail_claim_on_approval_payment() fail {
  let reference = mock_output_reference(0)
  let datum = agreement()
  let value = from_lovelace(amount)
  validate(
    Some(datum),
    Claim { preimage },
    reference,
    transaction(
      interval.entirely_before(deadline),
      [],
      [escrow_input(reference, locked_output(datum, value))],
      [payment(datum.beneficiary, value)],
    ),
  )
}

test fail_release_on_code_payment() fail {
  spend_code(
    Release,
    interval.entirely_before(deadline),
    beneficiary_address(),
    [depositor_hash],
  )
}

test fail_claim_to_other_address() fail {
  spend_code(
    Claim { preimage },
    interval.entirely_before(deadline),
    stranger_address(),
    [],
  )
}

test fail_claim_after_deadline() fail {
  spend_code(Claim { preimage }, interval.after(deadline), beneficiary_address(), [])
}

test fail_refund_without_signature() fail {
  let reference = mock_output_reference(0)
  let datum = agreement()
  let value = from_lovelace(amount)
  validate(
    Some(datum),
    Refund,
    reference,
    transaction(
      interval.after(deadline),
      [],
      [escrow_input(reference, locked_output(datum, value))],
      [payment(datum.depositor, value)],
    ),
  )
}
