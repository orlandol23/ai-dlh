#!/bin/sh
# A local chain with the contract already deployed, for docker compose.
#
# The deployer is Hardhat's first account on a chain that starts empty, so the
# contract always lands on the same address (CONTRACT_ADDRESS in compose.yaml).
set -e
rm -f /tmp/contract-deployed

npx hardhat node --hostname 0.0.0.0 &

until node -e "fetch('http://127.0.0.1:8545').then(() => process.exit(0), () => process.exit(1))"; do
  sleep 1
done
npx hardhat run --no-compile --network localhost scripts/deploy.ts
touch /tmp/contract-deployed # read by the health check

wait
