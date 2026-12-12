import assert from "node:assert/strict";
import test from "node:test";
import { allowProxyRequest, missingAddressUtxosBody, readBlockfrostConfig } from "./blockfrost.mjs";

const preprod = {
  BLOCKFROST_BASE_URL: "https://cardano-preprod.blockfrost.io/api/v0",
  BLOCKFROST_PROJECT_ID: "preprodExample",
};

test("accepts only the Preprod Blockfrost host and a preprod project id", () => {
  assert.equal(readBlockfrostConfig(preprod).ok, true);
  assert.equal(readBlockfrostConfig({ ...preprod, BLOCKFROST_PROJECT_ID: "mainnetExample" }).ok, false);
  assert.equal(
    readBlockfrostConfig({ ...preprod, BLOCKFROST_BASE_URL: "https://cardano-preview.blockfrost.io/api/v0" }).ok,
    false,
  );
  assert.equal(
    readBlockfrostConfig({ ...preprod, BLOCKFROST_BASE_URL: "https://cardano-mainnet.blockfrost.io/api/v0" }).ok,
    false,
  );
  assert.equal(readBlockfrostConfig({ BLOCKFROST_BASE_URL: preprod.BLOCKFROST_BASE_URL }).ok, false);
});

test("allows the Blockfrost paths Mesh uses and rejects the rest", () => {
  assert.equal(allowProxyRequest("GET", "/blockfrost/genesis"), true);
  assert.equal(allowProxyRequest("GET", "/blockfrost/addresses/addr_test1/utxos"), true);
  assert.equal(allowProxyRequest("GET", "/blockfrost/txs/ab/utxos"), true);
  assert.equal(allowProxyRequest("POST", "/blockfrost/tx/submit"), true);
  assert.equal(allowProxyRequest("POST", "/blockfrost/utils/txs/evaluate/utxos"), true);
  assert.equal(allowProxyRequest("GET", "/blockfrost/../frontend/.env"), false);
  assert.equal(allowProxyRequest("POST", "/blockfrost/genesis"), false);
  assert.equal(allowProxyRequest("DELETE", "/blockfrost/txs/ab"), false);
});

const unusedAddress = JSON.stringify({
  status_code: 404,
  error: "Not Found",
  message: "The requested component has not been found.",
});

test("an unused address UTxO list is an empty set", () => {
  const address = "/blockfrost/addresses/addr_test1example/utxos";
  assert.equal(missingAddressUtxosBody(404, unusedAddress, address), "[]");
  assert.equal(missingAddressUtxosBody(404, unusedAddress, `${address}?page=1`), "[]");
  assert.equal(
    missingAddressUtxosBody(404, unusedAddress, "/api/v0/addresses/addr_test1example/utxos?page=1"),
    "[]",
  );
  assert.equal(missingAddressUtxosBody(404, unusedAddress, "/blockfrost/txs/abc"), null);
  assert.equal(missingAddressUtxosBody(200, "[]", address), null);
  assert.equal(missingAddressUtxosBody(404, "{\"status_code\":404}", address), null);
});
